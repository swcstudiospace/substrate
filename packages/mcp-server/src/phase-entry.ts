/**
 * Memory-conditioned phase entry (Substrate 40 F31): at a phase seam, assemble the brief for the node about to run from
 * recall of similar past phases: what worked, what failed, and what it cost.
 *
 * A similar phase is the same node in an earlier loop of the same repository (or, failing that, a node with the same step
 * name, the part after the last `/`). The service reads the newest {@link PHASE_ENTRY_SCAN} graphs of the last
 * {@link PHASE_ENTRY_WINDOW_MS} and keeps at most `limit` matches. Each match carries its outcome (the node's state) and,
 * when the ledger has usage for it, the node's spend from the loop-health fold (J1). The failure section is the J7
 * pre-flight for the node's step name, present only when the failure-mode library is on.
 *
 * Pure: the input check, the node matching and the aggregation. `SUBSTRATE_PHASE_ENTRY=on` registers the read tool.
 */
import { envFlag } from "./env-flag.ts";

export const PHASE_ENTRY_WINDOW_MS = 180 * 24 * 60 * 60 * 1000;
export const PHASE_ENTRY_SCAN = 100;
export const PHASE_ENTRY_LIMIT_DEFAULT = 5;
export const PHASE_ENTRY_LIMIT_MAX = 20;

/** `SUBSTRATE_PHASE_ENTRY`: `1`, `true`, `yes` or `on` enables `phase_entry`; anything else is off. */
export function phaseEntryFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

export type PhaseEntryParse = { ok: true; graph_id: string; node_id: string; limit: number } | { ok: false; problem: string };

export function parsePhaseEntryInput(input: { graph_id?: unknown; node_id?: unknown; limit?: unknown }): PhaseEntryParse {
	if (typeof input.graph_id !== "string" || !GRAPH_RE.test(input.graph_id)) return { ok: false, problem: "graph_id is required and must be a short graph id" };
	if (typeof input.node_id !== "string" || !NODE_RE.test(input.node_id)) return { ok: false, problem: "node_id is required and must be a short node id" };
	if (input.limit !== undefined && (typeof input.limit !== "number" || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > PHASE_ENTRY_LIMIT_MAX)) return { ok: false, problem: `limit must be an integer between 1 and ${PHASE_ENTRY_LIMIT_MAX}` };
	return { ok: true, graph_id: input.graph_id, node_id: input.node_id, limit: input.limit ?? PHASE_ENTRY_LIMIT_DEFAULT };
}

/** The step name of a node: the part after the last `/`, or the whole id when there is none. */
export const nodeSuffix = (nodeId: string): string => nodeId.slice(nodeId.lastIndexOf("/") + 1) || nodeId;

/** The node in another loop that matches this one: the same node id if there is one, else the first node with the same step name. */
export function matchSimilarNode(nodeIds: readonly string[], targetNodeId: string): { node_id: string; via: "same-node" | "same-step" } | null {
	if (nodeIds.includes(targetNodeId)) return { node_id: targetNodeId, via: "same-node" };
	const suffix = nodeSuffix(targetNodeId);
	const found = nodeIds.find((id) => nodeSuffix(id) === suffix);
	return found === undefined ? null : { node_id: found, via: "same-step" };
}

export interface SimilarPhase {
	graph_id: string;
	node_id: string;
	via: "same-node" | "same-step";
	state: string | null;
	repo: string | null;
	cost_usd: number | null;
	tokens: number | null;
	executions: number | null;
	reworks: number | null;
	convergence: string | null;
}

export interface CostSummary {
	samples: number;
	median_usd: number;
	mean_usd: number;
	min_usd: number;
	max_usd: number;
	tokens_median: number | null;
}

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

function medianOf(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? round6(sorted[mid] as number) : round6(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

/** What worked (completed), what failed (canceled or duplicate) and what it cost (median over the matches that carry a spend). */
export function summarizeSimilar(rows: readonly SimilarPhase[]): { worked: SimilarPhase[]; failed: SimilarPhase[]; cost: CostSummary | null } {
	const worked = rows.filter((row) => row.state === "completed");
	const failed = rows.filter((row) => row.state === "canceled" || row.state === "duplicate");
	const costs = rows.flatMap((row) => (row.cost_usd === null ? [] : [row.cost_usd]));
	const tokens = rows.flatMap((row) => (row.tokens === null ? [] : [row.tokens]));
	const cost: CostSummary | null =
		costs.length === 0
			? null
			: {
					samples: costs.length,
					median_usd: medianOf(costs),
					mean_usd: round6(costs.reduce((sum, value) => sum + value, 0) / costs.length),
					min_usd: round6(Math.min(...costs)),
					max_usd: round6(Math.max(...costs)),
					tokens_median: tokens.length === 0 ? null : medianOf(tokens),
				};
	return { worked, failed, cost };
}
