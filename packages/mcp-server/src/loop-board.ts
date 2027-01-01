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
export type BoardQueryId =
	| "stuck-nodes"
	| "hot-nodes"
	| "slowest-gates"
	| "anchor-backlog"
	| "ingest-lag"
	| "pending-steering"
	| "expired-directives"
	| "htil-queue"
	| "htil-expired"
	| "conformance-failures"
	| "corpus-rollups";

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

/** Pending-steering list size in the brief section. */
export const BOARD_STEERING_LIST_LIMIT = 10;

/** HTIL queue list size on the board (FSM Program SB-4). */
export const BOARD_HTIL_LIST_LIMIT = 10;

/** Conformance-failures list size on the board (FSM Program SB-3). */
export const BOARD_CONFORMANCE_LIST_LIMIT = 10;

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

/**
 * One steering directive as the board and the brief read it.
 *
 * This is the injected directive-list interface this module consumes: the
 * directive store itself lives in the steering lane (the loop-directive
 * model folded into `planning/steering.ts`, F1-R) and is described here but
 * not implemented here. This
 * module only projects the injected list — it never writes directive
 * state, advances delivery, or drops a directive silently.
 *
 * A directive is pending when it has not been delivered
 * (`deliveredAtMs` is null) and has not expired by `nowMs`. It is an
 * expired-undelivered finding when it has not been delivered and its
 * `expiresAtMs` is at or before `nowMs` (or its `status` says expired);
 * its `cause` then names why it was never delivered (default
 * `"ttl-expired"`). `instruction` is the directive text (`text` is
 * accepted as an alias for lanes that name it that way).
 */
export interface SteeringDirectiveInput {
	id: string;
	graphId: string;
	nodeId?: string | null;
	instruction?: string | null;
	text?: string | null;
	issuedAtMs: number;
	expiresAtMs?: number | null;
	deliveredAtMs?: number | null;
	status?: string | null;
	cause?: string | null;
}

/** An injected directive list, or null/undefined when it is unavailable. */
export type SteeringDirectiveList = readonly SteeringDirectiveInput[] | null | undefined;

/** A pending directive as the board lists it, with its age at `nowMs`. */
export interface PendingSteeringItem {
	query: Extract<BoardQueryId, "pending-steering">;
	inputs: { nowMs: number; graphId: string | null };
	directiveId: string;
	graphId: string;
	nodeId: string | null;
	instruction: string;
	issuedAtMs: number;
	ageMs: number;
	expiresAtMs: number | null;
}

/**
 * An expired-undelivered directive as a board finding: severity, age,
 * graph/node identity and the cause of non-delivery. Read-only — the
 * finding never mutates or drops the directive.
 */
export interface ExpiredDirectiveFinding {
	query: Extract<BoardQueryId, "expired-directives">;
	inputs: { nowMs: number; graphId: string | null };
	severity: "warning";
	directiveId: string;
	graphId: string;
	nodeId: string | null;
	cause: string;
	issuedAtMs: number;
	ageMs: number;
	expiresAtMs: number | null;
	expiredAgeMs: number | null;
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

/**
 * One open HTIL bus question as the board reads it (FSM Program SB-4,
 * SPE-45222): the narrow projection of a bus queue item — identity, the
 * S7 burn verdict the bus computed for it, and its timing. The bus store
 * itself lives in `loop-htil-bus.ts`; this module only projects, it
 * never asks, answers or expires a question.
 */
export interface HtilBoardInput {
	questionId: string;
	project: string;
	graphId: string;
	nodeId: string | null;
	header: string;
	severity: string;
	/** The S7 burn status the bus computed (`healthy | approaching | breached | unknown`). */
	burnStatus: string;
	waitMs: number | null;
	burnRatio: number | null;
	askedAtMs: number;
	dueAtMs: number;
	/** `"overdue"` when the item is open and past its due — the computed expiry finding. */
	expiry: "overdue" | null;
	askerCount: number;
}

/** One open HTIL question on the board: burn-first order, stamped with its query id and inputs. */
export interface HtilQueueItem {
	query: Extract<BoardQueryId, "htil-queue">;
	inputs: { nowMs: number; limit: number };
	questionId: string;
	project: string;
	graphId: string;
	nodeId: string | null;
	header: string;
	severity: string;
	burnStatus: string;
	waitMs: number | null;
	burnRatio: number | null;
	askedAtMs: number;
	dueAtMs: number;
	expiry: "overdue" | null;
	askerCount: number;
}

/** One expired HTIL question as the board reads it: the bus's expired row, projected. */
export interface HtilExpiredBoardInput {
	questionId: string;
	project: string;
	graphId: string;
	nodeId: string | null;
	header: string;
	severity: string;
	dueAtMs: number;
	expiredAgeMs: number | null;
}

/**
 * An expired HTIL question as a board finding: severity, age and the
 * asking identity. Read-only — the finding never mutates the bus.
 */
export interface HtilExpiredFinding {
	query: Extract<BoardQueryId, "htil-expired">;
	inputs: { nowMs: number };
	severity: "warning";
	questionId: string;
	project: string;
	graphId: string;
	nodeId: string | null;
	header: string;
	questionSeverity: string;
	dueAtMs: number;
	expiredAgeMs: number | null;
}

const HTIL_BURN_ORDER: Record<string, number> = { breached: 0, approaching: 1, unknown: 2, healthy: 3, "not-due": 4 };

/**
 * The HTIL queue: open bus questions ordered burn-first (breached,
 * approaching, unknown, healthy), then by due ascending, question id
 * ascending on ties — the order the bus's own queue model uses, so the
 * board and the queue tool never disagree. At most `limit` items.
 */
export function boardHtilQueue(items: readonly HtilBoardInput[], nowMs: number, limit: number = BOARD_HTIL_LIST_LIMIT): HtilQueueItem[] {
	const bounded = clampLimit(limit);
	const projected: HtilQueueItem[] = items.map((item) => ({
		query: "htil-queue",
		inputs: { nowMs, limit: bounded },
		questionId: item.questionId,
		project: item.project,
		graphId: item.graphId,
		nodeId: item.nodeId,
		header: item.header,
		severity: item.severity,
		burnStatus: item.burnStatus,
		waitMs: item.waitMs,
		burnRatio: item.burnRatio,
		askedAtMs: item.askedAtMs,
		dueAtMs: item.dueAtMs,
		expiry: item.expiry,
		askerCount: item.askerCount,
	}));
	projected.sort(
		(a, b) =>
			(HTIL_BURN_ORDER[a.burnStatus] ?? 2) - (HTIL_BURN_ORDER[b.burnStatus] ?? 2) ||
			a.dueAtMs - b.dueAtMs ||
			compareText(a.questionId, b.questionId),
	);
	return projected.slice(0, bounded);
}

/**
 * Expired HTIL questions as findings: oldest expiry first (largest
 * expired age), question id ascending on ties. An item whose age is
 * unknown sorts last — it is still listed, never dropped.
 */
export function boardHtilExpired(items: readonly HtilExpiredBoardInput[], nowMs: number): HtilExpiredFinding[] {
	const findings: HtilExpiredFinding[] = items.map((item) => ({
		query: "htil-expired",
		inputs: { nowMs },
		severity: "warning",
		questionId: item.questionId,
		project: item.project,
		graphId: item.graphId,
		nodeId: item.nodeId,
		header: item.header,
		questionSeverity: item.severity,
		dueAtMs: item.dueAtMs,
		expiredAgeMs: item.expiredAgeMs,
	}));
	findings.sort((a, b) => (b.expiredAgeMs ?? -1) - (a.expiredAgeMs ?? -1) || compareText(a.questionId, b.questionId));
	return findings;
}

/** The heading of the pending-steering brief section. */
export const STEERING_TITLE = "## Steering";

/** The established brief section order: frontier, history, steering, burn, drift. */
export const BRIEF_SECTION_ORDER = ["frontier", "history", "steering", "burn", "drift"] as const;

/** The five rendered brief sections, in {@link BRIEF_SECTION_ORDER} order. Null or missing counts as empty. */
export interface BriefSectionTexts {
	frontier?: string | null;
	history?: string | null;
	steering?: string | null;
	burn?: string | null;
	drift?: string | null;
}

function directiveStatus(directive: SteeringDirectiveInput): string {
	return (directive.status ?? "").trim().toLowerCase();
}

function isDelivered(directive: SteeringDirectiveInput): boolean {
	if (directive.deliveredAtMs !== null && directive.deliveredAtMs !== undefined) return true;
	const status = directiveStatus(directive);
	return status === "delivered" || status === "done" || status === "acknowledged";
}

function isExpiredUndelivered(directive: SteeringDirectiveInput, nowMs: number): boolean {
	if (isDelivered(directive)) return false;
	if (directiveStatus(directive) === "expired") return true;
	return directive.expiresAtMs !== null && directive.expiresAtMs !== undefined && directive.expiresAtMs <= nowMs;
}

function isPendingSteering(directive: SteeringDirectiveInput, nowMs: number): boolean {
	if (isDelivered(directive) || isExpiredUndelivered(directive, nowMs)) return false;
	const status = directiveStatus(directive);
	return status !== "cancelled" && status !== "dropped";
}

function isReadableDirective(directive: SteeringDirectiveInput): boolean {
	return (
		typeof directive.id === "string" &&
		directive.id !== "" &&
		typeof directive.graphId === "string" &&
		directive.graphId !== "" &&
		typeof directive.issuedAtMs === "number" &&
		Number.isFinite(directive.issuedAtMs)
	);
}

/** Directives of one graph (or every graph), oldest first, id ascending on ties. */
function orderedDirectives(
	directives: SteeringDirectiveList,
	graphId: string | null | undefined,
	predicate: (directive: SteeringDirectiveInput) => boolean,
): SteeringDirectiveInput[] {
	if (directives === null || directives === undefined) return [];
	return directives
		.filter(
			(directive) =>
				isReadableDirective(directive) &&
				(graphId === null || graphId === undefined || directive.graphId === graphId) &&
				predicate(directive),
		)
		.slice()
		.sort((a, b) => a.issuedAtMs - b.issuedAtMs || compareText(a.id, b.id));
}

function ageMsAt(issuedAtMs: number, nowMs: number): number {
	return Number.isFinite(nowMs) ? Math.max(0, nowMs - issuedAtMs) : 0;
}

/**
 * Pending steering directives with their ages at `nowMs`: undelivered and
 * unexpired directives, oldest first (directive id ascending on ties).
 * Pass `graphId` for one graph's directives, or omit it for every graph.
 * A null or unavailable list projects to an empty list — never a throw.
 */
export function boardPendingSteering(
	directives: SteeringDirectiveList,
	nowMs: number,
	graphId: string | null = null,
): PendingSteeringItem[] {
	const inputs = { nowMs, graphId };
	return orderedDirectives(directives, graphId, (directive) => isPendingSteering(directive, nowMs)).map((directive) => ({
		query: "pending-steering" as const,
		inputs,
		directiveId: directive.id,
		graphId: directive.graphId,
		nodeId: directive.nodeId ?? null,
		instruction: directive.instruction ?? directive.text ?? "",
		issuedAtMs: directive.issuedAtMs,
		ageMs: ageMsAt(directive.issuedAtMs, nowMs),
		expiresAtMs: directive.expiresAtMs ?? null,
	}));
}

/**
 * Expired-undelivered directives as board findings — severity, age,
 * graph/node identity and the cause of non-delivery — oldest first.
 * Read-only projections: the directive store is never written.
 */
export function boardExpiredDirectives(
	directives: SteeringDirectiveList,
	nowMs: number,
	graphId: string | null = null,
): ExpiredDirectiveFinding[] {
	const inputs = { nowMs, graphId };
	return orderedDirectives(directives, graphId, (directive) => isExpiredUndelivered(directive, nowMs)).map((directive) => ({
		query: "expired-directives" as const,
		inputs,
		severity: "warning" as const,
		directiveId: directive.id,
		graphId: directive.graphId,
		nodeId: directive.nodeId ?? null,
		cause: directive.cause ?? "ttl-expired",
		issuedAtMs: directive.issuedAtMs,
		ageMs: ageMsAt(directive.issuedAtMs, nowMs),
		expiresAtMs: directive.expiresAtMs ?? null,
		expiredAgeMs:
			directive.expiresAtMs === null || directive.expiresAtMs === undefined || !Number.isFinite(nowMs)
				? null
				: Math.max(0, nowMs - directive.expiresAtMs),
	}));
}

/** Options for {@link steeringSection}. */
export interface SteeringSectionOptions {
	/** Maximum pending and expired lines; defaults to `BOARD_STEERING_LIST_LIMIT` (10). */
	maxPending?: number;
	/** Restrict the section to one graph's directives. */
	graphId?: string | null;
}

/**
 * The `## Steering` brief section: one counts line, one line per pending
 * directive (identity, instruction and age) and one line per
 * expired-undelivered directive (identity and cause). The injected list
 * may be the list itself or a thunk producing it, called once. When the
 * list is unavailable (null, undefined, not a list, or a thunk that
 * throws) the section renders labelled degraded — it never fails.
 */
export function steeringSection(
	directives: SteeringDirectiveList | (() => SteeringDirectiveList),
	nowMs: number,
	opts?: SteeringSectionOptions,
): string {
	let resolved: SteeringDirectiveList;
	try {
		resolved = typeof directives === "function" ? (directives as () => SteeringDirectiveList)() : directives;
	} catch {
		return `${STEERING_TITLE}\nPending: unavailable (degraded)`;
	}
	if (resolved === null || resolved === undefined || !Array.isArray(resolved)) {
		return `${STEERING_TITLE}\nPending: unavailable (degraded)`;
	}
	try {
		const graphId = opts?.graphId ?? null;
		const pending = boardPendingSteering(resolved, nowMs, graphId);
		const expired = boardExpiredDirectives(resolved, nowMs, graphId);
		const limit = clampLimit(opts?.maxPending ?? BOARD_STEERING_LIST_LIMIT);
		const target = (directiveId: string, graph: string, nodeId: string | null): string =>
			nodeId === null ? `${directiveId} (${graph})` : `${directiveId} (${graph}/${nodeId})`;
		const lines = [
			STEERING_TITLE,
			`Pending: ${pending.length}, expired-undelivered: ${expired.length}`,
			...pending.slice(0, limit).map((item) => `- ${target(item.directiveId, item.graphId, item.nodeId)}: ${item.instruction} (age ${item.ageMs}ms)`),
			...expired.slice(0, limit).map((item) => `- expired: ${target(item.directiveId, item.graphId, item.nodeId)}: cause=${item.cause}, age ${item.ageMs}ms`),
		];
		return lines.join("\n");
	} catch {
		return `${STEERING_TITLE}\nPending: unavailable (degraded)`;
	}
}

/**
 * Join the rendered brief sections in {@link BRIEF_SECTION_ORDER}
 * (frontier, history, steering, burn, drift) with `"\n\n"`, skipping empty
 * sections; all empty composes to the empty string.
 */
export function composeBriefSectionsInOrder(sections: BriefSectionTexts): string {
	const rendered = BRIEF_SECTION_ORDER.map((name) => sections[name] ?? "").filter((text) => text !== "");
	return rendered.join("\n\n");
}


/** One failing conformance verdict as the board reads it: the verdict row, projected. */
export interface ConformanceFailureBoardInput {
	verdictId: string;
	submissionId: string;
	project: string;
	tableName: string;
	corpusDigest: string;
	walksTotal: number;
	walksPassed: number;
	evaluatedAtMs: number;
	firstFailure: {
		walkId: string;
		kind: string;
		reason: string;
		steps: Array<{ event: string; to?: string }>;
	} | null;
}

/**
 * A failing conformance verdict as a board finding: the project, its
 * table, the corpus digest the verdict was computed against, the
 * walk counts, and the first failing walk printed (id, kind, reason,
 * steps) — the failure is legible from the board alone, per SB-3's
 * done-when. Read-only: the finding never mutates the runner.
 */
export interface ConformanceFailureFinding {
	query: Extract<BoardQueryId, "conformance-failures">;
	inputs: { nowMs: number; limit: number };
	severity: "warning";
	verdictId: string;
	submissionId: string;
	project: string;
	tableName: string;
	corpusDigest: string;
	walksTotal: number;
	walksPassed: number;
	walksFailed: number;
	evaluatedAtMs: number;
	firstFailingWalk: ConformanceFailureBoardInput["firstFailure"];
}

/**
 * Failing conformance verdicts as findings: most walks failed first,
 * then project ascending, verdict id ascending on ties — the same
 * inputs always yield the same board. At most `limit` findings.
 */
export function boardConformanceFailures(
	items: readonly ConformanceFailureBoardInput[],
	nowMs: number,
	limit: number = BOARD_CONFORMANCE_LIST_LIMIT,
): ConformanceFailureFinding[] {
	const bounded = clampLimit(limit);
	const findings: ConformanceFailureFinding[] = items.map((item) => ({
		query: "conformance-failures",
		inputs: { nowMs, limit: bounded },
		severity: "warning",
		verdictId: item.verdictId,
		submissionId: item.submissionId,
		project: item.project,
		tableName: item.tableName,
		corpusDigest: item.corpusDigest,
		walksTotal: item.walksTotal,
		walksPassed: item.walksPassed,
		walksFailed: item.walksTotal - item.walksPassed,
		evaluatedAtMs: item.evaluatedAtMs,
		firstFailingWalk: item.firstFailure,
	}));
	findings.sort(
		(a, b) => b.walksFailed - a.walksFailed || compareText(a.project, b.project) || compareText(a.verdictId, b.verdictId),
	);
	return findings.slice(0, bounded);
}

/** The most project rows one corpus-rollups answer carries; the totals row always rides along. */
export const BOARD_CORPUS_LIST_LIMIT = 100;

/** One graph's contribution to the corpus rollup (FSM Program SB-7.3, SPE-45274): its project plus the frontier and health counts the loop query path computed for it. */
export interface CorpusRollupInput {
	graph_id: string;
	/** The project the graph belongs to (its repo, or `unattributed`). */
	project: string;
	ready: number;
	blocked: number;
	terminal: number;
	node_count: number;
	/** Node counts by state, as `graph_health` reports them. */
	states: Readonly<Record<string, number>>;
}

/** One corpus-rollups board item: a per-project row (`project` set) or the totals row (`project: null`, `projects` = how many projects rolled up). */
export interface CorpusRollupItem {
	query: Extract<BoardQueryId, "corpus-rollups">;
	inputs: { nowMs: number; limit: number };
	kind: "corpus-project" | "corpus-totals";
	project: string | null;
	projects?: number;
	graphs: number;
	frontier: { ready: number; blocked: number; terminal: number };
	nodes: number;
	states: Record<string, number>;
}

/**
 * `corpus-rollups` (SB-7.3): the cross-project frontier/health
 * rollup — one item per project (its graphs' frontier totals and
 * node-state counts, project ascending) plus a totals item, so the
 * board answers "how is every project's graph estate doing" in one
 * query. Pure over the per-graph inputs the wiring computed through
 * the loop query path; project separation is exact — a graph counts
 * only under its own project.
 */
export function boardCorpusRollups(
	inputs: readonly CorpusRollupInput[],
	nowMs: number,
	limit: number = BOARD_CORPUS_LIST_LIMIT,
): CorpusRollupItem[] {
	const bounded = clampLimit(limit);
	interface Acc {
		graphs: number;
		ready: number;
		blocked: number;
		terminal: number;
		nodes: number;
		states: Record<string, number>;
	}
	const fresh = (): Acc => ({ graphs: 0, ready: 0, blocked: 0, terminal: 0, nodes: 0, states: {} });
	const add = (acc: Acc, input: CorpusRollupInput) => {
		acc.graphs++;
		acc.ready += input.ready;
		acc.blocked += input.blocked;
		acc.terminal += input.terminal;
		acc.nodes += input.node_count;
		for (const [state, count] of Object.entries(input.states))
			acc.states[state] = (acc.states[state] ?? 0) + count;
	};
	const byProject = new Map<string, Acc>();
	const totals = fresh();
	for (const input of inputs) {
		const acc = byProject.get(input.project) ?? fresh();
		add(acc, input);
		byProject.set(input.project, acc);
		add(totals, input);
	}
	const items: CorpusRollupItem[] = [...byProject.entries()]
		.sort(([a], [b]) => compareText(a, b))
		.slice(0, bounded)
		.map(([project, acc]) => ({
			query: "corpus-rollups" as const,
			inputs: { nowMs, limit: bounded },
			kind: "corpus-project" as const,
			project,
			graphs: acc.graphs,
			frontier: { ready: acc.ready, blocked: acc.blocked, terminal: acc.terminal },
			nodes: acc.nodes,
			states: acc.states,
		}));
	items.push({
		query: "corpus-rollups",
		inputs: { nowMs, limit: bounded },
		kind: "corpus-totals",
		project: null,
		projects: byProject.size,
		graphs: totals.graphs,
		frontier: { ready: totals.ready, blocked: totals.blocked, terminal: totals.terminal },
		nodes: totals.nodes,
		states: totals.states,
	});
	return items;
}
