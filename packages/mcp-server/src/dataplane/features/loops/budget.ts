/** CF-LOOPS-03 to 05: ratified loosening of a budget, holds on the next phase seam, and how much of the spend is measured at all. */
import { z } from "zod";
import { BUDGET_SET_ACTION, type BudgetLimits, type BudgetRow, type BudgetScope, budgetSessionOf, evaluateBudget, foldBudgets } from "../../../loop-budget.ts";
import { type UsageSample, usageSampleOf } from "../../../loop-health.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { LoopBudgetChange, LoopBudgetHold, LoopSpendCoverage } from "../../catalogue/loops.ts";
import { action, type Actor, creation, feature, type FeatureRecord, query, type ServerContext, writerOf } from "../../engine/types.ts";
import {
	actionOf, type ClaimRequest, eachRecord, type GateMode, type GateVerdict, gateVerdict, GraphId, graphOf, graphRefusal, isDroppedState, isExecutionEntry, isLandedState, isLiveHolder, isoNow,
	later, ledgerAll, type Move, moveOf, NodeId, None, Reason, recordsOf, RepoInput, sha, TAKES,
} from "./shared.ts";

export const BUDGET_CHANGE = "CF-LOOPS-03";
export const BUDGET_HOLD = "CF-LOOPS-04";
export const COVERAGE = "CF-LOOPS-05";
export const CHANGE_TTL_S = 7 * 86_400;
export const REQUIRED_SHARE = 0.8;

export type Limits = BudgetLimits;
const NO_LIMITS: Limits = { maxTokens: null, maxCostUsd: null, maxWallS: null };
const LIMIT_KEYS = ["maxTokens", "maxCostUsd", "maxWallS"] as const;

/** Raising or clearing any limit loosens a budget; tightening stays a direct write. */
export function isLoosening(current: Limits, next: Limits): boolean {
	return LIMIT_KEYS.some((key) => {
		const from = current[key];
		const to = next[key];
		return from !== null && (to === null || to > from);
	});
}
const sameLimits = (a: Limits, b: Limits): boolean => LIMIT_KEYS.every((key) => a[key] === b[key]);

async function budgetNotes(context: ServerContext, graphId: string): Promise<SubstrateEvent[]> {
	const events = await ledgerAll(context.deps, { session_id: budgetSessionOf(graphId) });
	return events.filter((event) => writerOf(event) !== null && actionOf(event) === BUDGET_SET_ACTION).reverse();
}
const rowsOf = (notes: readonly SubstrateEvent[]): BudgetRow[] => notes.map((event) => ({ surface: event.surface, ts: event.ts, payload: event.payload }));

export async function currentLimits(context: ServerContext, graphId: string, scope: string): Promise<Limits> {
	return foldBudgets(rowsOf(await budgetNotes(context, graphId))).get(scope as BudgetScope)?.limits ?? NO_LIMITS;
}

/* CF-LOOPS-03 */

type ChangeData = LoopBudgetChange & { readonly requestedAt: string; readonly expiresAt: string; readonly approvedAt?: string; readonly declineReason?: string };

const limits = z.strictObject({ maxTokens: z.number().int().positive().max(1e12).nullable(), maxCostUsd: z.number().positive().max(1e6).nullable(), maxWallS: z.number().int().positive().max(31_536_000).nullable() });
const scopeName = z.string().max(206).regex(/^(loop|phase:[A-Za-z0-9][A-Za-z0-9._:/-]*)$/);
const request = z.strictObject({ graphId: GraphId, repo: RepoInput, scope: scopeName, from: limits, to: limits, reason: Reason, ttlSeconds: z.number().int().min(60).max(30 * 86_400).default(CHANGE_TTL_S) });
const budgetLock = (data: Pick<LoopBudgetChange, "graphId" | "scope">): string => `loops-budget:${data.graphId}:${data.scope}`;

const unchanged = async (context: ServerContext, data: LoopBudgetChange): Promise<boolean> => sameLimits(await currentLimits(context, data.graphId, data.scope), data.from);

/** The note after approval that carries the new limits, if one is stored. */
async function appliedNote(context: ServerContext, data: ChangeData): Promise<SubstrateEvent | undefined> {
	const notes = await budgetNotes(context, data.graphId);
	return notes.find((event, index) => {
		if (data.approvedAt === undefined || Date.parse(event.ts) < Date.parse(data.approvedAt) || event.payload["scope"] !== data.scope) return false;
		return sameLimits(foldBudgets(rowsOf(notes.slice(0, index + 1))).get(data.scope as BudgetScope)?.limits ?? NO_LIMITS, data.to);
	});
}

/** Writes the budget note of an approved change once, only while the limits are still the ones it started from. A failure leaves it approved. */
async function applyChange(context: ServerContext, record: FeatureRecord<ChangeData>): Promise<void> {
	const data = record.data;
	await context.lock(budgetLock(data), async () => {
		if ((await appliedNote(context, data)) !== undefined || !(await unchanged(context, data))) return;
		const cleared = LIMIT_KEYS.every((key) => data.to[key] === null);
		const reply = await context.deps.substrate.loopBudgetSetReply(
			{ surface: record.owner },
			{
				graph_id: data.graphId,
				...(data.scope === "loop" ? {} : { node_id: data.scope.slice(6) }),
				...(cleared
					? { clear: true }
					: { ...(data.to.maxTokens === null ? {} : { max_tokens: data.to.maxTokens }), ...(data.to.maxCostUsd === null ? {} : { max_cost_usd: data.to.maxCostUsd }), ...(data.to.maxWallS === null ? {} : { max_wall_s: data.to.maxWallS }) }),
			},
		);
		if (reply.status !== 200) throw new Error(`the budget could not be stored: ${String(reply.body["error"])}`);
	});
	if ((await appliedNote(context, data)) !== undefined) await context.features.act(BUDGET_CHANGE, record.key, "apply", {});
}

export const budgetChangeModule = feature<ChangeData>({
	id: BUDGET_CHANGE,
	read: "surface",
	create: creation<ChangeData, z.output<typeof request>>({
		role: "surface",
		input: request,
		key: (input) => `${input.graphId}|${sha(input.scope, input.from, input.to)}`,
		repo: (input) => input.repo,
		guard: async ({ input, ...context }) => {
			const refused = await graphRefusal(context, input.graphId, input.repo);
			if (refused !== null) return refused;
			if (!isLoosening(input.from, input.to)) return "this does not raise or clear a limit: set it directly";
			return (await unchanged(context, { graphId: input.graphId, scope: input.scope, from: input.from, to: input.to, reason: input.reason })) ? null : "the current limits differ from `from`";
		},
		data: ({ input: { repo: _repo, ttlSeconds, ...data }, ...context }) => {
			const at = isoNow(context);
			return { ...data, requestedAt: at, expiresAt: later(at, ttlSeconds) };
		},
		event: "loops.budget_change.requested",
	}),
	actions: {
		approve: action<ChangeData, z.output<typeof None>>({
			from: ["requested"],
			to: "approved",
			role: "peer",
			input: None,
			lock: ({ record }) => budgetLock(record.data),
			guard: async (context) => {
				if (context.deps.now().getTime() >= Date.parse(context.record.data.expiresAt)) return "the request expired";
				return (await unchanged(context, context.record.data)) ? null : "the current limits differ from the recorded from values";
			},
			data: (context) => ({ ...context.record.data, approvedAt: isoNow(context) }),
			effect: (context) => applyChange(context, context.moved),
			event: "loops.budget_change.approved",
		}),
		reject: action<ChangeData, { reason: string }>({
			from: ["requested"],
			to: "rejected",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => (actor.isOperator || actor.surface !== record.owner ? null : "a peer or an operator declines a request"),
			data: ({ record, input }) => ({ ...record.data, declineReason: input.reason }),
			event: "loops.budget_change.rejected",
		}),
		lapse: action<ChangeData, z.output<typeof None>>({
			from: ["requested"],
			to: "lapsed",
			role: "server",
			input: None,
			guard: async (context) => (context.deps.now().getTime() >= Date.parse(context.record.data.expiresAt) || !(await unchanged(context, context.record.data)) ? null : "the request still stands"),
			event: "loops.budget_change.lapsed",
		}),
		apply: action<ChangeData, z.output<typeof None>>({
			from: ["approved"],
			to: "applied",
			role: "server",
			input: None,
			guard: async (context) => ((await appliedNote(context, context.record.data)) === undefined ? "no budget note carries the new limits" : null),
			data: async (context) => {
				const note = await appliedNote(context, context.record.data);
				return { ...context.record.data, ...(note === undefined ? {} : { appliedEventId: note.id }) };
			},
			event: "loops.budget_change.applied",
		}),
	},
	sweep: {
		everySeconds: 60,
		run: (context) =>
			eachRecord<ChangeData>(context, BUDGET_CHANGE, { state: ["requested", "approved"] }, async (record) => {
				if (record.state === "approved") await applyChange(context, record);
				else await context.features.act(BUDGET_CHANGE, record.key, "lapse", {});
			}),
	},
});

/* CF-LOOPS-04 */

type HoldData = LoopBudgetHold & { readonly waiverReason?: string; readonly admittedSession?: string };

interface Spend {
	readonly moves: Move[];
	readonly usage: (UsageSample & { readonly ts: string; readonly id: string })[];
}

/** The loop's transitions and usage samples, read in one walk. Throws when the ledger does not answer. */
async function spendOf(context: ServerContext, graphId: string): Promise<Spend> {
	const events = await ledgerAll(context.deps, { graph_id: graphId });
	const moves = new Map<string, Move>();
	const usage: Spend["usage"] = [];
	for (const event of events) {
		const move = moveOf(event);
		if (move !== null) moves.set(move.key, move);
		const sample = usageSampleOf(event);
		if (sample !== null) usage.push({ ...sample, ts: event.ts, id: event.id });
	}
	return { moves: [...moves.values()].sort((a, b) => a.seq - b.seq), usage };
}

interface Exceeded {
	readonly scope: string;
	readonly binding: LoopBudgetHold["binding"];
	readonly spent: number;
	readonly limit: number;
}

async function exceededScopes(context: ServerContext, graphId: string): Promise<Exceeded[]> {
	const budgets = foldBudgets(rowsOf(await budgetNotes(context, graphId)));
	if (budgets.size === 0) return [];
	const { moves, usage } = await spendOf(context, graphId);
	const now = context.deps.now().getTime();
	const exceeded: Exceeded[] = [];
	for (const record of budgets.values()) {
		const node = record.scope === "loop" ? null : record.scope.slice(6);
		const own = node === null ? moves : moves.filter((move) => move.nodeId === node);
		const samples = node === null ? usage : usage.filter((sample) => sample.nodeId === node);
		const first = own.reduce((min, move) => Math.min(min, Date.parse(move.ts)), now);
		const status = evaluateBudget(record, {
			tokens: samples.reduce((sum, sample) => sum + sample.inputTokens + sample.outputTokens, 0),
			costUsd: samples.reduce((sum, sample) => sum + sample.costUsd, 0),
			wallS: (now - first) / 1000,
			activeS: (now - first) / 1000,
		});
		if (status.state !== "exceeded" || status.binding === null) continue;
		const bound = status[status.binding];
		if (bound !== null) exceeded.push({ scope: record.scope, binding: status.binding, spent: bound.spent, limit: bound.limit });
	}
	return exceeded;
}

const holdKey = (graphId: string, nodeId: string, scope: string): string => `${graphId}|${sha(nodeId, scope)}`;
const covers = (scope: string, nodeId: string): boolean => scope === "loop" || scope === `phase:${nodeId}`;
const lastSeqOf = (moves: readonly Move[], nodeId: string): number => moves.reduce((max, move) => (move.nodeId === nodeId ? Math.max(max, move.seq) : max), 0);
const holdLock = (graphId: string): string => `loops-hold:${graphId}`;

/** Whether `surface` has held or moved the node: releasing a lease does not make its runner a peer of its own hold. */
async function ran(context: ServerContext, data: HoldData, surface: string): Promise<boolean> {
	const events = await ledgerAll(context.deps, { graph_id: data.graphId, node_id: data.nodeId });
	return events.some((event) => {
		const writer = writerOf(event);
		const action = actionOf(event);
		if (writer === "server") return action !== null && TAKES.has(action) && event.surface === surface;
		return writer === surface && action === "loop.transition";
	});
}

const scopeExceeded = async (context: ServerContext, data: HoldData): Promise<boolean> => (await exceededScopes(context, data.graphId)).some((entry) => entry.scope === data.scope);
const movedSinceWaiver = async (context: ServerContext, data: HoldData): Promise<boolean> =>
	(await spendOf(context, data.graphId)).moves.some((move) => move.nodeId === data.nodeId && move.seq > (data.waivedUntilSeq ?? 0));

/** Opens, reopens, releases and consumes the holds of one loop from the ledger fold. */
async function syncHolds(context: ServerContext, graphId: string): Promise<void> {
	await context.lock(holdLock(graphId), async () => {
		const exceeded = await exceededScopes(context, graphId);
		const records = await recordsOf<HoldData>(context, BUDGET_HOLD, { keyPrefix: `${graphId}|` });
		for (const record of records) {
			const still = exceeded.some((entry) => entry.scope === record.data.scope);
			if (!still && (record.state === "held" || record.state === "waived")) await context.features.act(BUDGET_HOLD, record.key, "release", {});
			else if (record.state === "waived" && (await movedSinceWaiver(context, record.data))) await context.features.act(BUDGET_HOLD, record.key, "consume", {});
		}
		const graph = exceeded.length === 0 ? null : await graphOf(context, graphId);
		for (const entry of exceeded) {
			for (const node of graph?.nodes ?? []) {
				if (!covers(entry.scope, node.node_id) || isLandedState(node.state) || isDroppedState(node.state)) continue;
				const key = holdKey(graphId, node.node_id, entry.scope);
				const existing = records.find((record) => record.key === key);
				if (existing === undefined) await context.features.create(BUDGET_HOLD, { ...entry, graphId, repo: graph?.repo ?? null, nodeId: node.node_id });
				else if (existing.state === "released") await context.features.act(BUDGET_HOLD, key, "hold", { spent: entry.spent, limit: entry.limit, binding: entry.binding });
			}
		}
	});
}

/**
 * What `graph_claim` asks before it takes a lease. A live holder's renewal is never gated. A waiver is consumed by the one claim it admits: the grant is that
 * phase seam. With the ledger down, enforce keeps the holds that exist and opens none.
 */
export async function budgetHoldGate(context: ServerContext, claim: ClaimRequest, mode: GateMode): Promise<GateVerdict> {
	if (mode === "off") return {};
	const graph = await graphOf(context, claim.graphId);
	const node = graph?.nodes.find((entry) => entry.node_id === claim.nodeId);
	if (isLiveHolder(context, node, claim.surface, claim.sessionId)) return {};
	// A claim that will lose to another live holder must not spend a waiver.
	const taken = node !== undefined && node.claimed_by !== null && node.lease_expires_at !== null && Date.parse(node.lease_expires_at) > context.deps.now().getTime();
	await syncHolds(context, claim.graphId).catch(() => undefined);
	return context.lock(holdLock(claim.graphId), async () => {
		const holds = (await recordsOf<HoldData>(context, BUDGET_HOLD, { keyPrefix: `${claim.graphId}|`, state: ["held", "waived", "consumed"] })).filter((record) => record.data.nodeId === claim.nodeId);
		const blocking: FeatureRecord<HoldData>[] = [];
		const waived: FeatureRecord<HoldData>[] = [];
		for (const record of holds) {
			if (record.state === "held") blocking.push(record);
			else if (record.state === "waived") waived.push(record);
			else {
				// Consumed and still exceeded at this claim: held again.
				const reopened = await context.features.act<HoldData>(BUDGET_HOLD, record.key, "hold", {});
				if (reopened.ok) blocking.push(reopened.record);
			}
		}
		if (blocking.length > 0) return gateVerdict(mode, "loop-budget-held", { holds: blocking.map(({ data }) => ({ scope: data.scope, binding: data.binding, spent: data.spent, limit: data.limit })) });
		if (mode === "enforce" && !taken) for (const record of waived) await context.features.act(BUDGET_HOLD, record.key, "consume", { session: claim.sessionId });
		return {};
	});
}

const opened = z.strictObject({ graphId: GraphId, repo: RepoInput, nodeId: NodeId, scope: scopeName, binding: z.enum(["tokens", "cost_usd", "wall_s"]), spent: z.number(), limit: z.number() });
const reheld = z.strictObject({ spent: z.number().optional(), limit: z.number().optional(), binding: z.enum(["tokens", "cost_usd", "wall_s"]).optional() });

export const budgetHoldModule = feature<HoldData>({
	id: BUDGET_HOLD,
	read: "surface",
	create: creation<HoldData, z.output<typeof opened>>({
		role: "server",
		input: opened,
		key: (input) => holdKey(input.graphId, input.nodeId, input.scope),
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => data,
		event: "loops.budget_hold.held",
	}),
	actions: {
		hold: action<HoldData, z.output<typeof reheld>>({
			from: ["consumed", "released"],
			to: "held",
			role: "server",
			input: reheld,
			guard: async (context) => ((await scopeExceeded(context, context.record.data)) ? null : "the scope is not exceeded"),
			data: ({ record, input }) => {
				const { waivedUntilSeq: _waived, waiverReason: _reason, admittedSession: _session, ...rest } = record.data;
				return { ...rest, spent: input.spent ?? rest.spent, limit: input.limit ?? rest.limit, binding: input.binding ?? rest.binding };
			},
			event: "loops.budget_hold.held",
		}),
		waive: action<HoldData, { reason: string }>({
			from: ["held"],
			to: "waived",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: async (context) => {
				if (context.actor.isOperator) return null;
				const node = (await graphOf(context, context.record.data.graphId))?.nodes.find((entry) => entry.node_id === context.record.data.nodeId);
				return node?.claimed_by === context.actor.surface || (await ran(context, context.record.data, context.actor.surface)) ? "the node's holder cannot waive its own hold" : null;
			},
			data: async (context) => ({ ...context.record.data, waivedUntilSeq: lastSeqOf((await spendOf(context, context.record.data.graphId)).moves, context.record.data.nodeId), waiverReason: context.input.reason }),
			event: "loops.budget_hold.waived",
		}),
		release: action<HoldData, z.output<typeof None>>({
			from: ["held", "waived"],
			to: "released",
			role: "server",
			input: None,
			guard: async (context) => ((await scopeExceeded(context, context.record.data)) ? "the scope is still exceeded" : null),
			event: "loops.budget_hold.released",
		}),
		consume: action<HoldData, { session?: string | undefined }>({
			from: ["waived"],
			to: "consumed",
			role: "server",
			input: z.strictObject({ session: z.string().max(200).optional() }),
			guard: async (context) => (context.input.session !== undefined || (await movedSinceWaiver(context, context.record.data)) ? null : "no phase transition of the node since the waiver"),
			data: ({ record, input }) => ({ ...record.data, ...(input.session === undefined ? {} : { admittedSession: input.session }) }),
			event: "loops.budget_hold.consumed",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === BUDGET_SET_ACTION,
		handle: async (event, context) => {
			if (event.graph_id !== null) await syncHolds(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const graphs = new Set<string>();
			await eachRecord<HoldData>(context, BUDGET_HOLD, {}, async (record) => {
				graphs.add(record.data.graphId);
			});
			for (const graphId of graphs) await syncHolds(context, graphId);
		},
	},
});

/* CF-LOOPS-05 */

type CoverageData = LoopSpendCoverage & { readonly measuredAt?: string; readonly acceptedReason?: string };

/** The share of execution entries that were followed, before the node's next one, by a usage event of that node. */
export async function measureCoverage(context: ServerContext, graphId: string): Promise<LoopSpendCoverage> {
	const { moves, usage } = await spendOf(context, graphId);
	const entries = moves.filter(isExecutionEntry);
	let covered = 0;
	for (const entry of entries) {
		const from = Date.parse(entry.ts);
		const until = entries.reduce((next, other) => (other.nodeId === entry.nodeId && other.seq > entry.seq ? Math.min(next, Date.parse(other.ts)) : next), Number.POSITIVE_INFINITY);
		if (usage.some((sample) => sample.nodeId === entry.nodeId && Date.parse(sample.ts) >= from && Date.parse(sample.ts) < until)) covered += 1;
	}
	const reporting = new Set(usage.map((sample) => sample.surface));
	return {
		graphId,
		executions: entries.length,
		executionsWithUsage: covered,
		unattributedTokens: usage.reduce((sum, sample) => (sample.nodeId === null ? sum + sample.inputTokens + sample.outputTokens : sum), 0),
		surfacesSilent: [...new Set(moves.map((move) => move.surface))].filter((surface) => !reporting.has(surface)).sort(),
		requiredShare: REQUIRED_SHARE,
	};
}

const share = (data: Pick<LoopSpendCoverage, "executions" | "executionsWithUsage">): number => (data.executions === 0 ? 0 : data.executionsWithUsage / data.executions);

export interface Coverage {
	readonly state: "measuring" | "sufficient" | "insufficient" | "accepted";
	readonly measurement: LoopSpendCoverage | null;
	readonly measuredAt: string | null;
}

/** What a budget read says beside ok, warn or exceeded. Writes nothing. With the ledger down, the last measurement and its time. */
export async function spendCoverage(context: ServerContext, graphId: string): Promise<Coverage> {
	const stored = await context.features.get<CoverageData>(COVERAGE, graphId);
	try {
		const measurement = await measureCoverage(context, graphId);
		const state = measurement.executions === 0 ? "measuring" : share(measurement) >= measurement.requiredShare ? "sufficient" : stored?.state === "accepted" ? "accepted" : "insufficient";
		return { state, measurement, measuredAt: isoNow(context) };
	} catch {
		return { state: (stored?.state as Coverage["state"] | undefined) ?? "measuring", measurement: stored?.data ?? null, measuredAt: stored?.data.measuredAt ?? null };
	}
}

async function judgeCoverage(context: ServerContext, record: FeatureRecord<CoverageData>): Promise<void> {
	const measured = await measureCoverage(context, record.data.graphId);
	if (measured.executions === 0) return;
	await context.features.act(COVERAGE, record.key, share(measured) >= measured.requiredShare ? "sufficient" : "insufficient", {});
}

const measured = async (context: ServerContext & { record: FeatureRecord<CoverageData> }): Promise<CoverageData> => ({ ...(await measureCoverage(context, context.record.data.graphId)), measuredAt: isoNow(context) });
const enough = (want: boolean) => async (context: ServerContext & { record: FeatureRecord<CoverageData> }): Promise<string | null> => {
	const now = await measureCoverage(context, context.record.data.graphId);
	if (now.executions === 0) return "no execution to measure";
	return share(now) >= now.requiredShare === want ? null : "the measured share says otherwise";
};

const tracked = z.strictObject({ graphId: GraphId, repo: RepoInput });
const granted = (actor: Actor): string | null => (actor.isOperator ? null : "only an operator accepts a gap");

export const coverageModule = feature<CoverageData>({
	id: COVERAGE,
	read: "surface",
	create: creation<CoverageData, z.output<typeof tracked>>({
		role: "server",
		input: tracked,
		key: (input) => input.graphId,
		repo: (input) => input.repo,
		data: ({ input }) => ({ graphId: input.graphId, executions: 0, executionsWithUsage: 0, unattributedTokens: 0, surfacesSilent: [], requiredShare: REQUIRED_SHARE }),
	}),
	actions: {
		sufficient: action<CoverageData, z.output<typeof None>>({ from: ["measuring", "insufficient"], to: "sufficient", role: "server", input: None, guard: enough(true), data: measured, event: "loops.coverage.sufficient" }),
		insufficient: action<CoverageData, z.output<typeof None>>({ from: ["measuring", "sufficient"], to: "insufficient", role: "server", input: None, guard: enough(false), data: measured, event: "loops.coverage.insufficient" }),
		accept: action<CoverageData, { reason: string }>({
			from: ["insufficient"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			guard: ({ actor }) => granted(actor),
			data: ({ record, input }) => ({ ...record.data, acceptedReason: input.reason }),
			event: "loops.coverage.accepted",
		}),
	},
	queries: {
		coverage: query<{ graphId: string; repo: string | null }>({
			role: "surface",
			input: z.strictObject({ graphId: GraphId, repo: RepoInput }),
			run: async (context) => (await graphRefusal(context, context.input.graphId, context.input.repo)) ?? spendCoverage(context, context.input.graphId),
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition" && event.payload["to_state"] === "PHASE_EXECUTING",
		handle: async (event, context) => {
			if (event.graph_id === null) return;
			if ((await context.features.get(COVERAGE, event.graph_id)) !== null) return;
			// The repository scope of the record is the graph's, never the one an event names.
			const graph = await graphOf(context, event.graph_id);
			if (graph !== null) await context.features.create(COVERAGE, { graphId: event.graph_id, repo: graph.repo });
		},
	},
	sweep: {
		everySeconds: 120,
		run: (context) => eachRecord<CoverageData>(context, COVERAGE, { state: ["measuring", "sufficient", "insufficient"] }, (record) => judgeCoverage(context, record)),
	},
});
