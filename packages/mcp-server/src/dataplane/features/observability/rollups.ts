/** CF-OBSERVABILITY-04: per tool reliability rollups, computed from distinct receipts so a late or repeated one never counts twice. */
import { errorBurnRate } from "@substrate/observability";
import { z } from "zod";
import { SURFACES, type Surface } from "../../../types.ts";
import type { ObsToolObjective, ObsToolRollup } from "../../catalogue/observability.ts";
import { receiptId } from "../../contracts.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, query, type ActionContext, type FeatureDeps, type FeatureModule } from "../../engine/types.ts";
import { ID, LEDGER_PAGE, NAME, NO_INPUT, percentile, readLedger, recordKey } from "./shared.ts";

const ROLLUP = "CF-OBSERVABILITY-04";
/** Calls a window needs before it is judged either way. */
const MIN_CALLS = 5;
/** The share of calls allowed over the latency objective. */
const SLOW_BUDGET = 0.05;

export interface RollupData {
	readonly tool: string;
	readonly surface: Surface;
	readonly bucketSeconds: number;
	readonly objective: Omit<ObsToolObjective, "tool"> & { readonly alertBurnRate: number };
	readonly rollups: readonly ObsToolRollup[];
	readonly breachedAt?: string;
}

const rollupCreate = z.object({
	tool: NAME,
	surface: z.enum(SURFACES),
	bucketSeconds: z.number().int().min(60).max(86_400).default(300),
	objective: z.object({
		maxErrorRatio: z.number().gt(0).max(1),
		maxP95Ms: z.number().positive(),
		windowHours: z.number().positive().max(720),
		alertBurnRate: z.number().min(1).max(100).default(2),
	}),
});

interface Call {
	readonly id: string;
	readonly at: number;
	readonly ms: number;
	readonly error: boolean;
	readonly graphId: string | null;
}

interface ReceiptRow {
	receipt_id: string;
	outcome: string;
	started_at: Date | string;
	duration_ms: number;
	graph_id: string | null;
}

/** The ledger's distinct receipts for the tool since `since`; null when unreadable or when one read cannot hold them all. */
async function ledgerCalls(deps: FeatureDeps, data: RollupData, since: number): Promise<Call[] | null> {
	const events = await readLedger(deps, { kind: "tool.call", surface: data.surface, since: new Date(since).toISOString() });
	if (events === null || events.length >= LEDGER_PAGE) return null;
	const calls = new Map<string, Call>();
	for (const event of events) {
		const capture = captureOf(event);
		if (capture === null || capture.tool !== data.tool || event.session_id === null) continue;
		const id = receiptId(event.surface, event.session_id, capture.call_id);
		calls.set(id, { id, at: Date.parse(capture.started_at), ms: capture.duration_ms, error: capture.outcome === "error", graphId: event.graph_id });
	}
	return [...calls.values()];
}

/**
 * The calls the rollup is built from: the receipts table when the index holds one, else the ledger. Null is "unknown": the
 * source did not answer, or the table is behind a ledger receipt older than one bucket.
 */
async function callsOf(deps: FeatureDeps, data: RollupData): Promise<Call[] | null> {
	const now = deps.now().getTime();
	const since = now - data.objective.windowHours * 3_600_000;
	if (deps.sql === null) return ledgerCalls(deps, data, since);
	let rows: ReceiptRow[];
	try {
		rows = (await deps.sql`
			select receipt_id, outcome, started_at, duration_ms, graph_id from tool_call_receipts
			where tool = ${data.tool} and surface = ${data.surface} and started_at >= ${new Date(since)}
			order by started_at desc limit 50000`) as ReceiptRow[];
	} catch {
		return null;
	}
	const recent = await readLedger(deps, { kind: "tool.call", surface: data.surface, since: new Date(since).toISOString() });
	if (recent === null) return null;
	const held = new Set(rows.map((row) => row.receipt_id));
	const behind = recent.some((event) => {
		const capture = captureOf(event);
		return capture !== null && capture.tool === data.tool && event.session_id !== null && Date.parse(event.ts) < now - data.bucketSeconds * 1000 && !held.has(receiptId(event.surface, event.session_id, capture.call_id));
	});
	if (behind) return null;
	return rows.map((row) => ({ id: row.receipt_id, at: new Date(row.started_at).getTime(), ms: row.duration_ms, error: row.outcome === "error", graphId: row.graph_id }));
}

export function rollupOf(data: Pick<RollupData, "tool" | "surface" | "bucketSeconds">, calls: readonly Call[]): ObsToolRollup[] {
	const size = data.bucketSeconds * 1000;
	const buckets = new Map<number, Call[]>();
	for (const call of calls) {
		const start = Math.floor(call.at / size) * size;
		const held = buckets.get(start);
		if (held) held.push(call);
		else buckets.set(start, [call]);
	}
	return [...buckets]
		.sort(([a], [b]) => a - b)
		.map(([start, held]) => ({
			tool: data.tool,
			surface: data.surface,
			bucket: new Date(start).toISOString(),
			calls: held.length,
			errors: held.filter((call) => call.error).length,
			p95Ms: percentile(held.map((call) => call.ms), 0.95) ?? 0,
		}));
}

/** How many times its budget a set of calls spends; null under the sample floor. */
function burnOf(calls: readonly Call[], objective: RollupData["objective"]): number | null {
	if (calls.length < MIN_CALLS) return null;
	const errors = errorBurnRate(calls.filter((call) => call.error).length / calls.length, objective.maxErrorRatio) ?? 0;
	const slow = errorBurnRate(calls.filter((call) => call.ms > objective.maxP95Ms).length / calls.length, SLOW_BUDGET) ?? 0;
	return Math.max(errors, slow);
}

async function evaluate(deps: FeatureDeps, data: RollupData) {
	const calls = await callsOf(deps, data);
	if (calls === null) return null;
	const recentFrom = deps.now().getTime() - 2 * data.bucketSeconds * 1000;
	const breached = data.breachedAt === undefined ? null : Date.parse(data.breachedAt) + data.bucketSeconds * 1000;
	return {
		calls,
		rollups: rollupOf(data, calls).slice(-200),
		recent: burnOf(calls.filter((call) => call.at >= recentFrom), data.objective),
		window: burnOf(calls, data.objective),
		sinceBreach: breached === null ? null : burnOf(calls.filter((call) => call.at >= breached), data.objective),
	};
}

type Evaluation = NonNullable<Awaited<ReturnType<typeof evaluate>>>;
type Context = ActionContext<RollupData, unknown>;

function judged(holds: (reading: Evaluation, objective: RollupData["objective"]) => boolean, refusal: string) {
	return async (context: Context): Promise<string | null> => {
		const reading = await evaluate(context.deps, context.record.data);
		if (reading === null) return "the rollup is unknown: its source is unreadable or behind";
		return holds(reading, context.record.data.objective) ? null : refusal;
	};
}

const refreshed = async (context: Context): Promise<RollupData> => ({ ...context.record.data, rollups: (await evaluate(context.deps, context.record.data))?.rollups ?? [] });

const rollupModule = feature<RollupData>({
	id: ROLLUP,
	read: (actor, record) => actor.isOperator || record.owner === actor.surface || record.data.surface === actor.surface,
	create: creation({
		role: "operator",
		input: rollupCreate,
		key: (input) => recordKey(input.tool, input.surface, input.bucketSeconds),
		data: ({ input }) => ({ ...input, rollups: [] }),
	}),
	actions: {
		burn: action({
			from: ["meeting"],
			to: "burning",
			role: "operator",
			input: NO_INPUT,
			guard: judged((reading, objective) => reading.recent !== null && reading.recent >= objective.alertBurnRate, "the burn rate is under the alert ratio"),
			data: refreshed,
			event: "alert.tool.burn",
		}),
		breach: action({
			from: ["burning"],
			to: "breached",
			role: "operator",
			input: NO_INPUT,
			guard: judged((reading) => reading.window !== null && reading.window >= 1, "the error budget is not spent"),
			data: async (context) => ({ ...(await refreshed(context)), breachedAt: context.deps.now().toISOString() }),
		}),
		cool: action({
			from: ["burning"],
			to: "meeting",
			role: "operator",
			input: NO_INPUT,
			guard: judged((reading, objective) => reading.recent !== null && reading.recent < objective.alertBurnRate && (reading.window ?? 0) < 1, "the rate has not fallen"),
			data: refreshed,
		}),
		recover: action({
			from: ["breached"],
			to: "recovering",
			role: "operator",
			input: NO_INPUT,
			guard: judged((reading) => reading.sinceBreach !== null && reading.sinceBreach < 1, "no new window meets the objective yet"),
			data: refreshed,
		}),
		restore: action({
			from: ["recovering"],
			to: "meeting",
			role: "operator",
			input: NO_INPUT,
			guard: judged((reading) => reading.window !== null && reading.window < 1, "the error budget is not restored"),
			data: refreshed,
		}),
	},
	queries: {
		status: query({
			role: "surface",
			input: z.object({ key: z.string().min(1).max(256) }),
			run: async (context) => {
				const record = await context.features.get<RollupData>(ROLLUP, context.input.key);
				if (record === null) return { status: "unknown" };
				const reading = await evaluate(context.deps, record.data);
				return reading === null || reading.window === null ? { status: "unknown" } : { status: record.state, burn: reading.window };
			},
		}),
		rollup: query({
			role: "surface",
			input: z.object({ key: z.string().min(1).max(256), graphId: ID.optional() }),
			run: async (context) => {
				const { actor, input } = context;
				if (!actor.isOperator && (input.graphId === undefined || (await context.deps.substrate.scopedGraphRefusal("dataplane_query", actor.surface, input.graphId)) !== null)) {
					return { status: "forbidden", rollups: [] };
				}
				const record = await context.features.get<RollupData>(ROLLUP, input.key);
				const calls = record === null ? null : await callsOf(context.deps, record.data);
				if (record === null || calls === null) return { status: "unknown", rollups: [] };
				return { status: "ok", rollups: rollupOf(record.data, input.graphId === undefined ? calls : calls.filter((call) => call.graphId === input.graphId)) };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const steps = [
				["meeting", ["burn"]],
				["burning", ["breach", "cool"]],
				["breached", ["recover"]],
				["recovering", ["restore"]],
			] as const;
			const records = await context.features.list(ROLLUP, { limit: 200 });
			for (const [state, names] of steps) {
				for (const record of records.filter((entry) => entry.state === state)) {
					for (const name of names) if ((await context.features.act(ROLLUP, record.key, name)).ok) break;
				}
			}
		},
	},
});

export const ROLLUP_MODULES: readonly FeatureModule[] = [rollupModule];
