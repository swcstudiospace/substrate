/**
 * Bounded event replay, dry-run by default (v1.19 phase 129, XFD-08).
 *
 * `planReplay` reads a closed range of FABRIC stream sequence numbers through an injected reader and reports what a replay
 * would carry: a total, and a count per registry family (`subjectFamily`). It has no publish port at all, so a dry run
 * cannot publish. The report is counts only: no payload, no subject beyond its registry family, no message id. A subject
 * the registry does not know is counted under `unregistered`, never named.
 *
 * Ranges are bounded (`MAX_REPLAY_SPAN`) so an operator cannot walk the whole stream by accident.
 *
 * `natsStreamReader` is the live reader: an ordered consumer on FABRIC starting at `from`, stopped at `to` or when the
 * stream runs dry (`idleMs`). It opens a socket only when called.
 */
import { DeliverPolicy, jetstream } from "@nats-io/jetstream";
import { connect } from "@nats-io/transport-node";
import { FABRIC_STREAM_NAME } from "../planes/nats-stream.ts";
import { subjectFamily } from "./subjects.ts";

/** The widest range one replay may name. */
export const MAX_REPLAY_SPAN = 100_000;

export class ReplayRangeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ReplayRangeError";
	}
}

/** One stored message as the reader hands it back. The payload is read for nothing but its existence. */
export interface StreamMessage {
	seq: number;
	subject: string;
}

export type StreamReader = (from: number, to: number) => AsyncIterable<StreamMessage>;

export interface ReplayReport {
	mode: "dry-run";
	from: number;
	to: number;
	total: number;
	/** Messages per registry family, sorted by family. */
	bySubject: Record<string, number>;
	/** Sequence numbers in the range the stream no longer holds (aged out, or never written). */
	missing: number;
	published: 0;
}

export function assertReplayRange(from: number, to: number): void {
	if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) {
		throw new ReplayRangeError("replay range must be whole sequence numbers with 1 <= from <= to");
	}
	if (to - from + 1 > MAX_REPLAY_SPAN) throw new ReplayRangeError(`replay range may span at most ${MAX_REPLAY_SPAN} sequence numbers`);
}

/** Reads the range and reports it. Messages the reader hands back outside the range are ignored. */
export async function planReplay(range: { from: number; to: number }, read: StreamReader): Promise<ReplayReport> {
	assertReplayRange(range.from, range.to);
	const counts = new Map<string, number>();
	const seen = new Set<number>();
	for await (const message of read(range.from, range.to)) {
		if (message.seq < range.from || message.seq > range.to || seen.has(message.seq)) continue;
		seen.add(message.seq);
		const family = subjectFamily(message.subject);
		counts.set(family, (counts.get(family) ?? 0) + 1);
	}
	const bySubject: Record<string, number> = {};
	for (const family of [...counts.keys()].sort()) bySubject[family] = counts.get(family) as number;
	return { mode: "dry-run", from: range.from, to: range.to, total: seen.size, bySubject, missing: range.to - range.from + 1 - seen.size, published: 0 };
}

/** The live reader over an ordered consumer (`consumers.get` with options creates one; it is ephemeral and needs no cleanup). Stops at `to`, or after `idleMs` with nothing new. */
export function natsStreamReader(options: { servers: string; idleMs?: number; connectTimeoutMs?: number }): StreamReader {
	return async function* read(from: number, to: number): AsyncIterable<StreamMessage> {
		const nc = await connect({ servers: options.servers, timeout: options.connectTimeoutMs ?? 5_000 });
		try {
			const consumer = await jetstream(nc).consumers.get(FABRIC_STREAM_NAME, { deliver_policy: DeliverPolicy.StartSequence, opt_start_seq: from });
			let lastSeq = from - 1;
			while (true) {
				const remaining = to - lastSeq;
				if (remaining <= 0) return;
				const batch = await consumer.fetch({ max_messages: Math.min(1_000, remaining), expires: options.idleMs ?? 2_000 });
				let got = 0;
				for await (const message of batch) {
					got += 1;
					const seq = message.info.streamSequence;
					if (seq > to) return;
					lastSeq = Math.max(lastSeq, seq);
					yield { seq, subject: message.subject };
					if (seq === to) return;
				}
				if (got === 0) return;
			}
		} finally {
			await nc.close().catch(() => {});
		}
	};
}
