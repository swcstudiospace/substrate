/**
 * Loop health: one ledger computation, three surfaces (Substrate 40 F10, F25, F40).
 *
 * F10 asks for convergence, churn and cost per agent and per loop; F25 for iteration budgets, finding churn and non-convergence detection with a halt;
 * F40 for estate-wide loop SLOs. They are the same fold over the same events, so this module is that fold and nothing else: the events of one loop (graph)
 * in, a `LoopHealth` out, and a rollup of many `LoopHealth` for the estate. The service reads the ledger and serves it; the runner (Core) acts on the verdict.
 *
 * Vocabulary, taken from the phase state machine (`loop-phase-states.ts`): a node is *executed* each time it enters `PHASE_EXECUTING`; a *rework* is a review
 * sent back (`PHASE_IN_REVIEW` to `PHASE_EXECUTING`), which is what this fold calls finding churn; a *block* is an entry into `PHASE_BLOCKED`; a node has *landed*
 * when it is `PHASE_MERGED` or `PHASE_AUDITED` (or a generic terminal state). A review outcome is a pass (to `PHASE_MERGED`) or a rework, so the gate pass rate is
 * passes over passes plus reworks.
 *
 * The verdict, strictest first: `exhausted` (a node was executed more than `maxIterations` times and has not landed), `churning` (a node was reworked at least
 * `churnLimit` times and has not landed), `stalled` (nothing moved for `stallS` while a node is unfinished), `converged` (every node landed), else `progressing`.
 * `empty` is a loop with no transitions. A halt is advised for the first three and names the node and the rule.
 *
 * Pure: the clock is an argument, nothing here reads or writes anything.
 */
import { extractUsage } from "@substrate/observability";
import { envFlag } from "./env-flag.ts";
import { isGuestSurface } from "./types.ts";

export const LOOP_HEALTH_DEFAULTS = { maxIterations: 5, churnLimit: 3, stallS: 3600 } as const;
export const HALT_ADVISED_ACTION = "loop.halt.advised";

export interface HealthPolicy {
	maxIterations: number;
	churnLimit: number;
	stallS: number;
}

/** The transition fields the fold reads. */
export interface HealthTransition {
	node_id: string;
	from_state: string;
	to_state: string;
	wall_ts: string;
	seq: number;
}

/** What one ledger event of the loop said about spend. `nodeId` is null when the event does not name a node. */
export interface UsageSample {
	surface: string;
	nodeId: string | null;
	inputTokens: number;
	outputTokens: number;
	costUsd: number;
}

/** A usage sample from an event row, or null when the event carries no usage. */
export function usageSampleOf(event: { surface: string; payload?: Record<string, unknown> | undefined }): UsageSample | null {
	// A guest's numbers are its own claim: they are not our spend.
	const usage = isGuestSurface(event.surface) ? null : extractUsage(event.payload);
	if (usage === null) return null;
	const node = event.payload?.["node_id"];
	return { surface: event.surface, nodeId: typeof node === "string" && node.length > 0 ? node : null, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: usage.costUsd };
}

const LANDED = new Set(["PHASE_MERGED", "PHASE_AUDITED", "complete", "completed", "done", "shipped", "passed", "verified"]);
const EXECUTING = "PHASE_EXECUTING";
const IN_REVIEW = "PHASE_IN_REVIEW";
const BLOCKED = "PHASE_BLOCKED";
const MERGED = "PHASE_MERGED";

export type Convergence = "empty" | "progressing" | "converged" | "stalled" | "churning" | "exhausted";

export interface NodeHealth {
	node_id: string;
	state: string | null;
	landed: boolean;
	executions: number;
	reworks: number;
	blocks: number;
	first_ms: number | null;
	last_ms: number | null;
	tokens: number;
	cost_usd: number;
}

export interface Spend {
	input_tokens: number;
	output_tokens: number;
	cost_usd: number;
}

export interface LoopHealth {
	graph_id: string;
	convergence: Convergence;
	halt: { advised: boolean; reason: string | null; node_id: string | null };
	nodes: NodeHealth[];
	totals: {
		transitions: number;
		nodes: number;
		landed: number;
		executions: number;
		reworks: number;
		blocks: number;
		gate_passes: number;
		/** Passes over passes plus reworks; null before any review outcome. */
		gate_pass_rate: number | null;
		wall_ms: number | null;
		/** Milliseconds since the last transition at `nowMs`; null when there are no transitions. */
		idle_ms: number | null;
	};
	spend: Spend;
	spend_by_surface: Record<string, Spend>;
	policy: HealthPolicy;
}

const emptySpend = (): Spend => ({ input_tokens: 0, output_tokens: 0, cost_usd: 0 });
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

function addSpend(into: Spend, sample: UsageSample): void {
	into.input_tokens += sample.inputTokens;
	into.output_tokens += sample.outputTokens;
	into.cost_usd = round6(into.cost_usd + sample.costUsd);
}

export function policyFrom(partial: Partial<HealthPolicy> = {}): HealthPolicy {
	const pick = (value: number | undefined, fallback: number): number => (typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback);
	return { maxIterations: pick(partial.maxIterations, LOOP_HEALTH_DEFAULTS.maxIterations), churnLimit: pick(partial.churnLimit, LOOP_HEALTH_DEFAULTS.churnLimit), stallS: pick(partial.stallS, LOOP_HEALTH_DEFAULTS.stallS) };
}

/** Folds one loop's events into its health. `transitions` need not be ordered: they are folded in `seq` order. */
export function foldLoopHealth(graphId: string, transitions: readonly HealthTransition[], usage: readonly UsageSample[], nowMs: number, policyIn: Partial<HealthPolicy> = {}): LoopHealth {
	const policy = policyFrom(policyIn);
	const ordered = [...transitions].sort((a, b) => a.seq - b.seq);
	const nodes = new Map<string, NodeHealth>();
	const nodeOf = (id: string): NodeHealth => {
		let node = nodes.get(id);
		if (node === undefined) {
			node = { node_id: id, state: null, landed: false, executions: 0, reworks: 0, blocks: 0, first_ms: null, last_ms: null, tokens: 0, cost_usd: 0 };
			nodes.set(id, node);
		}
		return node;
	};
	let gatePasses = 0;
	for (const transition of ordered) {
		const node = nodeOf(transition.node_id);
		const at = Date.parse(transition.wall_ts);
		if (Number.isFinite(at)) {
			node.first_ms = node.first_ms === null ? at : Math.min(node.first_ms, at);
			node.last_ms = node.last_ms === null ? at : Math.max(node.last_ms, at);
		}
		node.state = transition.to_state;
		node.landed = LANDED.has(transition.to_state);
		if (transition.to_state === EXECUTING) node.executions += 1;
		if (transition.to_state === BLOCKED) node.blocks += 1;
		if (transition.from_state === IN_REVIEW && transition.to_state === EXECUTING) node.reworks += 1;
		if (transition.from_state === IN_REVIEW && transition.to_state === MERGED) gatePasses += 1;
	}
	const spend = emptySpend();
	const bySurface: Record<string, Spend> = {};
	for (const sample of usage) {
		addSpend(spend, sample);
		const surfaceSpend = bySurface[sample.surface] ?? emptySpend();
		bySurface[sample.surface] = surfaceSpend;
		addSpend(surfaceSpend, sample);
		if (sample.nodeId !== null) {
			const node = nodes.get(sample.nodeId);
			if (node !== undefined) {
				node.tokens += sample.inputTokens + sample.outputTokens;
				node.cost_usd = round6(node.cost_usd + sample.costUsd);
			}
		}
	}
	const list = [...nodes.values()].sort((a, b) => a.node_id.localeCompare(b.node_id));
	const first = list.reduce<number | null>((min, node) => (node.first_ms === null ? min : min === null ? node.first_ms : Math.min(min, node.first_ms)), null);
	const last = list.reduce<number | null>((max, node) => (node.last_ms === null ? max : max === null ? node.last_ms : Math.max(max, node.last_ms)), null);
	const reworks = list.reduce((sum, node) => sum + node.reworks, 0);
	const totals = {
		transitions: ordered.length,
		nodes: list.length,
		landed: list.filter((node) => node.landed).length,
		executions: list.reduce((sum, node) => sum + node.executions, 0),
		reworks,
		blocks: list.reduce((sum, node) => sum + node.blocks, 0),
		gate_passes: gatePasses,
		gate_pass_rate: gatePasses + reworks === 0 ? null : round6(gatePasses / (gatePasses + reworks)),
		wall_ms: first === null || last === null ? null : last - first,
		idle_ms: last === null ? null : Math.max(0, nowMs - last),
	};
	const verdict = judge(list, totals.idle_ms, policy);
	return { graph_id: graphId, convergence: verdict.convergence, halt: verdict.halt, nodes: list, totals, spend, spend_by_surface: bySurface, policy };
}

export function judge(nodes: readonly NodeHealth[], idleMs: number | null, policy: HealthPolicy): Pick<LoopHealth, "convergence" | "halt"> {
	const none = { advised: false, reason: null, node_id: null };
	if (nodes.length === 0) return { convergence: "empty", halt: none };
	const open = nodes.filter((node) => !node.landed);
	const exhausted = open.find((node) => node.executions > policy.maxIterations);
	if (exhausted !== undefined) return { convergence: "exhausted", halt: { advised: true, reason: `${exhausted.node_id} was executed ${exhausted.executions} times against a budget of ${policy.maxIterations}`, node_id: exhausted.node_id } };
	const churning = open.find((node) => node.reworks >= policy.churnLimit);
	if (churning !== undefined) return { convergence: "churning", halt: { advised: true, reason: `${churning.node_id} was sent back from review ${churning.reworks} times (limit ${policy.churnLimit})`, node_id: churning.node_id } };
	if (open.length === 0) return { convergence: "converged", halt: none };
	if (idleMs !== null && idleMs > policy.stallS * 1000) return { convergence: "stalled", halt: { advised: true, reason: `no transition for ${Math.round(idleMs / 1000)} s with ${open.length} node(s) unfinished (limit ${policy.stallS} s)`, node_id: open[0]?.node_id ?? null } };
	return { convergence: "progressing", halt: none };
}

/** The signature a halt advice is deduplicated on: the loop, the rule it broke and the node, so a loop that stays broken is advised once. */
export function haltSignature(health: Pick<LoopHealth, "graph_id" | "convergence" | "halt">): string {
	return `${health.graph_id}|${health.convergence}|${health.halt.node_id ?? ""}`;
}

export interface EstateRollup {
	loops: number;
	by_convergence: Record<Convergence, number>;
	/** Landed over decided loops (converged, exhausted, churning, stalled); null while nothing is decided. */
	convergence_rate: number | null;
	spend: Spend;
	landed_nodes: number;
	/** Cost over landed nodes; null before any node landed. */
	cost_per_landed_node: number | null;
	gate_pass_rate: number | null;
	/** The loops the halt is advised for, worst first (most executions), at most ten. */
	attention: Array<{ graph_id: string; convergence: Convergence; reason: string | null; node_id: string | null }>;
}

/** Rolls many loops' health up into the estate's SLIs. */
export function rollupEstate(healths: readonly LoopHealth[]): EstateRollup {
	const by: Record<Convergence, number> = { empty: 0, progressing: 0, converged: 0, stalled: 0, churning: 0, exhausted: 0 };
	const spend = emptySpend();
	let landed = 0;
	let passes = 0;
	let reworks = 0;
	for (const health of healths) {
		by[health.convergence] += 1;
		spend.input_tokens += health.spend.input_tokens;
		spend.output_tokens += health.spend.output_tokens;
		spend.cost_usd = round6(spend.cost_usd + health.spend.cost_usd);
		landed += health.totals.landed;
		passes += health.totals.gate_passes;
		reworks += health.totals.reworks;
	}
	const decided = by.converged + by.stalled + by.churning + by.exhausted;
	const attention = healths
		.filter((health) => health.halt.advised)
		.sort((a, b) => b.totals.executions - a.totals.executions || a.graph_id.localeCompare(b.graph_id))
		.slice(0, 10)
		.map((health) => ({ graph_id: health.graph_id, convergence: health.convergence, reason: health.halt.reason, node_id: health.halt.node_id }));
	return {
		loops: healths.length,
		by_convergence: by,
		convergence_rate: decided === 0 ? null : round6(by.converged / decided),
		spend,
		landed_nodes: landed,
		cost_per_landed_node: landed === 0 ? null : round6(spend.cost_usd / landed),
		gate_pass_rate: passes + reworks === 0 ? null : round6(passes / (passes + reworks)),
		attention,
	};
}

export interface LoopHealthSettings {
	enabled: boolean;
	policy: HealthPolicy;
}

/** `SUBSTRATE_LOOP_HEALTH=on` enables the tools; `SUBSTRATE_LOOP_HEALTH_MAX_ITERATIONS`, `_CHURN_LIMIT` and `_STALL_S` set the default policy (callers may override per call). */
export function loopHealthFromEnv(env: Record<string, string | undefined> = process.env): LoopHealthSettings {
	const num = (raw: string | undefined): number | undefined => (raw === undefined || raw.trim() === "" ? undefined : Number(raw.trim()));
	return {
		enabled: envFlag(env.SUBSTRATE_LOOP_HEALTH),
		policy: policyFrom({ maxIterations: num(env.SUBSTRATE_LOOP_HEALTH_MAX_ITERATIONS) as number, churnLimit: num(env.SUBSTRATE_LOOP_HEALTH_CHURN_LIMIT) as number, stallS: num(env.SUBSTRATE_LOOP_HEALTH_STALL_S) as number }),
	};
}
