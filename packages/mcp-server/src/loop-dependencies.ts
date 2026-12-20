/**
 * Cross-loop dependencies (Substrate 40 F28): one loop's node, or the whole loop, waits on another loop's node or completion.
 *
 * A dependency is declared by an authenticated surface as one reserved `loop.dependency.declare` note on the single chain `loop-dependencies`: this loop (and optionally one of its nodes) waits on
 * that loop (and optionally one of its nodes). The latest note per dependency wins, and `removed: true` retracts one. The set is the fold of that chain; a dependency that would close a cycle between
 * loops is refused when declared, so a deadlock cannot be written.
 *
 * A dependency is met when its target node is `completed`, or when every node of the target loop is finished and at least one completed. It is `dead` when the target was canceled (nothing will ever satisfy it:
 * the dependency needs retracting) and `unknown` when the target loop or node cannot be found. Only `met` releases a hold. `SUBSTRATE_LOOP_DEPENDENCIES=shadow` reports what would hold a claim, `enforce` refuses
 * the claim before the lease is taken.
 *
 * Pure: the input check, the fold, the cycle check and the evaluation.
 */
export const DEPENDENCY_ACTION = "loop.dependency.declare";
export const DEPENDENCY_SESSION = "loop-dependencies";
export const DEPENDENCY_WINDOW = 500;

export type DependencyMode = "off" | "shadow" | "enforce";

/** `SUBSTRATE_LOOP_DEPENDENCIES`: `shadow` or `enforce`, anything else is off. */
export function dependencyModeFromEnv(raw: string | undefined): DependencyMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

export interface Dependency {
	graph_id: string;
	node_id: string | null;
	on_graph: string;
	on_node: string | null;
}

export const dependencyKey = (d: Dependency): string => `${d.graph_id}\u0000${d.node_id ?? ""}\u0000${d.on_graph}\u0000${d.on_node ?? ""}`;

const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

export type DependencyParse = { ok: true; dependency: Dependency; removed: boolean; reason: string | null } | { ok: false; problem: string };

export function parseDependency(input: { graph_id?: unknown; node_id?: unknown; on_graph?: unknown; on_node?: unknown; remove?: unknown; reason?: unknown }): DependencyParse {
	const field = (value: unknown, label: string, re: RegExp, required: boolean): string | null | { problem: string } => {
		if (value === undefined || value === null) return required ? { problem: `${label} is required` } : null;
		return typeof value === "string" && re.test(value) ? value : { problem: `${label} is malformed` };
	};
	const graph = field(input.graph_id, "graph_id", GRAPH_RE, true);
	const node = field(input.node_id, "node_id", NODE_RE, false);
	const onGraph = field(input.on_graph, "on_graph", GRAPH_RE, true);
	const onNode = field(input.on_node, "on_node", NODE_RE, false);
	for (const value of [graph, node, onGraph, onNode]) if (value !== null && typeof value === "object") return { ok: false, problem: value.problem };
	if (input.remove !== undefined && typeof input.remove !== "boolean") return { ok: false, problem: "remove must be true or false" };
	if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, problem: "reason must be text" };
	const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? input.reason.trim().slice(0, 240) : null;
	return { ok: true, dependency: { graph_id: graph as string, node_id: node as string | null, on_graph: onGraph as string, on_node: onNode as string | null }, removed: input.remove === true, reason };
}

export interface DependencyRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** The standing dependencies, in the order first declared (oldest rows first). A malformed row is skipped; a retracted dependency can be declared again. */
export function foldDependencies(rows: readonly DependencyRow[]): Dependency[] {
	const standing = new Map<string, Dependency>();
	for (const row of rows) {
		const p = row.payload;
		if (p["action"] !== DEPENDENCY_ACTION) continue;
		const parsed = parseDependency({ graph_id: p["graph_id"], node_id: p["node_id"], on_graph: p["on_graph"], on_node: p["on_node"] });
		if (!parsed.ok) continue;
		const key = dependencyKey(parsed.dependency);
		if (p["removed"] === true) standing.delete(key);
		else if (!standing.has(key)) standing.set(key, parsed.dependency);
	}
	return [...standing.values()];
}

/** Whether declaring `next` would close a cycle between loops (a loop waiting, however indirectly, on itself). Over-cautious for node-level dependencies: it reasons about loops, not nodes. */
export function wouldCycle(existing: readonly Dependency[], next: Dependency): boolean {
	if (next.graph_id === next.on_graph) return true;
	const seen = new Set<string>();
	const stack = [next.on_graph];
	while (stack.length > 0) {
		const at = stack.pop() as string;
		if (at === next.graph_id) return true;
		if (seen.has(at)) continue;
		seen.add(at);
		for (const dep of existing) if (dep.graph_id === at) stack.push(dep.on_graph);
	}
	return false;
}

export type DependencyStatus = "met" | "unmet" | "dead" | "unknown";

export interface Evaluated {
	dependency: Dependency;
	status: DependencyStatus;
	/** The state the target is in, for the reader. */
	target_state: string | null;
}

/** Node states by graph; a graph absent from the map could not be read. */
export type TargetStates = ReadonlyMap<string, ReadonlyMap<string, string | null>>;

const FINISHED = new Set(["completed", "canceled", "duplicate"]);

function statusOf(dep: Dependency, states: TargetStates): Evaluated {
	const nodes = states.get(dep.on_graph);
	if (nodes === undefined || nodes.size === 0) return { dependency: dep, status: "unknown", target_state: null };
	if (dep.on_node !== null) {
		if (!nodes.has(dep.on_node)) return { dependency: dep, status: "unknown", target_state: null };
		const state = nodes.get(dep.on_node) ?? null;
		return { dependency: dep, status: state === "completed" ? "met" : state === "canceled" || state === "duplicate" ? "dead" : "unmet", target_state: state };
	}
	const all = [...nodes.values()];
	if (!all.every((state) => state !== null && FINISHED.has(state))) return { dependency: dep, status: "unmet", target_state: "open" };
	return all.some((state) => state === "completed") ? { dependency: dep, status: "met", target_state: "finished" } : { dependency: dep, status: "dead", target_state: "canceled" };
}

/** The dependencies that bear on a node (its own and its loop's), or on a loop when `nodeId` is null (all of them), each evaluated. */
export function evaluateDependencies(deps: readonly Dependency[], graphId: string, nodeId: string | null, states: TargetStates): { held: boolean; evaluated: Evaluated[] } {
	const evaluated = deps.filter((dep) => dep.graph_id === graphId && (nodeId === null || dep.node_id === null || dep.node_id === nodeId)).map((dep) => statusOf(dep, states));
	return { held: evaluated.some((e) => e.status !== "met"), evaluated };
}

/** The loops a set of dependencies reads the states of. */
export const targetsOf = (deps: readonly Dependency[], graphId: string, nodeId: string | null): string[] => [...new Set(evaluateDependencies(deps, graphId, nodeId, new Map()).evaluated.map((e) => e.dependency.on_graph))].sort();
