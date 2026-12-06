/**
 * The corpus read model's Postgres driver, proven against a real
 * Postgres: two repos' graphs registered through `registerGraph`
 * into one index, the corpus serving one as the other's structural
 * twin — an exact cross-project template match with the source
 * project named (SB-7's done-when, CONTEXT decision 8). These skip
 * unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-corpus.pg
 *
 * Point the variable at a disposable database. The shared-scratch
 * invariant (RUNLOG lesson 12) applies: this suite's graphs live
 * under its own ids and project names (`sb7-corpus-*`, `sb7-proj-*`),
 * and every assertion is scoped to them or to invariants — a reused
 * database may hold other suites' graphs, and `corpus_similar` scans
 * the whole corpus window by design.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import type { LoopCorpus } from "./loop-corpus.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();

const describeLive = PG_URL ? describe : describe.skip;

const TWIN_A = "sb7-corpus-twin-a";
const TWIN_B = "sb7-corpus-twin-b";
const NEAR = "sb7-corpus-near";
const STRANGER = "sb7-corpus-stranger";

/** "1,2,1" under two node-id namings: the twins. */
const TWIN_A_PLAN = {
	graph_id: TWIN_A,
	repo: "sb7-proj-a",
	status: "shipped",
	nodes: [{ node_id: "a" }, { node_id: "b" }, { node_id: "c" }, { node_id: "d" }],
	edges: [
		{ from_node: "b", to_node: "a", kind: "requires" as const },
		{ from_node: "c", to_node: "a", kind: "requires" as const },
		{ from_node: "d", to_node: "b", kind: "requires" as const },
		{ from_node: "d", to_node: "c", kind: "requires" as const },
	],
};
const TWIN_B_PLAN = {
	graph_id: TWIN_B,
	repo: "sb7-proj-b",
	status: "shipped",
	nodes: [{ node_id: "w" }, { node_id: "x" }, { node_id: "y" }, { node_id: "z" }],
	edges: [
		{ from_node: "x", to_node: "w", kind: "requires" as const },
		{ from_node: "y", to_node: "w", kind: "requires" as const },
		{ from_node: "z", to_node: "x", kind: "requires" as const },
		{ from_node: "z", to_node: "y", kind: "requires" as const },
	],
};
/** "1,2,3": distance 2 from the twins. */
const NEAR_PLAN = {
	graph_id: NEAR,
	repo: "sb7-proj-b",
	status: "shipped",
	nodes: [{ node_id: "a" }, { node_id: "b" }, { node_id: "c" }, { node_id: "d" }, { node_id: "e" }, { node_id: "f" }],
	edges: [
		{ from_node: "b", to_node: "a", kind: "requires" as const },
		{ from_node: "c", to_node: "a", kind: "requires" as const },
		{ from_node: "d", to_node: "b", kind: "requires" as const },
		{ from_node: "e", to_node: "b", kind: "requires" as const },
		{ from_node: "f", to_node: "b", kind: "requires" as const },
	],
};
/** "2,2": a different wave count — never a match. */
const STRANGER_PLAN = {
	graph_id: STRANGER,
	repo: "sb7-proj-c",
	status: "shipped",
	nodes: [{ node_id: "a" }, { node_id: "b" }, { node_id: "c" }, { node_id: "d" }],
	edges: [
		{ from_node: "c", to_node: "a", kind: "requires" as const },
		{ from_node: "d", to_node: "a", kind: "requires" as const },
	],
};

describeLive("the cross-project corpus against a live index", () => {
	let index: IndexStore;
	let corpus: LoopCorpus;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		for (const plan of [TWIN_A_PLAN, TWIN_B_PLAN, NEAR_PLAN, STRANGER_PLAN]) {
			await index.registerGraph(plan);
		}
		corpus = index.corpus();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("the project filter serves one project's graphs with the project on every row", async () => {
		const answer = await corpus.graphs({ project: "sb7-proj-a" });
		const ids = answer.graphs.map((graph) => graph.graph_id);
		expect(ids).toContain(TWIN_A);
		expect(answer.graphs.every((graph) => graph.project === "sb7-proj-a")).toBe(true);
		const twin = answer.graphs.find((graph) => graph.graph_id === TWIN_A);
		expect(twin?.wave_signature).toBe("1,2,1");
		expect(twin?.node_count).toBe(4);
		expect(twin?.edge_count).toBe(4);
	});

	test("corpus_similar serves the twin as an exact cross-project match, the near graph at distance 2, the stranger never", async () => {
		const result = await corpus.similar(TWIN_A);
		expect(result?.project).toBe("sb7-proj-a");
		const byId = new Map((result?.matches ?? []).map((match) => [match.graph_id, match]));
		const twin = byId.get(TWIN_B);
		expect(twin?.match).toBe("exact");
		expect(twin?.width_distance).toBe(0);
		expect(twin?.project).toBe("sb7-proj-b");
		expect(twin?.same_project).toBe(false);
		const near = byId.get(NEAR);
		expect(near?.match).toBe("near");
		expect(near?.width_distance).toBe(2);
		expect(byId.has(STRANGER)).toBe(false);
		expect(byId.has(TWIN_A)).toBe(false);
	});

	test("corpus_history serves the project's records in UT-2's shape with the gaps named", async () => {
		const answer = await corpus.history({ project: "sb7-proj-b" });
		const ids = answer.records.map((record) => record.graphId).sort();
		expect(ids).toEqual([NEAR, TWIN_B]);
		for (const record of answer.records) {
			expect(record.project).toBe("sb7-proj-b");
			expect(record.repo).toBe("sb7-proj-b");
			expect(record.outcome).toBe("shipped");
			expect(record.nodeKinds).toEqual({});
		}
		expect(answer.provenance.node_kinds_recorded).toBe(false);
	});
});
