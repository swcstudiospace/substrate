/**
 * SB-7 (SPE-45227) the cross-project graph corpus: the read model over
 * the one index namespace.
 *
 * Proved here, over held views (the driver's window semantics are the
 * live driver's): waves level by longest dependency chain with the
 * frontier adapter's edge convention (`blocks` flips, `loopback`
 * never levels, a depends cycle converges deterministically); the
 * signature and distance are UT-2's verbatim (a different wave count
 * is a different structure, never a far one); similarity serves exact
 * then near across projects with the source project named; the
 * project filter is exact and a repo-less graph is `unattributed`,
 * never merged into another project's counts; history records carry
 * UT-2's shape with the two provenance gaps named, durations only
 * where envelope transitions were recorded; and the rollup scan
 * computes per-graph inputs through the loop query path with its cap,
 * refused and skipped counters honest.
 *
 * The live-Postgres proof (two repos' graphs in a throwaway index,
 * the twin served as an exact cross-project match) lives in
 * `loop-corpus.pg.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	InMemoryCorpusDriver,
	LoopCorpus,
	UNATTRIBUTED_PROJECT,
	levelWaves,
	projectOf,
	rollupInputFor,
	scanRollupInputs,
	signatureWidths,
	waveSignature,
	widthDistance,
} from "./loop-corpus.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { LoopGraph, LoopGraphDeps } from "./loop-graph-query.ts";
import type { EdgeKind, GraphEdge, GraphNode, GraphView } from "./types.ts";

function node(graphId: string, nodeId: string): GraphNode {
	return {
		graph_id: graphId,
		node_id: nodeId,
		linear_issue_id: null,
		linear_identifier: null,
		notion_page: null,
		state: null,
		claimed_by: null,
		claimed_at: null,
		claim_session: null,
		lease_id: null,
		lease_expires_at: null,
		lease_heartbeat_at: null,
		lease_epoch: 0,
	};
}

function edge(graphId: string, from: string, to: string, kind: string): GraphEdge {
	return { graph_id: graphId, from_node: from, to_node: to, kind: kind as EdgeKind };
}

function view(
	graphId: string,
	repo: string | null,
	nodeIds: string[],
	edges: Array<[string, string, string]>,
	status: string | null = "shipped",
): GraphView {
	return {
		graph_id: graphId,
		notion_task_page: null,
		repo,
		branch: null,
		surface: null,
		status,
		pr_url: null,
		created: null,
		updated: null,
		nodes: nodeIds.map((id) => node(graphId, id)),
		steps: [],
		edges: edges.map(([from, to, kind]) => edge(graphId, from, to, kind)),
	};
}

/** "1,2,1": a, then b+c, then d. */
const TWIN_EDGES: Array<[string, string, string]> = [
	["b", "a", "requires"],
	["c", "a", "requires"],
	["d", "b", "requires"],
	["d", "c", "requires"],
];

function corpusViews(): GraphView[] {
	return [
		view("g-twin-a", "proj-a", ["a", "b", "c", "d"], TWIN_EDGES),
		view("g-twin-b", "proj-b", ["w", "x", "y", "z"], [
			["x", "w", "requires"],
			["y", "w", "requires"],
			["z", "x", "requires"],
			["z", "y", "requires"],
		]),
		// "1,2,3": distance 2 from the twins.
		view("g-near", "proj-b", ["a", "b", "c", "d", "e", "f"], [
			["b", "a", "requires"],
			["c", "a", "requires"],
			["d", "b", "requires"],
			["e", "b", "requires"],
			["f", "b", "requires"],
		]),
		// "1,2,4": distance 3 — too far to serve.
		view("g-far", "proj-a", ["a", "b", "c", "d", "e", "f", "g"], [
			["b", "a", "requires"],
			["c", "a", "requires"],
			["d", "b", "requires"],
			["e", "b", "requires"],
			["f", "b", "requires"],
			["g", "b", "requires"],
		]),
		// "2,2": a different wave count is a different structure.
		view("g-stranger", "proj-c", ["a", "b", "c", "d"], [
			["c", "a", "requires"],
			["d", "a", "requires"],
		]),
		view("g-orphan", null, ["solo"], []),
	];
}

function transition(graphId: string, nodeId: string, wallTs: string, seq: number): LoopTransitionEvent {
	return {
		graph_id: graphId,
		node_id: nodeId,
		phase: "execute",
		from_state: "ready",
		to_state: "running",
		correlation_id: "corr-sb7-test",
		actor: "sb7-test",
		evidence_refs: [],
		idempotency_key: "idem-sb7-0001",
		wall_ts: wallTs,
		seq,
		schema_version: "1",
	};
}

describe("levelWaves", () => {
	test("a chain levels one node per wave", () => {
		const waves = levelWaves(
			view("g", "p", ["a", "b", "c"], [
				["b", "a", "requires"],
				["c", "b", "requires"],
			]),
		);
		expect(waves).toEqual([["a"], ["b"], ["c"]]);
	});

	test("a diamond levels the join after both parents", () => {
		const waves = levelWaves(view("g", "p", ["a", "b", "c", "d"], TWIN_EDGES));
		expect(waves).toEqual([["a"], ["b", "c"], ["d"]]);
	});

	test("a blocks edge flips: the blocked node waits on the blocker", () => {
		const blocked = levelWaves(view("g", "p", ["x", "y"], [["x", "y", "blocks"]]));
		expect(blocked).toEqual([["x"], ["y"]]);
		const required = levelWaves(view("g", "p", ["x", "y"], [["x", "y", "requires"]]));
		expect(required).toEqual([["y"], ["x"]]);
	});

	test("gated_by reads as depends, like every other non-loopback kind", () => {
		const waves = levelWaves(view("g", "p", ["a", "b"], [["b", "a", "gated_by"]]));
		expect(waves).toEqual([["a"], ["b"]]);
	});

	test("loopback edges never level", () => {
		const waves = levelWaves(
			view("g", "p", ["a", "b"], [
				["b", "a", "requires"],
				["a", "b", "loopback"],
			]),
		);
		expect(waves).toEqual([["a"], ["b"]]);
	});

	test("a depends cycle converges deterministically instead of looping", () => {
		const cyclic = view("g", "p", ["a", "b"], [
			["a", "b", "requires"],
			["b", "a", "requires"],
		]);
		const first = levelWaves(cyclic);
		const second = levelWaves(cyclic);
		expect(first).toEqual(second);
		expect(first.flat().sort()).toEqual(["a", "b"]);
	});

	test("edges naming unknown nodes and self-edges are ignored", () => {
		const waves = levelWaves(
			view("g", "p", ["a"], [
				["a", "ghost", "requires"],
				["a", "a", "requires"],
			]),
		);
		expect(waves).toEqual([["a"]]);
	});
});

describe("signature + distance (UT-2's rule, verbatim)", () => {
	test("the signature is the wave widths comma-joined", () => {
		expect(waveSignature([["a"], ["b", "c"], ["d"]])).toBe("1,2,1");
		expect(signatureWidths("1,2,1")).toEqual([1, 2, 1]);
		expect(signatureWidths("")).toEqual([]);
	});

	test("distance sums the per-wave width differences", () => {
		expect(widthDistance([1, 2, 1], [1, 2, 3])).toBe(2);
		expect(widthDistance([1, 2, 1], [1, 2, 1])).toBe(0);
	});

	test("a different wave count is a different structure, not a far one", () => {
		expect(widthDistance([1, 2, 1], [2, 2])).toBeNull();
	});
});

describe("LoopCorpus.graphs", () => {
	test("every row names its project; counts by project ride along", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const answer = await corpus.graphs();
		expect(answer.total).toBe(6);
		expect(answer.cap_reached).toBe(false);
		expect(answer.projects).toEqual({ "proj-a": 2, "proj-b": 2, "proj-c": 1, [UNATTRIBUTED_PROJECT]: 1 });
		const twin = answer.graphs.find((graph) => graph.graph_id === "g-twin-a");
		expect(twin?.project).toBe("proj-a");
		expect(twin?.wave_signature).toBe("1,2,1");
		expect(twin?.waves).toEqual([["a"], ["b", "c"], ["d"]]);
	});

	test("the project filter is exact, and unattributed is its own project", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const only = await corpus.graphs({ project: "proj-a" });
		expect(only.graphs.map((graph) => graph.graph_id)).toEqual(["g-far", "g-twin-a"]);
		expect(only.graphs.every((graph) => graph.project === "proj-a")).toBe(true);
		const orphan = await corpus.graphs({ project: UNATTRIBUTED_PROJECT });
		expect(orphan.graphs.map((graph) => graph.graph_id)).toEqual(["g-orphan"]);
		expect(projectOf(view("g", null, [], []))).toBe(UNATTRIBUTED_PROJECT);
	});

	test("the scan cap is reported, never silent", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()), { scanCap: 2 });
		const answer = await corpus.graphs();
		expect(answer.graphs).toHaveLength(2);
		expect(answer.total).toBe(6);
		expect(answer.cap_reached).toBe(true);
	});
});

describe("LoopCorpus.similar", () => {
	test("serves the cross-project twin as an exact match, the near graph at distance 2, and nothing else", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const result = await corpus.similar("g-twin-a");
		expect(result?.project).toBe("proj-a");
		expect(result?.wave_signature).toBe("1,2,1");
		expect(result?.matches.map((match) => match.graph_id)).toEqual(["g-twin-b", "g-near"]);
		const twin = result?.matches[0];
		expect(twin?.match).toBe("exact");
		expect(twin?.width_distance).toBe(0);
		expect(twin?.project).toBe("proj-b");
		expect(twin?.same_project).toBe(false);
		expect(twin?.outcome).toBe("shipped");
		const near = result?.matches[1];
		expect(near?.match).toBe("near");
		expect(near?.width_distance).toBe(2);
	});

	test("an unknown graph is a null answer, not an error", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		expect(await corpus.similar("g-nope")).toBeNull();
	});
});

describe("LoopCorpus.history", () => {
	test("records carry UT-2's shape, the provenance gaps named, durations only from recorded transitions", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const answer = await corpus.history({}, async (graphId) => {
			if (graphId !== "g-twin-a") return [];
			return [
				transition("g-twin-a", "b", "2026-12-01T00:00:00.000Z", 1),
				transition("g-twin-a", "b", "2026-12-01T02:30:00.000Z", 2),
				transition("g-twin-a", "c", "2026-12-01T01:00:00.000Z", 3),
			];
		});
		expect(answer.provenance.node_kinds_recorded).toBe(false);
		expect(answer.provenance.records_with_durations).toBe(1);
		const record = answer.records.find((entry) => entry.graphId === "g-twin-a");
		expect(record?.repo).toBe("proj-a");
		expect(record?.project).toBe("proj-a");
		expect(record?.outcome).toBe("shipped");
		expect(record?.waves.map((wave) => wave.length)).toEqual([1, 2, 1]);
		expect(record?.nodeKinds).toEqual({});
		// b has two recorded transitions 2.5 h apart; c has one, so no duration.
		expect(record?.durationsHours).toEqual({ b: 2.5 });
		const orphan = answer.records.find((entry) => entry.graphId === "g-orphan");
		expect(orphan?.repo).toBe("");
		expect(orphan?.project).toBe(UNATTRIBUTED_PROJECT);
		expect(orphan?.durationsHours).toEqual({});
	});

	test("without a transitions source, durations serve empty and the provenance still names the source", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const answer = await corpus.history({ project: "proj-b" });
		expect(answer.records.map((entry) => entry.graphId)).toEqual(["g-near", "g-twin-b"]);
		expect(answer.provenance.records_with_durations).toBe(0);
		expect(answer.provenance.durations_source).toContain("envelope transitions");
	});
});

describe("rollup scan (SB-7.3 wiring core)", () => {
	function foldProjector(events: LoopTransitionEvent[], prior: LoopGraph | null): { graph: LoopGraph; projectedThroughSeq: number } {
		const graph: LoopGraph = {
			graph_id: prior?.graph_id ?? "g",
			nodes: (prior?.nodes ?? []).map((entry) => ({ ...entry })),
			edges: (prior?.edges ?? []).map((entry) => ({ ...entry })),
		};
		const best = new Map<string, LoopTransitionEvent>();
		for (const event of events) {
			const current = best.get(event.node_id);
			if (current === undefined || event.seq >= current.seq) best.set(event.node_id, event);
		}
		const byId = new Map(graph.nodes.map((entry) => [entry.node_id, entry]));
		for (const event of best.values()) {
			const target = byId.get(event.node_id);
			if (target) target.state = event.to_state;
		}
		return { graph, projectedThroughSeq: events.reduce((max, event) => Math.max(max, event.seq), 0) };
	}

	const deps: LoopGraphDeps = { projectLoopTransitions: foldProjector, frontier: () => [], graphHealth: () => ({}) };
	const NOW_MS = Date.parse("2026-12-07T00:00:00.000Z");

	function loopGraph(graphId: string): LoopGraph {
		return {
			graph_id: graphId,
			nodes: [
				{ node_id: "done-1", state: "completed" },
				{ node_id: "live-1", state: "started" },
			],
			edges: [],
		};
	}

	test("rollupInputFor computes frontier + state counts through the loop query path, project from the view", () => {
		const input = rollupInputFor(deps, loopGraph("g-twin-a"), [], NOW_MS, "proj-a");
		expect(input.graph_id).toBe("g-twin-a");
		expect(input.project).toBe("proj-a");
		expect(input.node_count).toBe(2);
		expect(input.terminal).toBe(1);
		expect(input.ready).toBe(1);
		expect(input.states).toEqual({ completed: 1, started: 1 });
	});

	test("the scan counts refused and skipped graphs instead of dropping them", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews().slice(0, 3)));
		const scan = await scanRollupInputs(
			corpus,
			deps,
			async (graphId) => (graphId === "g-near" ? null : loopGraph(graphId)),
			async (graphId) => (graphId === "g-twin-b" ? null : []),
			NOW_MS,
		);
		expect(scan.scanned).toBe(3);
		expect(scan.skipped).toBe(1);
		expect(scan.refused).toBe(1);
		expect(scan.inputs.map((input) => input.graph_id)).toEqual(["g-twin-a"]);
		expect(scan.inputs[0]?.project).toBe("proj-a");
	});

	test("the scan cap is reported when the window is cut", async () => {
		const corpus = new LoopCorpus(new InMemoryCorpusDriver(corpusViews()));
		const scan = await scanRollupInputs(
			corpus,
			deps,
			async (graphId) => loopGraph(graphId),
			async () => [],
			NOW_MS,
			2,
		);
		expect(scan.scanned).toBe(2);
		expect(scan.cap_reached).toBe(true);
		expect(scan.inputs).toHaveLength(2);
	});
});

describe("the SB-7 tool registrations (RUNLOG lesson 16: all three places)", () => {
	test("corpus_graphs, corpus_similar, corpus_history and corpus_rollups are registered in mcp.ts, admission.ts and the audit policy", () => {
		const mcp = readFileSync(new URL("./mcp.ts", import.meta.url), "utf8");
		const admission = readFileSync(new URL("./admission.ts", import.meta.url), "utf8");
		const policy = readFileSync(new URL("../../audit/src/policy.ts", import.meta.url), "utf8");
		for (const tool of ["corpus_graphs", "corpus_similar", "corpus_history", "corpus_rollups"]) {
			expect(mcp).toContain(`"${tool}"`);
			expect(admission).toContain(`${tool}: "read"`);
			expect(policy).toContain(`"${tool}"`);
		}
	});
});
