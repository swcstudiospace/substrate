/**
 * CF-LAKEHOUSE-03: hot receipts are dropped only behind a re-verified archive, an operator's approval of the exact rows, and a second
 * operator's execution. A legal hold (`SUBSTRATE_LEGAL_HOLDS`, dataset names) or any unreadable proof refuses.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../../../event.ts";
import type { ExpiryAction } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, QueryRefusal, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { anchorHolds, chunksOfHour } from "./receipt-archive.ts";
import { archivedReceipts, FAR_FUTURE, holdsExactly, rowsDigest, sourceReceipts, TOOL_RECEIPTS } from "./receipt-rows.ts";
import { DAY_MS, Digest, EPOCH, F, guarded, hourAfter, HourStart, memo, NoInput, type Ports, sourceNow, sqlOf, why } from "./shared.ts";

export interface ExpiryChunk {
	readonly hour: string;
	readonly rows: number;
	readonly sha256: string;
	/** Only receipts recorded up to here are dropped: one arriving later was never proven. */
	readonly upTo: string;
}

export interface ExpiryData extends ExpiryAction {
	readonly chunks: readonly ExpiryChunk[];
	readonly approvedBy: string | null;
	readonly refusal: string | null;
}

/** Receipts younger than this stay hot whatever the archive holds. */
const MIN_HOT_MS = DAY_MS;
const MAX_CHUNKS = 500;
const Dataset = z.literal("tool_receipts");

async function planExpiry(ports: Ports, context: ServerContext, before: string): Promise<{ planDigest: string; chunks: ExpiryChunk[]; proofSnapshotId: string }> {
	if (Date.parse(before) > context.deps.now().getTime() - MIN_HOT_MS) throw new QueryRefusal("the newest day of receipts stays hot");
	const sql = sqlOf(context.deps);
	const hours = (await sql`select distinct date_trunc('hour', started_at) as hour from tool_call_receipts where started_at < ${before}::timestamptz order by hour limit ${MAX_CHUNKS + 1}`) as { hour: string | Date }[];
	if (hours.length > MAX_CHUNKS) throw new QueryRefusal("the window holds more chunks than one plan; name an earlier time");
	const upTo = await sourceNow(sql);
	const chunks: ExpiryChunk[] = [];
	for (const entry of hours) {
		const hour = new Date(entry.hour).toISOString();
		const rows = await sourceReceipts(sql, { start: hour, end: hourAfter(hour), after: EPOCH, upTo: FAR_FUTURE });
		chunks.push({ hour, rows: rows.length, sha256: rowsDigest(rows), upTo });
	}
	const planDigest = createHash("sha256")
		.update(canonicalJson({ dataset: "tool_receipts", before, chunks: chunks.map(({ hour, rows, sha256 }) => ({ hour, rows, sha256 })) }))
		.digest("hex");
	const state = await ports.requireLake().lake.table(TOOL_RECEIPTS);
	return { planDigest, chunks, proofSnapshotId: state?.currentId ?? "" };
}

/** Why the plan may not execute now, or null. Every read is fresh. */
async function proofProblem(ports: Ports, context: ServerContext, data: ExpiryData): Promise<string | null> {
	const held = (ports.env.SUBSTRATE_LEGAL_HOLDS ?? "").split(",").map((name) => name.trim());
	if (held.includes(data.dataset)) return `a legal hold covers ${data.dataset}`;
	try {
		if ((await planExpiry(ports, context, data.before)).planDigest !== data.planDigest) return "the plan digest is stale: the hot rows changed since it was planned";
		const { lake } = ports.requireLake();
		const sql = sqlOf(context.deps);
		for (const chunk of data.chunks) {
			const records = await chunksOfHour(context, chunk.hour);
			const source = await sourceReceipts(sql, { start: chunk.hour, end: hourAfter(chunk.hour), after: EPOCH, upTo: chunk.upTo });
			if (records.length === 0 || records.some((record) => record.state !== "VERIFIED")) return `chunk ${chunk.hour} is not archived and verified`;
			if (!holdsExactly(await archivedReceipts(lake, chunk.hour, hourAfter(chunk.hour)), source)) return `chunk ${chunk.hour} no longer re-verifies against the archive`;
		}
		return null;
	} catch (cause) {
		return `the proof is unreadable: ${why(cause)}`;
	}
}

async function dropChunks(context: ServerContext, data: ExpiryData): Promise<void> {
	const sql = sqlOf(context.deps);
	for (const chunk of data.chunks) {
		await sql`delete from tool_call_receipts where started_at >= ${chunk.hour}::timestamptz and started_at < ${hourAfter(chunk.hour)}::timestamptz and recorded_at <= ${chunk.upTo}::timestamptz`;
	}
}

export function expiryModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<ExpiryData> };
	const problem = memo((context: Context) => proofProblem(ports, context, context.record.data));

	return [
		feature<ExpiryData>({
			id: F.expiry,
			create: creation({
				role: "operator",
				input: z.object({ dataset: Dataset, before: HourStart, planDigest: Digest }).strict(),
				key: (input) => input.planDigest,
				guard: guarded(async (context) => {
					const plan = await planExpiry(ports, context, context.input.before);
					if (plan.chunks.length === 0) return "there is nothing to expire";
					return plan.planDigest === context.input.planDigest ? null : "the plan digest is stale";
				}),
				data: async (context) => {
					const { dataset, before } = context.input;
					const { planDigest, chunks, proofSnapshotId } = await planExpiry(ports, context, before);
					return { dataset, before, planDigest, proofSnapshotId, chunks, approvedBy: null, refusal: null };
				},
			}),
			actions: {
				approve: action<ExpiryData, { planDigest: string }>({
					from: ["PLANNED"],
					to: "APPROVED",
					role: "operator",
					input: z.object({ planDigest: Digest }).strict(),
					guard: (context) => {
						if (context.actor.isServer) return "an operator accepts a plan";
						return context.input.planDigest === context.record.data.planDigest ? null : "that is not this plan's digest";
					},
					data: (context) => ({ ...context.record.data, approvedBy: context.actor.surface }),
				}),
				execute: action<ExpiryData, unknown>({
					from: ["APPROVED"],
					to: "EXECUTING",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						if (context.actor.isServer) return "an operator executes a plan";
						if (context.actor.surface === context.record.data.approvedBy) return "a second operator must execute: this one approved the plan";
						return problem(context);
					}),
					effect: async (context) => {
						await dropChunks(context, context.moved.data);
						await context.features.act(F.expiry, context.moved.key, "finish");
					},
				}),
				refuse: action<ExpiryData, unknown>({
					from: ["APPROVED"],
					to: "REFUSED",
					role: "operator",
					input: NoInput,
					guard: async (context) => ((await problem(context)) === null ? "the archive proof holds" : null),
					data: async (context) => ({ ...context.record.data, refusal: await problem(context) }),
					event: "lakehouse.expiry.refused",
				}),
				finish: action<ExpiryData, unknown>({
					from: ["EXECUTING"],
					to: "EXPIRED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const sql = sqlOf(context.deps);
						for (const chunk of context.record.data.chunks) {
							const [left] = (await sql`select count(*) as n from tool_call_receipts where started_at >= ${chunk.hour}::timestamptz and started_at < ${hourAfter(chunk.hour)}::timestamptz and recorded_at <= ${chunk.upTo}::timestamptz`) as { n: number | string }[];
							if (Number(left?.n) !== 0) return `chunk ${chunk.hour} still holds its rows`;
						}
						return null;
					}),
					event: "lakehouse.expiry.executed",
				}),
			},
			queries: {
				plan: query({
					role: "operator",
					input: z.object({ dataset: Dataset, before: HourStart }).strict(),
					run: async (context) => {
						const plan = await planExpiry(ports, context, context.input.before);
						return { dataset: context.input.dataset, before: context.input.before, planDigest: plan.planDigest, chunks: plan.chunks.length, rows: plan.chunks.reduce((sum, chunk) => sum + chunk.rows, 0) };
					},
				}),
				// The restore drill: what was dropped is still whole in the lakehouse, and each hour's anchored root still verifies.
				drill: query({
					role: "operator",
					input: z.object({ planDigest: Digest }).strict(),
					run: async (context) => {
						const record = await context.features.get<ExpiryData>(F.expiry, context.input.planDigest);
						if (record === null || record.state !== "EXPIRED") throw new QueryRefusal("the drill runs on an expired plan");
						const { lake } = ports.requireLake();
						const chunks: { hour: string; archive: boolean; anchor: boolean }[] = [];
						for (const chunk of record.data.chunks) {
							const unique = new Map((await archivedReceipts(lake, chunk.hour, hourAfter(chunk.hour))).map((row) => [row.receipt_id, row]));
							const archive = unique.size === chunk.rows && rowsDigest([...unique.values()]) === chunk.sha256;
							chunks.push({ hour: chunk.hour, archive, anchor: await anchorHolds(context.deps, chunk.hour) });
						}
						return { verified: chunks.every((chunk) => chunk.archive && chunk.anchor), chunks };
					},
				}),
			},
			sweep: {
				everySeconds: 60,
				run: async (context) => {
					for (const record of await context.features.list<ExpiryData>(F.expiry, { state: ["APPROVED", "EXECUTING"], limit: 20 })) {
						if (record.state === "APPROVED") await context.features.act(F.expiry, record.key, "refuse");
						else {
							await dropChunks(context, record.data);
							await context.features.act(F.expiry, record.key, "finish");
						}
					}
				},
			},
		}),
	];
}
