import { describe, expect, test } from "bun:test";
import { compareSubgraphEntries, foldLibrary, instantiateTemplate, parseInstantiateInput, parsePublishInput, renameNode, resolveSubgraphEntry, type SubgraphEntry, subgraphFromEnv } from "./subgraph-library.ts";

const entry = (over: Partial<SubgraphEntry> = {}): SubgraphEntry => ({
	name: "ship-flow",
	source_graph: "ut-1",
	repo: "owner/a",
	description: "the proven flow",
	nodes: [
		{ node_id: "ut-1/plan", state: "completed" },
		{ node_id: "ut-1/execute", state: "completed" },
	],
	steps: [
		{ node_id: "ut-1/plan", step: 1 },
		{ node_id: "ut-1/execute", step: 2 },
	],
	edges: [{ from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }],
	published_by: "omp",
	published_at: "t",
	...over,
});
const row = (e: SubgraphEntry) => ({ surface: e.published_by, ts: e.published_at, payload: { action: "subgraph.publish", name: e.name, source_graph: e.source_graph, repo: e.repo, description: e.description, nodes: e.nodes, steps: e.steps, edges: e.edges } });

describe("parsing", () => {
	test("publish, name and instantiate inputs", () => {
		expect(parsePublishInput({ graph_id: "ut-1", name: "ship-flow", description: " x " })).toEqual({ ok: true, graph_id: "ut-1", name: "ship-flow", description: "x" });
		for (const bad of [{ name: "x" }, { graph_id: "ut-1" }, { graph_id: "ut-1", name: "Has Caps" }, { graph_id: "bad id", name: "x" }]) expect(parsePublishInput(bad as never).ok).toBe(false);
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: "owner/a", branch: "feat/x" })).toEqual({ ok: true, name: "ship-flow", source_repo: undefined, graph_id: "ut-9", repo: "owner/a", branch: "feat/x" });
		expect(parseInstantiateInput({ name: "ship-flow", source_repo: null, graph_id: "ut-9" })).toMatchObject({ ok: true, source_repo: null });
		expect(parseInstantiateInput({ name: "ship-flow", source_repo: "", graph_id: "ut-9" })).toMatchObject({ ok: true, source_repo: null });
		expect(parseInstantiateInput({ name: "ship-flow", source_repo: "owner/b", graph_id: "ut-9" })).toMatchObject({ ok: true, source_repo: "owner/b" });
		expect(parseInstantiateInput({ name: "ship-flow", source_repo: "nope", graph_id: "ut-9" }).ok).toBe(false);
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: "nope" }).ok).toBe(false);
		// Explicit repo:null (unscoped) is distinct from omitted repo (fall back to the source repository);
		// repo:"" reads as unscoped too, exactly like source_repo:"".
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: null })).toMatchObject({ ok: true, repo: null });
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: "" })).toMatchObject({ ok: true, repo: null });
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9" })).toMatchObject({ ok: true, repo: undefined });
		expect(subgraphFromEnv(" ON ")).toBe(true);
		expect(subgraphFromEnv("1")).toBe(false);
	});
});

describe("foldLibrary", () => {
	test("the newest publish per name wins; other names survive; junk and oversized publishes are skipped", () => {
		const first = entry();
		const newer = entry({ description: "v2", edges: [] });
		const other = entry({ name: "review-flow", source_graph: "ut-2" });
		const folded = foldLibrary([row(first), row(other), row(newer)]);
		expect(folded.map((e) => [e.name, e.description])).toEqual([
			["review-flow", "the proven flow"],
			["ship-flow", "v2"],
		]);
		const crossRepo = entry({ repo: "owner/b", description: "v3" });
		expect(foldLibrary([row(first), row(crossRepo)]).map((e) => [e.name, e.repo, e.description])).toEqual([
			["ship-flow", "owner/a", "the proven flow"],
			["ship-flow", "owner/b", "v3"],
		]);
		const junk = { surface: "omp", ts: "t", payload: { action: "subgraph.publish", name: "Bad Name", source_graph: "ut-1", nodes: [{ node_id: "x" }] } };
		const huge = entry({ name: "huge", nodes: Array.from({ length: 201 }, (_, i) => ({ node_id: `n${i}`, state: null })) });
		expect(foldLibrary([junk, row(huge)])).toEqual([]);
		const foreign = entry({ name: "foreign", nodes: [{ node_id: "shared/setup", state: "completed" }, { node_id: "ut-1/plan", state: "completed" }], steps: [{ node_id: "shared/setup", step: 1 }, { node_id: "ut-1/plan", step: 2 }], edges: [{ from_node: "ut-1/plan", to_node: "shared/setup", kind: "depends" }, { from_node: "ut-1/plan", to_node: "ut-1/plan", kind: "depends" }] });
		// Strict: one foreign node/step/edge rejects the whole publish; no partial template is folded.
		expect(foldLibrary([row(foreign)])).toEqual([]);
		expect(foldLibrary([row(entry({ name: "bad-edge", edges: [{ from_node: "ut-1/plan", to_node: "ut-1/execute", kind: "bogus" }] }))])).toEqual([]);
		expect(foldLibrary([row(entry({ name: "ghost-step", steps: [{ node_id: "ut-1/ghost", step: 1 }] }))])).toEqual([]);
		expect(foldLibrary([row(entry({ name: "dup-node", nodes: [{ node_id: "ut-1/plan", state: null }, { node_id: "ut-1/plan", state: null }], steps: [], edges: [] }))])).toEqual([]);
		expect(foldLibrary([row(entry({ name: "bad-state", nodes: [{ node_id: "ut-1/plan", state: "bogus" as never }], steps: [], edges: [] }))])).toEqual([]);
		const dupEdges = entry({ name: "dup-edges", edges: [{ from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/plan", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "requires" }] });
		expect(foldLibrary([row(dupEdges)])[0]!.edges).toEqual([{ from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "requires" }]);
		const flood = [...Array.from({ length: 60 }, (_, i) => row(entry({ name: `f-${i}`, repo: "owner/a" }))), row(entry({ name: "keep-me", repo: "owner/b" })), row(entry({ name: "f-55", repo: "owner/a", description: "late republish of a quarantined key" }))];
		const foldedFlood = foldLibrary(flood);
		// The fold itself enforces the per-repository bound: the first 50 distinct names per repository survive, later ones are quarantined, and another repository is unaffected.
		expect(foldedFlood.filter((e) => e.repo === "owner/a").map((e) => e.name).sort()).toEqual(Array.from({ length: 50 }, (_, i) => `f-${i}`).sort());
		expect(foldedFlood.filter((e) => e.repo === "owner/b").map((e) => e.name)).toEqual(["keep-me"]);
	});
});

describe("instantiateTemplate", () => {
	test("the source graph's prefix is rewritten, other ids are kept distinct, states reset to pending, collisions refused", () => {
		expect(renameNode("ut-1/execute", "ut-1", "ut-9")).toBe("ut-9/execute");
		expect(renameNode("shared/setup", "ut-1", "ut-9")).toBe("ut-9/shared/setup");
		expect(renameNode("a/x/y", "ut-1", "ut-9")).not.toBe(renameNode("b/x/y", "ut-1", "ut-9"));
		expect(renameNode("ut-1", "ut-1", "ut-9")).toBe("ut-9/ut-1");
		const plan = instantiateTemplate(entry(), "ut-9");
		expect(plan.nodes).toEqual([
			{ node_id: "ut-9/plan", state: null },
			{ node_id: "ut-9/execute", state: null },
		]);
		// instantiateTemplate agrees with renameNode: foreign and bare ids re-home whole (staying distinct);
		// only a malformed or empty-suffix own-prefix id throws.
		expect(instantiateTemplate(entry({ nodes: [{ node_id: "shared/setup", state: null }, { node_id: "a/x/y", state: null }, { node_id: "b/x/y", state: null }], steps: [], edges: [] }), "ut-9").nodes.map((n) => n.node_id)).toEqual(["ut-9/shared/setup", "ut-9/a/x/y", "ut-9/b/x/y"]);
		expect(instantiateTemplate(entry({ nodes: [{ node_id: "ut-1", state: null }], steps: [], edges: [] }), "ut-9").nodes[0]!.node_id).toBe("ut-9/ut-1");
		expect(() => instantiateTemplate(entry({ nodes: [{ node_id: "ut-1/", state: null }] }), "ut-9")).toThrow(/does not carry/);
		expect(() => instantiateTemplate(entry({ nodes: [{ node_id: "bad id", state: null }] }), "ut-9")).toThrow(/does not carry/);
		expect(() => instantiateTemplate(entry({ nodes: [{ node_id: "ut-1/plan", state: null }, { node_id: "ut-1/plan", state: null }] }), "ut-9")).toThrow(/collision/);
		expect(plan.steps.map((s) => s.node_id)).toEqual(["ut-9/plan", "ut-9/execute"]);
		expect(plan.edges).toEqual([{ from_node: "ut-9/execute", to_node: "ut-9/plan", kind: "depends" }]);
		expect(instantiateTemplate(entry({ edges: [{ from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }, { from_node: "ut-1/plan", to_node: "ut-1/plan", kind: "loopback" }] }), "ut-9").edges).toEqual([{ from_node: "ut-9/execute", to_node: "ut-9/plan", kind: "depends" }]);
	});
	test("resolution is repo-scoped or ambiguous, and the comparator is antisymmetric with a true zero", () => {
		const a = entry({ repo: "owner/a", published_at: "t" });
		const b = entry({ repo: "owner/b", published_at: "t" });
		expect(compareSubgraphEntries(a, b)).toBe(-compareSubgraphEntries(b, a));
		expect(compareSubgraphEntries(a, entry({ repo: "owner/a", published_at: "t" }))).toBe(0);
		expect(resolveSubgraphEntry([a, b], "ship-flow", undefined)).toEqual({ kind: "ambiguous", repos: ["owner/a", "owner/b"] });
		const nul = entry({ repo: null });
		expect(resolveSubgraphEntry([a, nul], "ship-flow", null)).toEqual({ kind: "entry", entry: nul });
		expect(resolveSubgraphEntry([a, nul], "ship-flow", undefined).kind).toBe("ambiguous");
		expect(resolveSubgraphEntry([a, b], "ship-flow", "owner/b")).toEqual({ kind: "entry", entry: b });
		expect(resolveSubgraphEntry([a], "ship-flow", "owner/b")).toEqual({ kind: "missing" });
	});
});
