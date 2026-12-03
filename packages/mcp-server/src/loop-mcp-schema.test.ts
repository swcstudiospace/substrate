/**
 * `loop-mcp-schema`: MCP tool schema parity and the pure input validator.
 *
 * Proved here: the `GRAPH_SEARCH_SCHEMA` fields are the handler's input
 * fields (`kind` / `root` / `direction` / `from` / `to`) with the handler's
 * `kind` and direction values, and its `ok` / `kind` / `result` / `error`
 * output exactly wraps the real `graphSearchHandler` replies (success,
 * no-path `null`, and the `{ ok: false, error }` refusal shape);
 * `GRAPH_FRONTIER_SCHEMA` takes one `graphId` and answers `frontier` (one
 * `node_id` / `state` / `phase` per entry) plus the health `counts`
 * (`total` / `readyCount` / `blockedCount` / `terminalCount` /
 * `loopBackTotal`); `validateToolInput` accepts every well-formed input,
 * rejects each missing required field by name, and leaves its input
 * untouched.
 */
import { describe, expect, test } from "bun:test";
import {
	GRAPH_FRONTIER_SCHEMA,
	GRAPH_SEARCH_SCHEMA,
	validateToolInput,
} from "./loop-mcp-schema.ts";
import { graphSearchHandler, type GraphSearchHandlerDeps } from "./loop-graph-search-handler.ts";
import type { DriftSection, FrontierNode } from "./loop-graph-query.ts";
import type { GraphHealth } from "../../graph/src/frontier.ts";

const searchDeps: GraphSearchHandlerDeps = {
	nodes: [{ id: "a" }, { id: "b" }],
	edges: [{ from: "a", to: "b" }],
	env: { SUBSTRATE_LOOP_GRAPHSEARCH: "on" },
};

describe("GRAPH_SEARCH_SCHEMA input parity", () => {
	test("the input fields are the handler's input fields", () => {
		expect(Object.keys(GRAPH_SEARCH_SCHEMA.input.properties).sort()).toEqual(
			["direction", "from", "kind", "root", "to"],
		);
	});

	test("the kind values are the handler's kinds", () => {
		expect(GRAPH_SEARCH_SCHEMA.input.properties["kind"]?.enum).toEqual([
			"blastRadius",
			"shortestPath",
		]);
	});

	test("the direction values are the handler's directions", () => {
		expect(GRAPH_SEARCH_SCHEMA.input.properties["direction"]?.enum).toEqual([
			"upstream",
			"downstream",
			"both",
		]);
	});
});

describe("GRAPH_SEARCH_SCHEMA output parity", () => {
	test("the output carries ok, kind, result and the error shape", () => {
		expect(Object.keys(GRAPH_SEARCH_SCHEMA.output.properties).sort()).toEqual([
			"error",
			"kind",
			"ok",
			"result",
		]);
		expect(GRAPH_SEARCH_SCHEMA.output.properties["ok"]?.type).toBe("boolean");
		expect(GRAPH_SEARCH_SCHEMA.output.properties["error"]?.type).toBe("string");
	});

	test("a real handler success answers in the schema's output shape", () => {
		const total = graphSearchHandler({ kind: "blastRadius", root: "a" }, searchDeps);
		expect(total.ok).toBe(true);
		for (const key of Object.keys(total)) {
			expect(GRAPH_SEARCH_SCHEMA.output.properties[key]).toBeDefined();
		}
		const path = graphSearchHandler({ kind: "shortestPath", from: "b", to: "a" }, searchDeps);
		expect(path).toEqual({ ok: true, kind: "shortestPath", result: null });
	});

	test("a real handler refusal answers the error shape", () => {
		const refused = graphSearchHandler({ kind: "bogus" }, searchDeps);
		expect(refused.ok).toBe(false);
		if (!refused.ok) {
			expect(typeof refused.error).toBe("string");
			expect(refused.error.length).toBeGreaterThan(0);
		}
		for (const key of Object.keys(refused)) {
			expect(GRAPH_SEARCH_SCHEMA.output.properties[key]).toBeDefined();
		}
	});
});

describe("GRAPH_FRONTIER_SCHEMA parity", () => {
	test("the input is one graphId", () => {
		expect(Object.keys(GRAPH_FRONTIER_SCHEMA.input.properties)).toEqual(["graphId"]);
		expect(GRAPH_FRONTIER_SCHEMA.input.required).toEqual(["graphId"]);
	});

	test("the output carries frontier and counts", () => {
		expect(Object.keys(GRAPH_FRONTIER_SCHEMA.output.properties)).toContain("frontier");
		expect(Object.keys(GRAPH_FRONTIER_SCHEMA.output.properties)).toContain("counts");
	});

	test("frontier entries are the handler's FrontierNode shape", () => {
		const entry: FrontierNode = { node_id: "b", state: "ready", phase: null };
		const itemProperties = GRAPH_FRONTIER_SCHEMA.output.properties["frontier"]?.items?.properties ?? {};
		expect(Object.keys(entry).sort()).toEqual(Object.keys(itemProperties).sort());
	});

	test("counts are the GraphHealth shape and drift is the handler's DriftSection", () => {
		const health: GraphHealth = {
			total: 4,
			readyCount: 1,
			blockedCount: 2,
			terminalCount: 1,
			loopBackTotal: 0,
		};
		const countProperties = GRAPH_FRONTIER_SCHEMA.output.properties["counts"]?.properties ?? {};
		expect(Object.keys(health).sort()).toEqual(Object.keys(countProperties).sort());
		const drift: DriftSection = { stale: false, projectedThroughSeq: 6, fsmSeq: 6, lagMs: 500 };
		const driftProperties = GRAPH_FRONTIER_SCHEMA.output.properties["drift"]?.properties ?? {};
		expect(Object.keys(drift).sort()).toEqual(Object.keys(driftProperties).sort());
	});
});

describe("validateToolInput accepts good input", () => {
	test("a minimal blastRadius passes", () => {
		expect(validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "blastRadius", root: "a" })).toEqual({
			ok: true,
		});
	});

	test("a blastRadius with direction passes", () => {
		expect(
			validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "blastRadius", root: "a", direction: "upstream" }),
		).toEqual({ ok: true });
	});

	test("a shortestPath passes", () => {
		expect(validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "shortestPath", from: "a", to: "b" })).toEqual({
			ok: true,
		});
	});

	test("a frontier graphId passes", () => {
		expect(validateToolInput(GRAPH_FRONTIER_SCHEMA, { graphId: "graph-1" })).toEqual({ ok: true });
	});

	test("the input is left untouched", () => {
		const good = { kind: "blastRadius", root: "a" };
		const snapshot = JSON.stringify(good);
		validateToolInput(GRAPH_SEARCH_SCHEMA, good);
		expect(JSON.stringify(good)).toBe(snapshot);
	});
});

describe("validateToolInput rejects each missing required field", () => {
	test("a search without kind is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, {});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("kind");
		}
	});

	test("a blastRadius without root is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "blastRadius" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("root");
		}
	});

	test("a shortestPath without from is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "shortestPath", to: "b" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("from");
		}
	});

	test("a shortestPath without to is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "shortestPath", from: "a" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("to");
		}
	});

	test("a frontier without graphId is rejected", () => {
		const result = validateToolInput(GRAPH_FRONTIER_SCHEMA, {});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("graphId");
		}
	});
});

describe("validateToolInput refuses values the handler refuses", () => {
	test("an unknown kind is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "bogus", root: "a" });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("unknown");
		}
	});

	test("an unknown direction is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, {
			kind: "blastRadius",
			root: "a",
			direction: "sideways",
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("unknown");
		}
	});

	test("empty and mistyped fields are rejected", () => {
		const empty = validateToolInput(GRAPH_SEARCH_SCHEMA, { kind: "blastRadius", root: "" });
		expect(empty.ok).toBe(false);
		if (!empty.ok) {
			expect(empty.error).toContain("root");
		}
		const mistyped = validateToolInput(GRAPH_FRONTIER_SCHEMA, { graphId: 42 });
		expect(mistyped.ok).toBe(false);
		if (!mistyped.ok) {
			expect(mistyped.error).toContain("graphId");
		}
	});

	test("a non-object input is rejected", () => {
		const result = validateToolInput(GRAPH_SEARCH_SCHEMA, null);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("object");
		}
	});
});
