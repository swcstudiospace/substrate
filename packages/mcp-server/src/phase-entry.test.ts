import { describe, expect, test } from "bun:test";
import { matchSimilarNode, nodeSuffix, parsePhaseEntryInput, phaseEntryFromEnv, type SimilarPhase, summarizeSimilar } from "./phase-entry.ts";

const row = (over: Partial<SimilarPhase>): SimilarPhase => ({ graph_id: "g", node_id: "g/execute", via: "same-node", state: "completed", repo: "o/r", cost_usd: null, tokens: null, executions: null, reworks: null, convergence: null, ...over });

describe("parsePhaseEntryInput", () => {
	test("graph and node required, limit defaults and is bounded", () => {
		expect(parsePhaseEntryInput({ graph_id: "ut-1", node_id: "ut-1/execute" })).toEqual({ ok: true, graph_id: "ut-1", node_id: "ut-1/execute", limit: 5 });
		expect(parsePhaseEntryInput({ graph_id: "ut-1", node_id: "ut-1/execute", limit: 20 }).ok).toBe(true);
		for (const bad of [{ node_id: "x" }, { graph_id: "ut-1" }, { graph_id: "bad id", node_id: "x" }, { graph_id: "ut-1", node_id: "has space" }, { graph_id: "ut-1", node_id: "x", limit: 0 }, { graph_id: "ut-1", node_id: "x", limit: 21 }, { graph_id: "ut-1", node_id: "x", limit: 2.5 }]) expect(parsePhaseEntryInput(bad as never).ok).toBe(false);
	});

	test("on, 1, true and yes enable; anything else is off", () => {
		expect(phaseEntryFromEnv(" On ")).toBe(true);
		expect(phaseEntryFromEnv("1")).toBe(true);
		expect(phaseEntryFromEnv("true")).toBe(true);
		expect(phaseEntryFromEnv("onn")).toBe(false);
		expect(phaseEntryFromEnv("2")).toBe(false);
		expect(phaseEntryFromEnv(undefined)).toBe(false);
	});
});

describe("matching", () => {
	test("the step name is the part after the last slash", () => {
		expect(nodeSuffix("ut-1/execute")).toBe("execute");
		expect(nodeSuffix("a/b/c")).toBe("c");
		expect(nodeSuffix("execute")).toBe("execute");
	});

	test("an exact node wins; else the first node with the same step name; else nothing", () => {
		expect(matchSimilarNode(["b/plan", "b/execute"], "b/execute")).toEqual({ node_id: "b/execute", via: "same-node" });
		expect(matchSimilarNode(["a/plan", "a/execute"], "b/execute")).toEqual({ node_id: "a/execute", via: "same-step" });
		expect(matchSimilarNode(["a/plan"], "b/execute")).toBeNull();
	});
});

describe("summarizeSimilar", () => {
	test("worked is completed, failed is canceled or duplicate, anything else is neither", () => {
		const rows = [row({ graph_id: "a", state: "completed" }), row({ graph_id: "b", state: "canceled" }), row({ graph_id: "c", state: "duplicate" }), row({ graph_id: "d", state: "started" }), row({ graph_id: "e", state: null })];
		const summary = summarizeSimilar(rows);
		expect(summary.worked.map((r) => r.graph_id)).toEqual(["a"]);
		expect(summary.failed.map((r) => r.graph_id)).toEqual(["b", "c"]);
	});

	test("cost is the median over the matches that carry a spend, with mean and range; no spend is null", () => {
		const rows = [row({ cost_usd: 0.1, tokens: 100 }), row({ cost_usd: 0.3, tokens: 300 }), row({ cost_usd: 0.2, tokens: 200 }), row({ cost_usd: null })];
		expect(summarizeSimilar(rows).cost).toEqual({ samples: 3, median_usd: 0.2, mean_usd: 0.2, min_usd: 0.1, max_usd: 0.3, tokens_median: 200 });
		expect(summarizeSimilar([row({ cost_usd: 0.1 }), row({ cost_usd: 0.2 })]).cost?.median_usd).toBe(0.15);
		expect(summarizeSimilar([row({ cost_usd: 0.1 + 0.2 })]).cost).toMatchObject({ median_usd: 0.3, mean_usd: 0.3, min_usd: 0.3, max_usd: 0.3 });
		expect(summarizeSimilar([row({})]).cost).toBeNull();
		expect(summarizeSimilar([]).cost).toBeNull();
	});
});
