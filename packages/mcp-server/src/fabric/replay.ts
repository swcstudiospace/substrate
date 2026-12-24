/**
 * Bounded event replay, dry-run by default (v1.19 phase 129, XFD-08).
 *
 * `planReplay` reads a closed range of FABRIC stream sequence numbers through an injected reader and reports what a replay
 * would carry: a total, and a count per registry family (`subjectFamily`). It has no publish port at all, so a dry run
 * cannot publish. The report is counts only: no payload, no subject beyond its registry family, no message id. A subject
 * the registry does not know is counted under `unregistered`, never named. A shared stream also holds other tenants'
 * messages: those are only counted, as `foreign`.
 *
 * Ranges are bounded (`MAX_REPLAY_SPAN`) so an operator cannot walk the whole stream by accident.
 *
 * `natsStreamReader` is the live reader: an ordered consumer starting at `from`, stopped at `to` or when the stream
 * runs dry (`idleMs`). It opens a socket only when called.
 */
import { DeliverPolicy, jetstream } from "@nats-io/jetstream";
import { connect } from "@nats-io/transport-node";
import { FABRIC_SUBJECT_PREFIX, natsConnectOptions } from "../planes/nats.ts";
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
	/** Sequence numbers in the range holding another tenant's message (shared stream only); not part of `total`. */
	foreign: number;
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
	let foreign = 0;
	for await (const message of read(range.from, range.to)) {
		if (message.seq < range.from || message.seq > range.to || seen.has(message.seq)) continue;
		seen.add(message.seq);
		if (!message.subject.startsWith(FABRIC_SUBJECT_PREFIX)) {
			foreign += 1;
			continue;
		}
		const family = subjectFamily(message.subject);
		counts.set(family, (counts.get(family) ?? 0) + 1);
	}
	const bySubject: Record<string, number> = {};
	for (const family of [...counts.keys()].sort()) bySubject[family] = counts.get(family) as number;
	return { mode: "dry-run", from: range.from, to: range.to, total: seen.size - foreign, bySubject, foreign, missing: range.to - range.from + 1 - seen.size, published: 0 };
}

/**
 * The live reader over an ordered consumer (`consumers.get` with options creates one; it is ephemeral and needs no
 * cleanup). Stops at `to`, or after `idleMs` with nothing new. `stream` is the stream the plane uses: FABRIC, or an
 * operator's shared stream, whose other tenants planReplay counts apart.
 */
export function natsStreamReader(options: { servers: string; stream?: string | undefined; idleMs?: number; connectTimeoutMs?: number }): StreamReader {
	return async function* read(from: number, to: number): AsyncIterable<StreamMessage> {
		assertReplayRange(from, to);
		// The same credential handling as the plane: a token or user in the URL is passed as an option.
		const nc = await connect({ ...natsConnectOptions(options.servers), timeout: options.connectTimeoutMs ?? 5_000 });
		try {
			// Unfiltered, so planReplay can tell another tenant's sequence from a missing one.
			const consumer = await jetstream(nc).consumers.get(options.stream ?? FABRIC_STREAM_NAME, { deliver_policy: DeliverPolicy.StartSequence, opt_start_seq: from });
			let lastSeq = from - 1;
			let consecutiveEmpty = 0;
			while (true) {
				const remaining = to - lastSeq;
				if (remaining <= 0) return;
				const batch = await consumer.fetch({ max_messages: Math.min(1_000, remaining), expires: options.idleMs ?? 2_000 });
				// Buffer the batch first: an out-of-order delivery must not discard buffered <=to messages when a
				// >to sequence appears in the same batch, and seq===to ends only after the batch's in-range rest.
				const buffered: StreamMessage[] = [];
				let sawBeyond = false;
				for await (const message of batch) {
					const seq = message.info.streamSequence;
					if (seq > to) sawBeyond = true;
					else buffered.push({ seq, subject: message.subject });
				}
				if (buffered.length === 0 && !sawBeyond) {
					// An expires fetch can return empty while messages exist beyond a gap/aged-out start or are
					// still being written: only a run of empty fetches means the range is drained.
					consecutiveEmpty += 1;
					if (consecutiveEmpty >= 3) return;
					continue;
				}
				consecutiveEmpty = 0;
				for (const message of buffered.sort((a, b) => a.seq - b.seq)) {
					lastSeq = Math.max(lastSeq, message.seq);
					yield message;
					if (message.seq === to) return;
				}
				if (sawBeyond) return;
			}
		} finally {
			await nc.close().catch(() => {});
		}
	};
}
