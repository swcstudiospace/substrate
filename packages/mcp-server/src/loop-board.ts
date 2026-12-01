/**
 * GSPL Phase 3 unit U3: the loop board — API/query-only reads over the loop
 * clock aggregates and the frontier health.
 *
 * Pure query functions: no I/O, no clock, no rendering, no dashboard tooling.
 * Each function answers one board question and stamps every result item with
 * its query id and the inputs (thresholds) that produced the numbers, so a
 * consumer can trace any number back to the query that computed it.
 *
 * Inputs are the sibling `loop-clock.ts` aggregates (`ClockAggregates`:
 * `{ phases, loopCounts, gateWaits, htilBurn, ingestLag }`) plus frontier
 * health: {@link boardStuckNodes} reads graph nodes, {@link boardHotNodes}
 * reads `loopCounts`, {@link boardSlowestGates} reads `gateWaits`,
 * {@link boardAnchorBacklog} reads pending anchor batches and
 * {@link boardIngestLag} reads `ingestLag`. The aggregates themselves are
 * carried as the narrow types below; nothing here imports the clock module,
 * so the board keeps working whatever exact map shape the clock picks, as
 * long as it satisfies these contracts.
 *
 * Every threshold is a parameter with the board default:
 *
 * - stuck: older than `BOARD_STUCK_THRESHOLD_MS` (24 h) since the last
 *   transition, non-terminal only;
 * - hot: `BOARD_HOT_NODE_MIN_LOOPS` (3+) loop-backs;
 * - slowest gates: the top `BOARD_SLOWEST_GATES_LIMIT` (10) waits;
 * - anchor backlog: the oldest `BOARD_ANCHOR_BACKLOG_LIMIT` (10) batches;
 * - ingest lag: breached when p95 exceeds `BOARD_INGEST_LAG_BREACH_MS`
 *   (5 min).
 *
 * All lists are deterministically ordered (descending measure, node or gate
 * id ascending on ties), so the same inputs always yield the same answer.
 */
import { TERMINAL_STATES } from "../../graph/src/frontier.ts";
import type { LoopGraphNode } from "./loop-graph.ts";

/** The query id stamped on every result item this module produces. */
export type BoardQueryId = "stuck-nodes" | "hot-nodes" | "slowest-gates" | "anchor-backlog" | "ingest-lag";

/** Stuck threshold: idle for more than 24 hours since the last transition. */
export const BOARD_STUCK_THRESHOLD_MS = 24 * 60 * 60 * 1000;

/** Hot-node threshold: 3 or more loop-backs. */
export const BOARD_HOT_NODE_MIN_LOOPS = 3;

/** Slowest-gates list size. */
export const BOARD_SLOWEST_GATES_LIMIT = 10;

/** Anchor-backlog list size (batches, not hours). */
export const BOARD_ANCHOR_BACKLOG_LIMIT = 10;

/** Ingest-lag breach: p95 above 5 minutes. */
export const BOARD_INGEST_LAG_BREACH_MS = 5 * 60 * 1000;

/**
 * One graph node as the stuck query reads it. `lastTransitionMs` is the
 * epoch-millisecond time of the node's latest state change, or null when
 * unknown; a node with no known time cannot be judged stuck and is skipped.
 */
export interface BoardNode {
	id: string;
	state: string | null;
	phase: string | null;
	lastTransitionMs: number | null;
}

/**
 * Adapt a projected `LoopGraphNode` (frontier health) to the board's stuck
 * input: the latest transition time is the newest `wall_ts` in the node's
 * state history, or null when the node has none.
 */
export function boardNode(node: LoopGraphNode): BoardNode {
	let lastTransitionMs: number | null = null;
	for (const entry of node.stateHistory) {
		const parsed = Date.parse(entry.wall_ts);
		if (!Number.isFinite(parsed)) continue;
		if (lastTransitionMs === null || parsed > lastTransitionMs) lastTransitionMs = parsed;
	}
	return { id: node.id, state: node.state, phase: node.phase, lastTransitionMs };
}

/** Node-by-node loop-back counts, as `ClockAggregates.loopCounts` carries them. */
export type BoardLoopCounts = ReadonlyMap<string, number> | Readonly<Record<string, number>>;

/** Per-gate wait times in milliseconds, as `ClockAggregates.gateWaits` carries them. */
export type BoardGateWaits = ReadonlyMap<string, number> | Readonly<Record<string, number>>;

/** One pending anchor batch: when it was enqueued. */
export interface BoardAnchorBatch {
	enqueuedAtMs: number;
}

/** Ingest-lag statistics: precomputed percentiles, or the raw samples to derive them from. */
export type BoardIngestLagStats = { p50Ms: number; p95Ms: number } | { samplesMs: readonly number[] };

/** A stuck node: non-terminal and idle longer than the threshold. */
export interface StuckNodeItem {
	query: Extract<BoardQueryId, "stuck-nodes">;
	inputs: { nowMs: number; thresholdMs: number };
	nodeId: string;
	state: string | null;
	phase: string | null;
	lastTransitionMs: number;
	ageMs: number;
}

/** A hot node: loop-back count at or above the minimum. */
export interface HotNodeItem {
	query: Extract<BoardQueryId, "hot-nodes">;
	inputs: { min: number };
	nodeId: string;
	loopCount: number;
}

/** One gate wait, in the slowest-first list. */
export interface SlowestGateItem {
	query: Extract<BoardQueryId, "slowest-gates">;
	inputs: { limit: number };
	gate: string;
	waitMs: number;
}

/**
 * The anchor backlog: `count` is every pending batch, `oldestEnqueuedAtMs`
 * the oldest batch's enqueue time (null when empty), and `enqueuedAtMs` the
 * oldest `limit` enqueue times, oldest first — numbers only, no batch ids.
 */
export interface AnchorBacklogResult {
	query: Extract<BoardQueryId, "anchor-backlog">;
	inputs: { limit: number };
	count: number;
	limit: number;
	oldestEnqueuedAtMs: number | null;
	enqueuedAtMs: number[];
}

/** Ingest lag: the percentiles and whether p95 breached the threshold. */
export interface IngestLagResult {
	query: Extract<BoardQueryId, "ingest-lag">;
	inputs: { breachThresholdMs: number };
	p50Ms: number;
	p95Ms: number;
	breached: boolean;
}

/** Deterministic text order: id ascending breaks measure ties. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function isTerminalState(state: string | null | undefined): boolean {
	if (state === null || state === undefined) return false;
	return (TERMINAL_STATES as readonly string[]).includes(state.trim().toLowerCase());
}

/** A Map-or-Record count table as `[key, value]` pairs, skipping non-finite values. */
function entriesOf(table: BoardLoopCounts | BoardGateWaits): Array<[string, number]> {
	const entries: Array<[string, number]> = [];
	if (table instanceof Map) {
		for (const [key, value] of table) {
			if (typeof value === "number" && Number.isFinite(value)) entries.push([key, value]);
		}
		return entries;
	}
	for (const [key, value] of Object.entries(table)) {
		if (typeof value === "number" && Number.isFinite(value)) entries.push([key, value]);
	}
	return entries;
}

/** A limit clamped to a non-negative integer. */
function clampLimit(limit: number): number {
	return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
}

/**
 * Stuck nodes: non-terminal nodes whose latest transition is older than
 * `thresholdMs` before `nowMs` (strictly older; exactly at the threshold is
 * not stuck). Ordered by age descending, node id ascending on ties.
 */
export function boardStuckNodes(nodes: readonly BoardNode[], nowMs: number, thresholdMs: number = BOARD_STUCK_THRESHOLD_MS): StuckNodeItem[] {
	const items: StuckNodeItem[] = [];
	for (const node of nodes) {
		if (node.lastTransitionMs === null || !Number.isFinite(node.lastTransitionMs)) continue;
		if (isTerminalState(node.state)) continue;
		const ageMs = nowMs - node.lastTransitionMs;
		if (!(ageMs > thresholdMs)) continue;
		items.push({
			query: "stuck-nodes",
			inputs: { nowMs, thresholdMs },
			nodeId: node.id,
			state: node.state,
			phase: node.phase,
			lastTransitionMs: node.lastTransitionMs,
			ageMs,
		});
	}
	items.sort((a, b) => b.ageMs - a.ageMs || compareText(a.nodeId, b.nodeId));
	return items;
}

/**
 * Hot nodes: loop-back counts at or above `min`. Ordered by count
 * descending, node id ascending on ties.
 */
export function boardHotNodes(loopCounts: BoardLoopCounts, min: number = BOARD_HOT_NODE_MIN_LOOPS): HotNodeItem[] {
	const items: HotNodeItem[] = [];
	for (const [nodeId, loopCount] of entriesOf(loopCounts)) {
		if (!(loopCount >= min)) continue;
		items.push({ query: "hot-nodes", inputs: { min }, nodeId, loopCount });
	}
	items.sort((a, b) => b.loopCount - a.loopCount || compareText(a.nodeId, b.nodeId));
	return items;
}

/**
 * Slowest gates: the top `limit` waits, descending. Ties break by gate id
 * ascending, so the list is stable regardless of input order.
 */
export function boardSlowestGates(gateWaits: BoardGateWaits, limit: number = BOARD_SLOWEST_GATES_LIMIT): SlowestGateItem[] {
	const bounded = clampLimit(limit);
	const items = entriesOf(gateWaits).map(([gate, waitMs]) => ({ query: "slowest-gates" as const, inputs: { limit: bounded }, gate, waitMs }));
	items.sort((a, b) => b.waitMs - a.waitMs || compareText(a.gate, b.gate));
	return items.slice(0, bounded);
}

/**
 * Anchor backlog: how many batches are pending and how old the oldest is.
 * `count` covers every pending batch; `enqueuedAtMs` lists only the oldest
 * `limit` enqueue times (numbers only — no batch identity).
 */
export function boardAnchorBacklog(pendingBatches: readonly BoardAnchorBatch[], limit: number = BOARD_ANCHOR_BACKLOG_LIMIT): AnchorBacklogResult {
	const bounded = clampLimit(limit);
	const enqueued = pendingBatches
		.map((batch) => batch.enqueuedAtMs)
		.filter((value) => typeof value === "number" && Number.isFinite(value))
		.sort((a, b) => a - b);
	return {
		query: "anchor-backlog",
		inputs: { limit: bounded },
		count: enqueued.length,
		limit: bounded,
		oldestEnqueuedAtMs: enqueued.length > 0 ? enqueued[0] ?? null : null,
		enqueuedAtMs: enqueued.slice(0, bounded),
	};
}

/** A nearest-rank percentile of sorted samples; 0 for an empty sample set. */
function percentile(sorted: readonly number[], rank: number): number {
	if (sorted.length === 0) return 0;
	const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((rank / 100) * sorted.length) - 1));
	return sorted[index] ?? 0;
}

/**
 * Ingest lag: the p50/p95 in milliseconds and whether p95 exceeds
 * `breachThresholdMs` (default 5 min; exactly at the threshold is not a
 * breach). Accepts precomputed percentiles or raw samples, from which the
 * percentiles are derived by nearest rank.
 */
export function boardIngestLag(stats: BoardIngestLagStats, breachThresholdMs: number = BOARD_INGEST_LAG_BREACH_MS): IngestLagResult {
	let p50Ms: number;
	let p95Ms: number;
	if ("samplesMs" in stats) {
		const sorted = stats.samplesMs.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
		p50Ms = percentile(sorted, 50);
		p95Ms = percentile(sorted, 95);
	} else {
		p50Ms = stats.p50Ms;
		p95Ms = stats.p95Ms;
	}
	return { query: "ingest-lag", inputs: { breachThresholdMs }, p50Ms, p95Ms, breached: p95Ms > breachThresholdMs };
}
