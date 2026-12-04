/**
 * DAG wave planner (Graph Engineering upgrade, unit 1).
 *
 * `planWaves` layers a directed graph into waves with Kahn's algorithm:
 * wave 0 is every source (no incoming edge), and each following wave holds
 * the nodes whose predecessors have all landed in earlier waves, so a node
 * always sits in the earliest wave after its predecessors. Each wave is
 * sorted by node id, so the same graph always plans to the same waves
 * regardless of the order nodes and edges were supplied in.
 *
 * The planner is pure: it copies what it needs, never mutates its inputs,
 * and builds fresh result arrays on every call. It never throws on a
 * malformed graph:
 *
 * - edges naming a node that is not in `nodes` are ignored, so dangling
 *   references neither block nor pull phantom nodes into a wave;
 * - duplicate edges (and duplicate node ids) collapse to one;
 * - a directed cycle cannot be layered, so the result is
 *   `{ ok: false, cycle }` naming one real cycle, as the ids along it with
 *   the first repeated at the end (`["a", "b", "a"]` for `a -> b -> a`).
 */

/** A node in the graph to be layered. Only `id` (and the optional `phase`
 * hint) is read; extra fields are ignored. `phase` names the recorded
 * phase whose duration history `estimateNodeCost` / `predictedMakespan`
 * consume; when absent the history is keyed by node id. */
export interface WaveNode {
	id: string;
	phase?: string;
}

/** A directed edge `from -> to`: `from` must land in an earlier wave than `to`. */
export interface WaveEdge {
	from: string;
	to: string;
}

/** The waves for an acyclic graph, or one cycle when the graph cannot be layered. */
export type WavePlanResult = { ok: true; waves: string[][] } | { ok: false; cycle: string[] };

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One cycle through `remaining` (the nodes Kahn's algorithm could not place,
 * each of which still has an unplaced predecessor), as the ids along it
 * with the first repeated at the end. Iterative DFS with sorted starts and
 * sorted successors, so the same graph always names the same cycle. Returns
 * the remaining ids sorted when no cycle is found — unreachable when every
 * remaining node has indegree within `remaining`, but keeps the planner
 * total rather than throwing.
 */
function findCycle(remaining: ReadonlySet<string>, successors: ReadonlyMap<string, readonly string[]>): string[] {
	const ON_PATH = 1;
	const DONE = 2;
	const state = new Map<string, number>();
	for (const start of [...remaining].sort(compareText)) {
		if (state.has(start)) continue;
		const stack: Array<{ readonly id: string; next: number }> = [{ id: start, next: 0 }];
		const path: string[] = [start];
		state.set(start, ON_PATH);
		while (stack.length > 0) {
			const frame = stack[stack.length - 1];
			if (frame === undefined) break;
			const targets = successors.get(frame.id) ?? [];
			if (frame.next >= targets.length) {
				state.set(frame.id, DONE);
				stack.pop();
				path.pop();
				continue;
			}
			const target = targets[frame.next];
			frame.next += 1;
			if (target === undefined || !remaining.has(target)) continue;
			const seen = state.get(target);
			if (seen === ON_PATH) return [...path.slice(path.indexOf(target)), target];
			if (seen === undefined) {
				state.set(target, ON_PATH);
				stack.push({ id: target, next: 0 });
				path.push(target);
			}
		}
	}
	return [...remaining].sort(compareText);
}

/**
 * Layer `nodes` into waves: wave 0 holds the sources, and every other node
 * lands in the earliest wave after all of its predecessors. Returns
 * `{ ok: true, waves }`, or `{ ok: false, cycle }` naming one cycle when
 * the edges form one.
 */
export function planWaves(nodes: readonly WaveNode[], edges: readonly WaveEdge[]): WavePlanResult {
	const ids = new Set<string>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "") ids.add(node.id);
	}
	if (ids.size === 0) return { ok: true, waves: [] };

	const successors = new Map<string, Set<string>>();
	const indegree = new Map<string, number>();
	for (const id of ids) {
		successors.set(id, new Set());
		indegree.set(id, 0);
	}
	for (const edge of edges) {
		const from = edge?.from;
		const to = edge?.to;
		if (typeof from !== "string" || typeof to !== "string") continue;
		if (!ids.has(from) || !ids.has(to)) continue;
		const targets = successors.get(from);
		if (targets === undefined || targets.has(to)) continue;
		targets.add(to);
		indegree.set(to, (indegree.get(to) ?? 0) + 1);
	}
	const sortedSuccessors = new Map<string, string[]>();
	for (const [id, targets] of successors) sortedSuccessors.set(id, [...targets].sort(compareText));

	const waves: string[][] = [];
	const placed = new Set<string>();
	let frontier = [...ids].filter((id) => indegree.get(id) === 0).sort(compareText);
	while (frontier.length > 0) {
		waves.push(frontier);
		const next: string[] = [];
		for (const id of frontier) {
			placed.add(id);
			for (const target of sortedSuccessors.get(id) ?? []) {
				const left = (indegree.get(target) ?? 0) - 1;
				indegree.set(target, left);
				if (left === 0) next.push(target);
			}
		}
		next.sort(compareText);
		frontier = next;
	}

	if (placed.size !== ids.size) {
		const remaining = new Set([...ids].filter((id) => !placed.has(id)));
		return { ok: false, cycle: findCycle(remaining, sortedSuccessors) };
	}
	return { ok: true, waves };
}

/**
 * Frontier position of one node in a planned DAG (S4 4.3 lane recall at
 * dispatch). Pure and total like `planWaves`: never throws, never mutates
 * its inputs, and derives the wave from `planWaves` output so the position
 * always agrees with the planner's layering.
 *
 * - `wave` is the node's 0-based index into the `planWaves` waves and
 *   `waveCount` the number of waves; both degrade to `-1` / `0` when the
 *   node is absent from the graph or the graph is cyclic (fail-open: a
 *   caller can still render the counts below).
 * - `depsDone` / `depsPending` count the node's direct predecessors
 *   (unique edges `-> nodeId`) that are / are not in `doneNodeIds`;
 *   dangling and duplicate edges collapse exactly as in `planWaves`.
 * - `done` / `pending` count every graph node (not just the node's deps)
 *   in / not in `doneNodeIds`, so a brief can state the node's place in
 *   the whole frontier, not only its own dependencies.
 */
export interface FrontierPosition {
	nodeId: string;
	wave: number;
	waveCount: number;
	depsDone: number;
	depsPending: number;
	done: number;
	pending: number;
}

/** The frontier position of `nodeId` given the ids already done. */
export function frontierPosition(
	nodes: readonly WaveNode[],
	edges: readonly WaveEdge[],
	nodeId: string,
	doneNodeIds: readonly string[] = [],
): FrontierPosition {
	const ids = new Set<string>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "") ids.add(node.id);
	}
	const done = new Set<string>();
	for (const id of doneNodeIds) {
		if (typeof id === "string" && ids.has(id)) done.add(id);
	}
	const predecessors = new Set<string>();
	for (const edge of edges) {
		const from = edge?.from;
		const to = edge?.to;
		if (typeof from !== "string" || typeof to !== "string") continue;
		if (to !== nodeId || from === nodeId) continue;
		if (!ids.has(from)) continue;
		predecessors.add(from);
	}
	let depsDone = 0;
	for (const predecessor of predecessors) {
		if (done.has(predecessor)) depsDone += 1;
	}
	const plan = planWaves(nodes, edges);
	let wave = -1;
	let waveCount = 0;
	if (plan.ok) {
		waveCount = plan.waves.length;
		for (let index = 0; index < plan.waves.length; index += 1) {
			if (plan.waves[index]?.includes(nodeId)) {
				wave = index;
				break;
			}
		}
	}
	return {
		nodeId,
		wave,
		waveCount,
		depsDone,
		depsPending: predecessors.size - depsDone,
		done: done.size,
		pending: ids.size - done.size,
	};
}

/**
 * Wave cost estimation on recorded phase durations (S6 6.2).
 *
 * `planWaves` above stays the single source of layering; nothing here
 * changes it. `estimateNodeCost` and `predictedMakespan` are pure
 * services over an injected duration history (the per-phase percentile
 * summaries `loop-clock.ts` computes as `phaseDurations`): they do no
 * store I/O, never read the wall clock (an optional `nowMs` is injected
 * by the caller), never mutate their inputs, and never throw on a
 * malformed history or graph (fail-open).
 *
 * A node's cost is its recorded `p50Ms` for its phase (or, when the node
 * carries no phase or the phase has no entry, for its node id). A wave
 * runs its nodes in parallel, so a wave's predicted duration is the
 * slowest node in it, and the makespan is the sum over waves, which run
 * sequentially. With no usable history an estimate is `null` and
 * labelled `provisional` with an explicit `reason` — never `0` and never
 * a precise-looking number — so cold history renders as provisional on
 * the board rather than as a fake measurement. `estimateErrorMs` is
 * `predicted - actual` (or `null` when either side is unknown), and
 * `predictedMakespan` carries the per-wave error for the board when the
 * caller supplies the actual duration of each wave.
 */

/** One recorded phase duration, as `loop-clock.ts` summarises it. */
export interface RecordedPhaseDuration {
	count: number;
	p50Ms: number | null;
	p95Ms: number | null;
}

/**
 * Injected recorded phase durations: phase (or node id) to its percentile
 * summary. Structurally compatible with `ClockAggregates["phaseDurations"]`.
 */
export type DurationHistory = Record<string, RecordedPhaseDuration>;

/** The estimated cost of one node, or why it could not be estimated. */
export interface NodeCostEstimate {
	nodeId: string;
	phase: string | null;
	/** The recorded `p50Ms`, or `null` when provisional (never `0` for cold history). */
	costMs: number | null;
	provisional: boolean;
	/** Board label: `provisional: …` or `recorded (n=…)`. Never precise when provisional. */
	label: string;
	/** Why the estimate is provisional, or `null` when recorded. */
	reason: string | null;
	sampleCount: number;
}

/** The predicted duration of one planned wave, plus its board error when the actual is known. */
export interface WaveEstimate {
	waveIndex: number;
	nodeIds: string[];
	predictedMs: number | null;
	provisional: boolean;
	label: string;
	reason: string | null;
	/** `predicted - actual` for this wave, or `null` when the actual was not supplied. */
	errorMs: number | null;
}

/** The predicted makespan of a whole plan, with per-wave estimates for the board. */
export interface WaveMakespanEstimate {
	waves: WaveEstimate[];
	predictedMakespanMs: number | null;
	actualMakespanMs: number | null;
	/** `predicted - actual` over the whole plan, or `null` when any side is unknown. */
	errorMs: number | null;
	predictedCompletionMs: number | null;
	provisional: boolean;
	label: string;
	reason: string | null;
}

/** Options for the estimators. `nowMs` is injected; the wall clock is never read here. */
export interface WaveEstimateOptions {
	nowMs?: number;
	/** Actual duration of each wave, in wave order; entries the board already knows. */
	actualByWave?: readonly (number | null | undefined)[];
}

function recordedCost(entry: RecordedPhaseDuration | null | undefined): number | null {
	if (entry === null || entry === undefined || typeof entry !== "object") return null;
	const p50 = entry.p50Ms;
	const count = entry.count;
	if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return null;
	if (typeof p50 !== "number" || !Number.isFinite(p50) || p50 < 0) return null;
	return p50;
}

function sampleCountOf(entry: RecordedPhaseDuration | null | undefined): number {
	if (entry === null || entry === undefined || typeof entry !== "object") return 0;
	const count = entry.count;
	return typeof count === "number" && Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * The estimated cost of one node from recorded durations.
 * Cost is the recorded `p50Ms` for the node's phase (falling back to the
 * node id when the node has no phase or the phase has no entry). When
 * the history is absent, is not an object, or holds no usable sample for
 * the node, the estimate is provisional: `costMs` is `null` (never `0`)
 * and `label` carries the reason as text for the board.
 */
export function estimateNodeCost(
	node: { id?: string; phase?: string } | null | undefined,
	history?: DurationHistory | null,
	_options?: WaveEstimateOptions,
): NodeCostEstimate {
	const nodeId = typeof node?.id === "string" ? node.id : "";
	const phase = typeof node?.phase === "string" && node.phase !== "" ? node.phase : null;
	const table = history !== null && history !== undefined && typeof history === "object" ? history : null;
	if (table === null) {
		const reason = "no recorded phase durations (cold history)";
		return { nodeId, phase, costMs: null, provisional: true, label: `provisional: ${reason}`, reason, sampleCount: 0 };
	}
	const keys = phase !== null ? [phase, nodeId] : [nodeId];
	for (const key of keys) {
		if (key === "") continue;
		let entry: RecordedPhaseDuration | null | undefined;
		try {
			entry = table[key];
		} catch {
			entry = undefined;
		}
		const costMs = recordedCost(entry);
		if (costMs !== null) {
			const sampleCount = sampleCountOf(entry);
			return { nodeId, phase, costMs, provisional: false, label: `recorded (n=${sampleCount})`, reason: null, sampleCount };
		}
	}
	const reason = phase !== null ? `no recorded duration for phase '${phase}'` : `no recorded duration for node '${nodeId}'`;
	return { nodeId, phase, costMs: null, provisional: true, label: `provisional: ${reason}`, reason, sampleCount: 0 };
}

/**
 * `predicted - actual` for a wave or a whole plan, or `null` when either
 * side is unknown. Never synthesises `0` for a missing side, so a
 * provisional prediction can never report a zero error.
 */
export function estimateErrorMs(predictedMs: number | null | undefined, actualMs: number | null | undefined): number | null {
	if (typeof predictedMs !== "number" || typeof actualMs !== "number") return null;
	if (!Number.isFinite(predictedMs) || !Number.isFinite(actualMs)) return null;
	return predictedMs - actualMs;
}

/**
 * Predicted makespan of the waves `planWaves` lays out for the graph:
 * each wave's predicted duration is the slowest (max) node cost in it
 * and the makespan is the sum over waves. Any provisional node makes its
 * wave — and therefore the whole makespan — provisional (`null`, labelled
 * with the offending reasons), never a partial precise sum. A cyclic or
 * empty graph is likewise provisional. When the caller supplies
 * `actualByWave`, each wave's `errorMs` (and the plan's `errorMs`) is
 * `predicted - actual` for the board; pass an injected `nowMs` to get
 * `predictedCompletionMs` as `nowMs + predictedMakespanMs`.
 */
export function predictedMakespan(
	nodes: readonly WaveNode[],
	edges: readonly WaveEdge[],
	history?: DurationHistory | null,
	options?: WaveEstimateOptions,
): WaveMakespanEstimate {
	const plan = planWaves(nodes, edges);
	if (!plan.ok) {
		const reason = `cyclic graph cannot be layered (${plan.cycle.join(" -> ")})`;
		return { waves: [], predictedMakespanMs: null, actualMakespanMs: null, errorMs: null, predictedCompletionMs: null, provisional: true, label: `provisional: ${reason}`, reason };
	}
	if (plan.waves.length === 0) {
		const reason = "empty plan has no waves to estimate";
		return { waves: [], predictedMakespanMs: null, actualMakespanMs: null, errorMs: null, predictedCompletionMs: null, provisional: true, label: `provisional: ${reason}`, reason };
	}
	const byId = new Map<string, WaveNode>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "" && !byId.has(node.id)) byId.set(node.id, node);
	}
	const actualByWave = options?.actualByWave;
	const nowMs = options?.nowMs;
	const waves: WaveEstimate[] = [];
	for (let index = 0; index < plan.waves.length; index += 1) {
		const nodeIds = [...(plan.waves[index] ?? [])].sort(compareText);
		const estimates = nodeIds.map((id) => estimateNodeCost(byId.get(id) ?? { id }, history));
		const provisionalNodes = estimates.filter((estimate) => estimate.provisional);
		if (provisionalNodes.length > 0) {
			const reason = provisionalNodes.map((estimate) => estimate.reason ?? "unknown").join("; ");
			waves.push({ waveIndex: index, nodeIds, predictedMs: null, provisional: true, label: `provisional: ${reason}`, reason, errorMs: null });
			continue;
		}
		let predictedMs: number | null = 0;
		for (const estimate of estimates) {
			if (estimate.costMs !== null && estimate.costMs > (predictedMs ?? 0)) predictedMs = estimate.costMs;
		}
		const sampleCount = estimates.reduce((total, estimate) => total + estimate.sampleCount, 0);
		const actual = actualByWave?.[index];
		const actualMs = typeof actual === "number" && Number.isFinite(actual) ? actual : null;
		waves.push({ waveIndex: index, nodeIds, predictedMs, provisional: false, label: `recorded (n=${sampleCount})`, reason: null, errorMs: estimateErrorMs(predictedMs, actualMs) });
	}
	const provisional = waves.some((wave) => wave.provisional);
	if (provisional) {
		const reason = waves.filter((wave) => wave.provisional).map((wave) => `wave ${wave.waveIndex}: ${wave.reason ?? "unknown"}`).join("; ");
		return { waves, predictedMakespanMs: null, actualMakespanMs: null, errorMs: null, predictedCompletionMs: null, provisional: true, label: `provisional: ${reason}`, reason };
	}
	let predictedMakespanMs = 0;
	for (const wave of waves) predictedMakespanMs += wave.predictedMs ?? 0;
	const actuals = actualByWave ?? [];
	const allActual = actuals.length >= waves.length && waves.every((_, index) => typeof actuals[index] === "number" && Number.isFinite(actuals[index]));
	const actualMakespanMs = allActual ? waves.reduce((total, _, index) => total + (actuals[index] as number), 0) : null;
	const completion = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs + predictedMakespanMs : null;
	return { waves, predictedMakespanMs, actualMakespanMs, errorMs: estimateErrorMs(predictedMakespanMs, actualMakespanMs), predictedCompletionMs: completion, provisional: false, label: "recorded", reason: null };
}
