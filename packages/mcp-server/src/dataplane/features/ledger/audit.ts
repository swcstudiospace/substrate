/**
 * CF-LEDGER-07: the head of the MCP audit chain, committed into an hour of the ledger and so under its anchored root.
 */
import { readCheckpointFile } from "@substrate/audit";
import { HOUR_MS, hourStart } from "@substrate/ledger";
import { z } from "zod";
import type { AuditHeadCommitment } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, query, type ServerContext, walkLedger, writerOf } from "../../engine/types.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { allRecords, anchoredHour, anchorGate, describe, type LedgerPorts, locate, noInput, operatorRead, refusal, step, zDigest } from "./common.ts";

export const AUDIT_HEAD_ACTION = "audit.head";
/** How often a process walks the whole chain for its sweep. */
const VERIFY_EVERY_MS = 24 * HOUR_MS;
/** How long a run waits for that walk; a longer one finishes behind it and a later run records its verdicts. */
const VERIFY_WAIT_MS = 20_000;
/** Heads not yet anchored looked at per run, and how long their ledger reads may take. */
const HEADS_PER_RUN = 24;
const HEADS_BUDGET_MS = 20_000;

export interface HeadData extends AuditHeadCommitment {
	eventId: string | null;
	committedAt: string | null;
	divergence: string | null;
}

/** The commitment note for a head, if the ledger holds it. */
async function headEvent(deps: FeatureDeps, data: HeadData) {
	// A head not yet committed has its creation hour as its period, and its note is no older.
	const since = new Date(data.periodStartMs).toISOString();
	for await (const event of walkLedger(deps, { action: AUDIT_HEAD_ACTION, surface: "substrate", since }, Number.POSITIVE_INFINITY)) {
		if (event.payload["seq"] === data.seq && event.payload["head_hash"] === data.headHash && writerOf(event) === "server") return event;
	}
	return null;
}

async function commit(context: ServerContext, key: string, data: HeadData): Promise<void> {
	if ((await headEvent(context.deps, data)) === null) {
		const result = await context.deps.substrate.emit({
			surface: "substrate",
			kind: "note",
			summary: `audit chain head at record ${data.seq}`,
			session_id: "audit-head",
			idempotency_key: `audit-head:${data.seq}:${data.headHash.slice(0, 32)}`,
			action: AUDIT_HEAD_ACTION,
			payload: { action: AUDIT_HEAD_ACTION, seq: data.seq, head_hash: data.headHash },
		}, { writer: "server" });
		if (!result.stored) return;
	}
	await context.features.act("CF-LEDGER-07", key, "commit");
}

const headInput = z.strictObject({ seq: z.number().int().min(1), head_hash: zDigest });

export function auditHeads(ports: LedgerPorts): FeatureModule {
	let verifiedAt = Number.NEGATIVE_INFINITY;
	/** Record key to why the last verification found the chain no longer extending its head. */
	const diverged = new Map<string, string>();
	const pending = budgetedRotation<HeadData>("CF-LEDGER-07", { state: ["captured", "committed"] }, HEADS_PER_RUN);
	let walking: Promise<void> | undefined;
	const verify = (path: string, records: readonly FeatureRecord<HeadData>[]): Promise<void> =>
		ports
			.auditDivergences(path, records.map((record) => ({ seq: record.data.seq, hash: record.data.headHash })))
			.then((reasons) => {
				records.forEach((record, index) => {
					const reason = reasons[index];
					if (typeof reason === "string") diverged.set(record.key, reason);
					else diverged.delete(record.key);
				});
			})
			.catch((cause: unknown) => ports.log(`[substrate] audit chain verification failed: ${describe(cause)}`))
			.finally(() => {
				walking = undefined;
			});
	return feature<HeadData>({
		id: "CF-LEDGER-07",
		read: operatorRead,
		create: creation<HeadData, z.infer<typeof headInput>>({
			role: "operator",
			input: headInput,
			key: (input) => `${input.seq}:${input.head_hash}`,
			guard: ({ deps, input, actor }) => {
				const path = deps.config.audit.path;
				if (path === null) return "the audit chain has no path (SUBSTRATE_AUDIT_PATH): nothing is committed";
				// The sweep's head is the writer's own checkpoint, and the daily verification checks it like any other.
				if (actor.isServer) return null;
				return refusal(async () => {
					const [reason] = await ports.auditDivergences(path, [{ seq: input.seq, hash: input.head_hash }]);
					return reason === null ? null : "that is not a record of the audit chain";
				});
			},
			data: ({ deps, input }) => ({ headHash: input.head_hash, seq: input.seq, periodStartMs: hourStart(deps.now().getTime()), eventId: null, committedAt: null, divergence: null }),
			effect: (context) => commit(context, context.record.key, context.record.data),
		}),
		actions: {
			commit: action<HeadData, unknown>({
				from: ["captured"],
				to: "committed",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) => refusal(async () => ((await headEvent(deps, record.data)) === null ? "the head has not entered the ledger" : null)),
				data: async ({ deps, record }) => {
					const event = await headEvent(deps, record.data);
					if (event === null) throw new Error("the commitment note is gone");
					return { ...record.data, eventId: event.id, committedAt: event.ts, periodStartMs: hourStart(Date.parse(event.ts)) };
				},
				event: "anchor.audit_head",
			}),
			anchor: action<HeadData, unknown>({
				from: ["committed"],
				to: "anchored",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const found = await locate(deps, record.data.eventId ?? "", [record.data.committedAt ?? record.updatedAt]);
						return found !== null && (await anchoredHour(deps, found.periodMs)) !== null ? null : "the commitment's hour is not anchored";
					}),
				data: async ({ deps, record }) => {
					const found = await locate(deps, record.data.eventId ?? "", [record.data.committedAt ?? record.updatedAt]);
					return { ...record.data, periodStartMs: found?.periodMs ?? record.data.periodStartMs };
				},
			}),
			diverge: action<HeadData, unknown>({
				from: ["anchored"],
				to: "diverged",
				role: "server",
				input: noInput,
				guard: ({ record }) => (diverged.has(record.key) ? null : "no verification has found the chain departing from the head"),
				data: ({ record }) => ({ ...record.data, divergence: diverged.get(record.key) ?? null }),
				event: "audit.diverged",
			}),
		},
		queries: {
			status: query({
				role: "operator",
				input: noInput,
				run: async (context) => {
					const { deps } = context;
					const latest = (await allRecords<HeadData>(context, "CF-LEDGER-07")).toSorted((a, b) => b.data.seq - a.data.seq)[0] ?? null;
					return { commitment: deps.config.audit.path === null ? "none: the audit path is unset or the chain is memory-only" : "active", latest: latest === null ? null : { state: latest.state, ...latest.data } };
				},
			}),
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				const path = context.deps.config.audit.path;
				if (path === null) return;
				// The writer's own committed position: finding it by reading the chain would cost a whole walk.
				const head = readCheckpointFile(`${path}.checkpoint`);
				// The same head replays its record, so an idle hour commits nothing new.
				if (head !== null) await context.features.create("CF-LEDGER-07", { seq: head.seq, head_hash: head.hash });
				const anchorable = anchorGate(context.deps);
				await pending(context, deadline(context.deps, HEADS_BUDGET_MS), async (record) => {
					if (record.state === "captured") await commit(context, record.key, record.data);
					else if (await anchorable([record.data.committedAt ?? record.updatedAt])) await step(context.features, "CF-LEDGER-07", record.key, ["anchor"]);
				});
				const now = context.deps.now().getTime();
				if (walking === undefined && now - verifiedAt >= VERIFY_EVERY_MS) {
					const records = await allRecords<HeadData>(context, "CF-LEDGER-07", { state: ["committed", "anchored"] });
					if (records.length > 0) {
						// Taken before the walk: one that fails is not repeated until tomorrow.
						verifiedAt = now;
						walking = verify(path, records);
					}
				}
				if (walking !== undefined) {
					const waited = Promise.withResolvers<void>();
					const timer = setTimeout(waited.resolve, VERIFY_WAIT_MS);
					await Promise.race([walking, waited.promise]);
					clearTimeout(timer);
				}
				// A head not yet anchored refuses the move and keeps its verdict until it is.
				for (const key of diverged.keys()) {
					if ((await context.features.act("CF-LEDGER-07", key, "diverge")).ok) diverged.delete(key);
				}
			},
		},
	});
}
