import { describe, expect, test } from "bun:test";
import { type Dependency, type DependencyRow, dependencyModeFromEnv, evaluateDependencies, foldDependencies, parseDependency, type TargetStates, wouldCycle } from "./loop-dependencies.ts";

const dep = (graph_id: string, on_graph: string, node_id: string | null = null, on_node: string | null = null): Dependency => ({ graph_id, node_id, on_graph, on_node });
const row = (d: Dependency, removed = false): DependencyRow => ({ surface: "omp", ts: "t", payload: { action: "loop.dependency.declare", ...d, removed } });
const states = (o: Record<string, Record<string, string | null>>): TargetStates => new Map(Object.entries(o).map(([g, n]) => [g, new Map(Object.entries(n))]));

describe("parseDependency", () => {
	test("a loop and what it waits on; node ids optional", () => {
		expect(parseDependency({ graph_id: "a", on_graph: "b", node_id: "a/execute", on_node: "b/verify", reason: " because " })).toEqual({ ok: true, dependency: dep("a", "b", "a/execute", "b/verify"), removed: false, reason: "because" });
		expect(parseDependency({ graph_id: "a", on_graph: "b", remove: true })).toMatchObject({ ok: true, removed: true });
	});
	test("junk is refused", () => {
		for (const bad of [{ on_graph: "b" }, { graph_id: "a" }, { graph_id: "a b", on_graph: "b" }, { graph_id: "a", on_graph: "b", node_id: 4 }, { graph_id: "a", on_graph: "b", remove: "yes" }]) expect(parseDependency(bad as never).ok).toBe(false);
	});
});

describe("foldDependencies and cycles", () => {
	test("declared, retracted, re-declared; duplicates collapse; junk rows skipped", () => {
		const a = dep("a", "b");
		expect(foldDependencies([row(a), row(a), row(dep("a", "c")), row(a, true)])).toEqual([dep("a", "c")]);
		expect(foldDependencies([row(a), row(a, true), row(a)])).toEqual([a]);
		expect(foldDependencies([{ surface: "omp", ts: "t", payload: { action: "x" } }, { surface: "omp", ts: "t", payload: { action: "loop.dependency.declare", graph_id: "bad id" } }])).toEqual([]);
	});

	test("a loop waiting on itself or closing a ring (even through a third loop) is a cycle; a diamond is not", () => {
		expect(wouldCycle([], dep("a", "a"))).toBe(true);
		expect(wouldCycle([dep("b", "a")], dep("a", "b"))).toBe(true);
		expect(wouldCycle([dep("b", "c"), dep("c", "a")], dep("a", "b"))).toBe(true);
		expect(wouldCycle([dep("a", "b"), dep("a", "c"), dep("b", "d")], dep("c", "d"))).toBe(false);
	});
});

describe("evaluateDependencies", () => {
	test("a node target is met only when completed; canceled is dead; open is unmet; missing is unknown", () => {
		const d = dep("a", "b", null, "b/x");
		const at = (state: string | null) => evaluateDependencies([d], "a", "a/n", states({ b: { "b/x": state } })).evaluated[0]?.status;
		expect(at("completed")).toBe("met");
		expect(at("started")).toBe("unmet");
		expect(at(null)).toBe("unmet");
		expect(at("canceled")).toBe("dead");
		expect(evaluateDependencies([d], "a", "a/n", states({ b: { "b/y": "completed" } })).evaluated[0]?.status).toBe("unknown");
		expect(evaluateDependencies([d], "a", "a/n", states({})).evaluated[0]?.status).toBe("unknown");
	});

	test("a loop target is met when every node is finished and one completed; dead when all were canceled; unmet while any is open", () => {
		const d = dep("a", "b");
		const at = (nodes: Record<string, string | null>) => evaluateDependencies([d], "a", "a/n", states({ b: nodes })).evaluated[0]?.status;
		expect(at({ x: "completed", y: "canceled" })).toBe("met");
		expect(at({ x: "completed", y: "started" })).toBe("unmet");
		expect(at({ x: "canceled", y: "duplicate" })).toBe("dead");
		expect(at({ x: null })).toBe("unmet");
	});

	test("only dependencies that bear on the node count: its own, its loop's, not another node's or another loop's; held unless every one is met", () => {
		const deps = [dep("a", "b", "a/n", "b/x"), dep("a", "c"), dep("a", "d", "a/other", "d/z"), dep("z", "b")];
		const s = states({ b: { "b/x": "completed" }, c: { c1: "started" }, d: { "d/z": "started" } });
		const r = evaluateDependencies(deps, "a", "a/n", s);
		expect(r.evaluated.map((e) => e.dependency.on_graph)).toEqual(["b", "c"]);
		expect(r.held).toBe(true);
		expect(evaluateDependencies([deps[0] as Dependency], "a", "a/n", s).held).toBe(false);
		expect(evaluateDependencies(deps, "a", null, s).evaluated).toHaveLength(3);
		expect(evaluateDependencies([], "a", "a/n", s).held).toBe(false);
	});
});

describe("settings", () => {
	test("shadow or enforce, anything else is off", () => {
		expect(dependencyModeFromEnv(" Enforce ")).toBe("enforce");
		expect(dependencyModeFromEnv("shadow")).toBe("shadow");
		expect(dependencyModeFromEnv("on")).toBe("off");
	});
});
