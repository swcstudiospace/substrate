/** CF-IDENTITY-16: which calls ran without an audit record, and the late record that closes each gap. */
import { auditMode } from "@substrate/audit";
import { z } from "zod";
import type { IdentityAuditGapClosure, IdentityUnauditedCall } from "../../catalogue/identity.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { DIGEST, digestOf, message, NO_INPUT, NOTE, ownOrOperator, SHORT, WHEN } from "./shared.ts";

export const GAP = "CF-IDENTITY-16";
export const RETRY_MS = 24 * 60 * 60_000;
export const QUEUE_MAX = 1_000;
/** A late record is looked for again this long after its backfill; older ones are not re-verified. */
export const RECHECK_MS = 24 * 60 * 60_000;

export interface LateRecord {
	readonly surface: string;
	readonly tool: string;
	/** Names the gap, the original call time and the argument digest; `present` searches for it. */
	readonly reason: string;
}

/** The audit sink as the gaps use it. */
export interface AuditSink {
	/** False when the sink refused the record. */
	append(record: LateRecord): Promise<boolean>;
	/** Which of these markers the verified audit trail holds. Throws when the trail cannot be verified. */
	present(markers: readonly string[]): Promise<ReadonlySet<string>>;
}

export const gapMarker = (key: string): string => `late-record gap=${digestOf(key)}`;

interface Data extends IdentityUnauditedCall {
	readonly retryUntil: string;
	/** Calls lost because the local queue was full; only on the overflow record. */
	readonly overflow?: number;
	readonly recoveredRecords?: IdentityAuditGapClosure["recoveredRecords"];
	readonly acceptedBy?: string;
	readonly note?: string;
}

const INPUT = z.object({ surface: SHORT, tool: SHORT, argDigest: DIGEST, at: WHEN, overflow: z.number().int().min(1).optional() });
type Input = z.infer<typeof INPUT>;

export interface UnwrittenCall {
	readonly surface: string;
	readonly tool: string;
	readonly args?: unknown;
	readonly at?: string;
}

export class AuditGaps {
	sink: AuditSink | null = null;
	private queue: Input[] = [];
	private overflow = 0;
	private flushing: Promise<void> | null = null;

	constructor(sink: AuditSink | null = null) {
		this.sink = sink;
	}

	/** A call that proceeded although the audit sink refused it. A fail-closed tool was denied instead, so is no gap. */
	async unwritten(context: ServerContext, call: UnwrittenCall): Promise<void> {
		if (auditMode(call.tool) === "fail-closed") return;
		if (this.queue.length >= QUEUE_MAX) this.overflow += 1;
		else {
			this.queue.push({ surface: call.surface.slice(0, 128), tool: call.tool.slice(0, 128), argDigest: digestOf(JSON.stringify(call.args ?? null)), at: call.at ?? context.deps.now().toISOString() });
		}
		await this.flush(context);
	}

	/** Single-flight: two flushes would each take an entry off the queue for one create. */
	flush(context: ServerContext): Promise<void> {
		this.flushing ??= this.drain(context).finally(() => {
			this.flushing = null;
		});
		return this.flushing;
	}

	private async drain(context: ServerContext): Promise<void> {
		try {
			for (let next = this.queue[0]; next !== undefined; next = this.queue[0]) {
				const made = await context.features.create(GAP, next);
				if (!made.ok) throw new Error(made.error);
				this.queue.shift();
			}
			if (this.overflow > 0) {
				const count = this.overflow;
				const made = await context.features.create(GAP, { surface: "substrate", tool: "queue-overflow", argDigest: digestOf(""), at: context.deps.now().toISOString(), overflow: count });
				if (!made.ok) throw new Error(made.error);
				this.overflow -= count;
			}
		} catch (cause) {
			process.stderr.write(`[substrate] ${this.queue.length} audit gaps buffered: ${message(cause)}\n`);
		}
	}
}

export function auditGapModule(gaps: AuditGaps): FeatureModule {
	const holds = async (key: string): Promise<boolean> => {
		if (gaps.sink === null) throw new Error("no audit sink is wired");
		const marker = gapMarker(key);
		return (await gaps.sink.present([marker])).has(marker);
	};
	return feature<Data>({
		id: GAP,
		read: (actor, record) => ownOrOperator(actor, record.data.surface),
		create: creation<Data, Input>({
			role: "server",
			input: INPUT,
			key: (input) => `${input.surface}:${input.tool}:${input.argDigest}:${input.at}`,
			data: ({ input, deps }) => {
				const { overflow, ...call } = input;
				return { ...call, callDigest: digestOf(JSON.stringify(call)), retryUntil: new Date(deps.now().getTime() + RETRY_MS).toISOString(), ...(overflow === undefined ? {} : { overflow }) };
			},
			event: "identity.audit_gap.recorded",
		}),
		actions: {
			backfill: action<Data, unknown>({
				from: ["missing"],
				to: "backfilled",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => ((await holds(record.key)) ? null : "the sink holds no late record"),
				data: ({ record }) => ({ ...record.data, recoveredRecords: 1 }),
				event: "identity.audit_gap.backfilled",
			}),
			give_up: action<Data, unknown>({
				from: ["missing"],
				to: "unrecoverable",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record, deps }) => {
					if (deps.now().toISOString() < record.data.retryUntil) return "the retry window is open";
					return (await holds(record.key)) ? "the sink holds the late record" : null;
				},
			}),
			lose: action<Data, unknown>({
				from: ["backfilled"],
				to: "missing",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => ((await holds(record.key)) ? "audit verification still finds the late record" : null),
				data: ({ record, deps }) => ({ ...record.data, recoveredRecords: 0, retryUntil: new Date(deps.now().getTime() + RETRY_MS).toISOString() }),
			}),
			accept: action<Data, { note: string }>({
				from: ["unrecoverable"],
				to: "accepted",
				role: "operator",
				input: z.object({ note: NOTE }),
				data: ({ record, input, actor }) => ({ ...record.data, note: input.note, acceptedBy: actor.surface }),
				event: "identity.audit_gap.accepted",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				await gaps.flush(context);
				const sink = gaps.sink;
				if (sink === null) return;
				const records = [];
				const recheckFrom = new Date(context.deps.now().getTime() - RECHECK_MS).toISOString();
				for await (const record of walkRecords<Data>(context, GAP, { state: ["missing", "backfilled"] })) {
					if (record.state === "missing" || record.updatedAt >= recheckFrom) records.push(record);
				}
				if (records.length === 0) return;
				let present: ReadonlySet<string>;
				try {
					present = await sink.present(records.map((record) => gapMarker(record.key)));
				} catch (cause) {
					// Unknown is neither present nor absent: appending again would repeat without end.
					process.stderr.write(`[substrate] audit gaps not reconciled: ${message(cause)}\n`);
					return;
				}
				for (const record of records) {
					const marker = gapMarker(record.key);
					if (record.state === "backfilled") {
						if (!present.has(marker)) await context.features.act(GAP, record.key, "lose");
						continue;
					}
					// The marker is looked for first, so a move that failed after an append never appends twice.
					const { surface, tool, at, argDigest } = record.data;
					const written = present.has(marker) || (await sink.append({ surface, tool, reason: `${marker} at=${at} argDigest=${argDigest}` }));
					await context.features.act(GAP, record.key, written ? "backfill" : "give_up");
				}
			},
		},
	});
}
