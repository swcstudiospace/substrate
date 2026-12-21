import { describe, expect, test } from "bun:test";
import { foldLibrary, instantiateTemplate, parseInstantiateInput, parsePublishInput, renameNode, type SubgraphEntry, subgraphFromEnv } from "./subgraph-library.ts";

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
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: "owner/a", branch: "feat/x" })).toEqual({ ok: true, name: "ship-flow", graph_id: "ut-9", repo: "owner/a", branch: "feat/x" });
		expect(parseInstantiateInput({ name: "ship-flow", graph_id: "ut-9", repo: "nope" }).ok).toBe(false);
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
		expect(foldLibrary([row(first), row(crossRepo)]).map((e) => [e.name, e.repo, e.description])).toEqual([["ship-flow", "owner/b", "v3"]]);
		const junk = { surface: "omp", ts: "t", payload: { action: "subgraph.publish", name: "Bad Name", source_graph: "ut-1", nodes: [{ node_id: "x" }] } };
		const huge = entry({ name: "huge", nodes: Array.from({ length: 201 }, (_, i) => ({ node_id: `n${i}`, state: null })) });
		expect(foldLibrary([junk, row(huge)])).toEqual([]);
	});
});

describe("instantiateTemplate", () => {
	test("the source graph's prefix is rewritten, other ids are kept, states reset to pending", () => {
		expect(renameNode("ut-1/execute", "ut-1", "ut-9")).toBe("ut-9/execute");
		expect(renameNode("shared/setup", "ut-1", "ut-9")).toBe("shared/setup");
		expect(renameNode("ut-1", "ut-1", "ut-9")).toBe("ut-1");
		const plan = instantiateTemplate(entry({ nodes: [{ node_id: "ut-1/plan", state: "completed" }, { node_id: "shared/setup", state: "completed" }] }), "ut-9");
		expect(plan.nodes).toEqual([
			{ node_id: "ut-9/plan", state: null },
			{ node_id: "shared/setup", state: null },
		]);
		expect(plan.steps.map((s) => s.node_id)).toEqual(["ut-9/plan", "ut-9/execute"]);
		expect(plan.edges).toEqual([{ from_node: "ut-9/execute", to_node: "ut-9/plan", kind: "depends" }]);
	});
});
