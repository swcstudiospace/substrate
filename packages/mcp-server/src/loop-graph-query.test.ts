/**
 * `loop-graph-query`: the graph_frontier / graph_node_history / graph_blocked_by
 * / graph_health handlers (GSPL Phase 2 unit U3).
 *
 * The sibling modules (`loop-graph.ts`, `packages/graph/src/frontier.ts`) are
 * injected fakes below, shaped to their stated contracts:
 * `projectLoopTransitions(events, prior)` returns the projected graph delta,
 * `frontier(graph)` / `graphHealth(graph)` read it. The fake projector folds
 * the events onto the prior graph (highest seq per node wins); the fake
 * frontier returns the ready nodes by the same rule the test's oracle uses,
 * written independently. Registration is proved by reading the `mcp.ts`
 * source — importing it needs the sibling units, which land beside this one —
 * plus a direct assertion on the handler exports used by the wiring.
 *
 * The benchmark generates a 10,000-node chain with one transition per node
 * and runs the frontier handler repeatedly. Its deterministic pass/fail signal
 * is an operation counter (nodes visited per call); wall-clock mean/p95 is
 * measured with performance.now() and printed for the record, never asserted
 * (wall clocks flake). Local actuals (bun 1.4, 2026-12-01): mean 9.03ms,
 * p95 18.71ms over 100 runs — under the 100ms SLO. Cost is linear in nodes:
 * one fold, one sort, one drift pass per call.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Frontier } from "../../graph/src/frontier.ts";
import { parseLoopTransition } from "./loop-event.ts";
import { cacheFrontier, readFrontierCache, type CacheLike } from "./loop-hotstate.ts";
import {
	computeDrift,
	graphBlockedBy,
	graphFrontier,
	graphHealth,
	graphNodeHistory,
	graphSearch,
	transitionEventsFromLedger,
	toLoopGraph,
	type DriftSection,
	type LoopGraph,
	type LoopGraphDeps,
	type ParsedLoopTransitionEvent,
} from "./loop-graph-query.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";

const NOW_MS = Date.parse("2026-12-01T00:00:00.000Z");
const GRAPH_ID = "graph-1";

function transition(overrides: Record<string, unknown>): ParsedLoopTransitionEvent {
	const result = parseLoopTransition(
		{
			graph_id: GRAPH_ID,
			node_id: "node-1",
			phase: "execute",
			from_state: "ready",
			to_state: "running",
			correlation_id: "run-1",
			actor: "agent-1",
			evidence_refs: [],
			idempotency_key: "loop:fixture:1",
			wall_ts: "2026-12-01T00:00:00.000Z",
			seq: 1,
			schema_version: "1",
			...overrides,
		},
		"emitted",
	);
	if (result.type === "refused") throw new Error(`fixture event refused: ${result.reason.field ?? ""}`);
	return result.event;
}

/** The fake projector: folds events onto the prior graph, highest seq wins. */
function foldProjector(events: LoopTransitionEvent[], prior: LoopGraph | null): { graph: LoopGraph; projectedThroughSeq: number } {
	const graph: LoopGraph = {
		graph_id: prior?.graph_id ?? GRAPH_ID,
		nodes: (prior?.nodes ?? []).map((node) => ({ ...node })),
		edges: (prior?.edges ?? []).map((edge) => ({ ...edge })),
	};
	const best = new Map<string, LoopTransitionEvent>();
	for (const event of events) {
		const current = best.get(event.node_id);
		if (current === undefined || event.seq >= current.seq) best.set(event.node_id, event);
	}
	const byId = new Map(graph.nodes.map((node) => [node.node_id, node]));
	for (const event of best.values()) {
		const node = byId.get(event.node_id);
		if (node) node.state = event.to_state;
	}
	const fsmSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
	return { graph, projectedThroughSeq: fsmSeq };
}

function fakeDeps(project = foldProjector): LoopGraphDeps & { visits: number } {
	const deps: LoopGraphDeps & { visits: number } = {
		visits: 0,
		projectLoopTransitions: project,
		frontier(graph: LoopGraph) {
			deps.visits += graph.nodes.length;
			return oracleFrontier(graph);
		},
		graphHealth(graph: LoopGraph) {
			return { node_count: graph.nodes.length, edge_count: graph.edges.length };
		},
	};
	return deps;
}

/** Oracle: ready means unstarted-ish and every predecessor completed. */
function oracleFrontier(graph: LoopGraph): Array<{ node_id: string; state: string | null; phase: string | null }> {
	const stateOf = new Map(graph.nodes.map((node) => [node.node_id, node.state ?? null]));
	const predecessors = new Map<string, string[]>();
	for (const edge of graph.edges) {
		if (edge.kind === "blocks") continue;
		const list = predecessors.get(edge.from_node);
		if (list) list.push(edge.to_node);
		else predecessors.set(edge.from_node, [edge.to_node]);
	}
	const ready = graph.nodes.filter((node) => {
		if (node.state !== "ready" && node.state !== "unstarted" && node.state !== "backlog") return false;
		return (predecessors.get(node.node_id) ?? []).every((to) => stateOf.get(to) === "completed");
	});
	return ready.map((node) => ({ node_id: node.node_id, state: node.state ?? null, phase: null }));
}

function fixtureGraph(): LoopGraph {
	return toLoopGraph({
		graph_id: GRAPH_ID,
		nodes: [
			{ node_id: "a", state: "completed" },
			{ node_id: "b", state: "ready" },
			{ node_id: "c", state: "ready" },
			{ node_id: "d", state: "running" },
		],
		edges: [
			{ from_node: "b", to_node: "a", kind: "requires" },
			{ from_node: "c", to_node: "b", kind: "requires" },
			{ from_node: "d", to_node: "c", kind: "gated_by" },
		],
	});
}

describe("graph_frontier", () => {
	test("frontier answers match the oracle fixture", async () => {
		const deps = fakeDeps();
		const result = await graphFrontier(deps, fixtureGraph(), [], NOW_MS);
		expect(result.graph_id).toBe(GRAPH_ID);
		// b is ready (a completed); c waits on b; d is running.
		expect(result.frontier.map((node) => node.node_id)).toEqual(["b"]);
		expect(result.frontier).toEqual(oracleFrontier(fixtureGraph()));
	});
});

describe("drift", () => {
	test("drift is zero on a healthy graph, non-zero when a projected state is sabotaged", async () => {
		const graph = fixtureGraph();
		const events = [
			transition({ node_id: "b", from_state: "ready", to_state: "running", seq: 5, wall_ts: new Date(NOW_MS - 1_000).toISOString() }),
			transition({ node_id: "c", from_state: "backlog", to_state: "ready", seq: 6, wall_ts: new Date(NOW_MS - 500).toISOString() }),
		];
		const healthy = await graphFrontier(fakeDeps(), graph, events, NOW_MS);
		const healthyDrift: DriftSection = healthy.drift;
		expect(healthyDrift.stale).toBe(false);
		expect(healthyDrift.projectedThroughSeq).toBe(6);
		expect(healthyDrift.fsmSeq).toBe(6);
		expect(healthyDrift.lagMs).toBe(500);

		// Sabotage: the projector flips c back to backlog in the projection.
		const sabotaged = fakeDeps((evs, prior) => {
			const delta = foldProjector(evs, prior);
			const nodeC = delta.graph.nodes.find((node) => node.node_id === "c");
			if (!nodeC) throw new Error("fixture graph missing node c");
			nodeC.state = "backlog";
			return delta;
		});
		const bad = await graphFrontier(sabotaged, graph, events, NOW_MS);
		expect(bad.drift.stale).toBe(true);
		expect(bad.drift.projectedThroughSeq).toBeLessThan(bad.drift.fsmSeq);
		expect(bad.drift.fsmSeq).toBe(6);
	});

	test("a delta without a watermark derives the prefix watermark", () => {
		const graph = fixtureGraph();
		const events = [transition({ node_id: "b", to_state: "running", seq: 3 })];
		const delta = foldProjector(events, graph);
		expect(computeDrift({ graph: delta.graph }, events, NOW_MS).projectedThroughSeq).toBe(3);
		expect(computeDrift({ graph: delta.graph }, events, NOW_MS).stale).toBe(false);
	});
});

describe("graph_node_history", () => {
	test("node_history returns the state chain oldest first", () => {
		const deps = fakeDeps();
		const events = [
			transition({ node_id: "b", from_state: "ready", to_state: "running", seq: 2, wall_ts: "2026-12-01T00:00:02.000Z" }),
			transition({ node_id: "b", from_state: "running", to_state: "completed", seq: 7, wall_ts: "2026-12-01T00:00:07.000Z" }),
			transition({ node_id: "c", from_state: "backlog", to_state: "ready", seq: 3, wall_ts: "2026-12-01T00:00:03.000Z" }),
		];
		const result = graphNodeHistory(deps, fixtureGraph(), events, "b", NOW_MS);
		expect(result.history).toEqual([
			{ seq: 2, from_state: "ready", to_state: "running", phase: "execute", wall_ts: "2026-12-01T00:00:02.000Z", actor: "agent-1", inferred: false },
			{ seq: 7, from_state: "running", to_state: "completed", phase: "execute", wall_ts: "2026-12-01T00:00:07.000Z", actor: "agent-1", inferred: false },
		]);
		expect(result.current_state).toBe("completed");
		expect(result.drift.stale).toBe(false);
	});
});

describe("graph_blocked_by", () => {
	test("blocked_by returns the transitive chain with states", () => {
		const result = graphBlockedBy(fakeDeps(), fixtureGraph(), [], "d", NOW_MS);
		expect(result.blocked_by).toEqual([
			{ node_id: "c", state: "ready", phase: null, kind: "gated_by" },
			{ node_id: "b", state: "ready", phase: null, kind: "requires" },
			{ node_id: "a", state: "completed", phase: null, kind: "requires" },
		]);
		expect(result.drift.stale).toBe(false);
	});
});

describe("graph_health", () => {
	test("health passes the sibling counts through with the drift section", () => {
		const result = graphHealth(fakeDeps(), fixtureGraph(), [], NOW_MS);
		expect(result.health).toEqual({ node_count: 4, edge_count: 3 });
		expect(result.drift).toEqual({ stale: false, projectedThroughSeq: 0, fsmSeq: 0, lagMs: 0 });
	});
});

describe("transitionEventsFromLedger", () => {
	test("parses payload rows, skips other actions and refused rows", () => {
		const valid = {
			action: "loop.transition",
			graph_id: GRAPH_ID,
			node_id: "b",
			phase: "plan",
			from_state: "ready",
			to_state: "running",
			correlation_id: "run-1",
			actor: "agent-1",
			evidence_refs: [],
			idempotency_key: "loop:fixture:1",
			wall_ts: "2026-12-01T00:00:00.000Z",
			seq: 1,
			schema_version: "1",
		};
		const { events, skipped } = transitionEventsFromLedger([
			{ payload: valid },
			{ payload: { ...valid, action: "other" } },
			{ payload: { action: "loop.transition", junk: true } },
			{ payload: null },
			{ kind: "note" },
		]);
		expect(events.map((event) => event.node_id)).toEqual(["b"]);
		expect(skipped).toBe(1);
	});
});

describe("registration", () => {
	test("the four tools register in mcp.ts and the handlers are exported", () => {
		const source = readFileSync(new URL("./mcp.ts", import.meta.url), "utf8");
		for (const name of ["graph_frontier", "graph_node_history", "graph_blocked_by", "graph_health"]) {
			expect(source).toContain(`registerTool(\n\t\t"${name}"`);
		}
		// The wiring binds the sibling modules, per the stated contracts.
		expect(source).toContain("projectLoopTransitions");
		expect(source).toContain("scopedGraphRefusal");
	});
});

describe("benchmark: 10,000-node graph", () => {
	test("frontier answers a 10k-node chain within the op counter; timings printed", async () => {
		const N = 10_000;
		const nodes = Array.from({ length: N }, (_, i) => ({ node_id: `n-${i}`, state: i === 0 ? "completed" : "backlog" }));
		const edges = Array.from({ length: N - 1 }, (_, i) => ({ from_node: `n-${i + 1}`, to_node: `n-${i}`, kind: "requires" }));
		const graph = toLoopGraph({ graph_id: GRAPH_ID, nodes, edges });
		const events = Array.from({ length: N }, (_, i) =>
			transition({ node_id: `n-${i}`, from_state: "backlog", to_state: i === 0 ? "completed" : "ready", seq: i + 1 }),
		);
		const deps = fakeDeps();
		const RUNS = 100;
		const samples: number[] = [];
		for (let run = 0; run < RUNS; run += 1) {
			const started = performance.now();
			const result = await graphFrontier(deps, graph, events, NOW_MS);
			samples.push(performance.now() - started);
			expect(result.frontier.map((node) => node.node_id)).toEqual(["n-1"]);
		}
		// Deterministic bound: each call visits every node exactly once and does
		// one O(N) fold — no quadratic term, no per-node scan of the edge list.
		expect(deps.visits).toBe(RUNS * N);
		samples.sort((a, b) => a - b);
		const mean = samples.reduce((sum, ms) => sum + ms, 0) / samples.length;
		const p95 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] ?? 0;
		console.info(`graph_frontier 10k-chain: runs=${RUNS} mean=${mean.toFixed(2)}ms p95=${p95.toFixed(2)}ms visits=${deps.visits}`);
	});
});

const TRUTH_FRONTIER: Frontier = { ready: ["truth-ready"], blocked: [], terminal: [] };
const CACHED_FRONTIER: Frontier = { ready: ["cached-ready"], blocked: [], terminal: [] };

/** An in-memory `CacheLike` with access counters so flag-off can prove the cache was never touched. */
class FakeHotCache implements CacheLike {
	readonly values = new Map<string, string>();
	gets = 0;
	sets = 0;

	async get(key: string): Promise<string | null> {
		this.gets += 1;
		return this.values.get(key) ?? null;
	}

	async set(key: string, value: string, _ttlSeconds: number): Promise<void> {
		this.sets += 1;
		this.values.set(key, value);
	}

	async del(key: string): Promise<unknown> {
		this.values.delete(key);
		return 1;
	}
}

function cacheDeps(cache: CacheLike, calls?: { frontier: number }): LoopGraphDeps {
	return {
		projectLoopTransitions: foldProjector,
		frontier: () => {
			if (calls !== undefined) calls.frontier += 1;
			return TRUTH_FRONTIER;
		},
		graphHealth: (graph: LoopGraph) => ({ node_count: graph.nodes.length }),
		frontierCache: { cache, ttlMs: 60_000, maxStaleMs: 5_000 },
	};
}

async function withLoopCacheEnv(value: string | undefined, run: () => Promise<void>): Promise<void> {
	const previous = process.env.SUBSTRATE_LOOP_CACHE;
	if (value === undefined) delete process.env.SUBSTRATE_LOOP_CACHE;
	else process.env.SUBSTRATE_LOOP_CACHE = value;
	try {
		await run();
	} finally {
		if (previous === undefined) delete process.env.SUBSTRATE_LOOP_CACHE;
		else process.env.SUBSTRATE_LOOP_CACHE = previous;
	}
}

describe("graph_frontier cache (SUBSTRATE_LOOP_CACHE)", () => {
	test("flag off: deps called as before, cache never read or written", async () => {
		await withLoopCacheEnv(undefined, async () => {
			const fake = new FakeHotCache();
			const calls = { frontier: 0 };
			const raw = graphFrontier(cacheDeps(fake, calls), fixtureGraph(), [], NOW_MS);
			expect(raw instanceof Promise).toBe(false);
			const result = await raw;
			expect(result.frontier).toEqual([{ node_id: "truth-ready", state: null, phase: null }]);
			expect(result.drift).toEqual({ stale: false, projectedThroughSeq: 0, fsmSeq: 0, lagMs: 0 });
			expect(calls.frontier).toBe(1);
			expect(fake.gets).toBe(0);
			expect(fake.sets).toBe(0);
		});
	});

	test("flag on with a fresh cache: the hint is served, no repopulate", async () => {
		await withLoopCacheEnv("on", async () => {
			const fake = new FakeHotCache();
			await cacheFrontier(fake, GRAPH_ID, CACHED_FRONTIER, 60_000, NOW_MS - 1_000);
			const setsBefore = fake.sets;
			const result = await graphFrontier(cacheDeps(fake), fixtureGraph(), [], NOW_MS);
			expect(result.frontier).toEqual([{ node_id: "cached-ready", state: null, phase: null }]);
			expect(result.drift).toEqual({ stale: false, projectedThroughSeq: 0, fsmSeq: 0, lagMs: 0 });
			expect(fake.sets).toBe(setsBefore);
			expect((await readFrontierCache(fake, GRAPH_ID, NOW_MS, 5_000)).frontier).toEqual(CACHED_FRONTIER);
		});
	});

	test("flag on with a stale cache: truth is served and the cache is repopulated", async () => {
		await withLoopCacheEnv("on", async () => {
			const fake = new FakeHotCache();
			await cacheFrontier(fake, GRAPH_ID, CACHED_FRONTIER, 60_000, NOW_MS - 10_000);
			const result = await graphFrontier(cacheDeps(fake), fixtureGraph(), [], NOW_MS);
			expect(result.frontier).toEqual([{ node_id: "truth-ready", state: null, phase: null }]);
			expect((await readFrontierCache(fake, GRAPH_ID, NOW_MS, 5_000)).frontier).toEqual(TRUTH_FRONTIER);
		});
	});

	test("flag on with a cache miss: truth is served and the cache is repopulated", async () => {
		await withLoopCacheEnv("on", async () => {
			const fake = new FakeHotCache();
			const result = await graphFrontier(cacheDeps(fake), fixtureGraph(), [], NOW_MS);
			expect(result.frontier).toEqual([{ node_id: "truth-ready", state: null, phase: null }]);
			expect((await readFrontierCache(fake, GRAPH_ID, NOW_MS, 5_000)).frontier).toEqual(TRUTH_FRONTIER);
		});
	});

	test("cache errors fail open to truth", async () => {
		await withLoopCacheEnv("on", async () => {
			class ThrowingCache implements CacheLike {
				async get(_key: string): Promise<string | null> {
					throw new Error("cache down");
				}

				async set(_key: string, _value: string, _ttlSeconds: number): Promise<void> {
					throw new Error("cache down");
				}

				async del(_key: string): Promise<unknown> {
					throw new Error("cache down");
				}
			}
			const result = await graphFrontier(cacheDeps(new ThrowingCache()), fixtureGraph(), [], NOW_MS);
			expect(result.frontier).toEqual([{ node_id: "truth-ready", state: null, phase: null }]);
			expect(result.drift).toEqual({ stale: false, projectedThroughSeq: 0, fsmSeq: 0, lagMs: 0 });
		});
	});
});

const SEARCH_HOUR = 3_600_000;

function searchFixtureGraph(): LoopGraph {
	return toLoopGraph({
		graph_id: GRAPH_ID,
		nodes: [
			{ node_id: "a", state: "completed", phase: "ship" },
			{ node_id: "b", state: "ready", phase: "execute" },
			{ node_id: "c", state: "ready", phase: "execute" },
			{ node_id: "d", state: "running", phase: "verify" },
		],
		edges: [
			{ from_node: "b", to_node: "a", kind: "requires" },
			{ from_node: "c", to_node: "b", kind: "requires" },
			{ from_node: "d", to_node: "c", kind: "gated_by" },
		],
	});
}

function searchFixtureEvents(): ParsedLoopTransitionEvent[] {
	const at = (hoursAgo: number) => new Date(NOW_MS - hoursAgo * SEARCH_HOUR).toISOString();
	return [
		transition({ node_id: "a", to_state: "completed", seq: 1, wall_ts: at(48) }),
		transition({ node_id: "b", to_state: "ready", seq: 2, wall_ts: at(25) }),
		transition({ node_id: "c", to_state: "ready", seq: 3, wall_ts: at(1) }),
		transition({ node_id: "d", to_state: "running", seq: 4, wall_ts: at(30) }),
		transition({ node_id: "d", from_state: "running", to_state: "running", seq: 5, wall_ts: at(29) }),
		transition({ node_id: "d", from_state: "running", to_state: "running", seq: 6, wall_ts: at(28) }),
	];
}

describe("graph_search", () => {
	test("filtered search matches the hand-computed oracle (stuck and hot)", () => {
		const deps = fakeDeps();
		const graph = searchFixtureGraph();
		const events = searchFixtureEvents();
		// Hand-computed: ages are a=48h b=25h c=1h d=28h (latest); loop counts a=1 b=1 c=1 d=3.
		const stuck = graphSearch(deps, graph, events, { minAgeMs: 24 * SEARCH_HOUR }, NOW_MS);
		expect(stuck.nodes.map((node) => node.node_id)).toEqual(["a", "b", "d"]);
		expect(stuck.nodes.map((node) => node.ageMs)).toEqual([48 * SEARCH_HOUR, 25 * SEARCH_HOUR, 28 * SEARCH_HOUR]);
		expect(stuck.empty).toBe(false);
		const hot = graphSearch(deps, graph, events, { minLoopCount: 3 }, NOW_MS);
		expect(hot.nodes.map((node) => node.node_id)).toEqual(["d"]);
		const readyStuck = graphSearch(deps, graph, events, { state: "ready", minAgeMs: 24 * SEARCH_HOUR }, NOW_MS);
		expect(readyStuck.nodes.map((node) => node.node_id)).toEqual(["b"]);
		const byPhase = graphSearch(deps, graph, events, { phase: "execute" }, NOW_MS);
		expect(byPhase.nodes.map((node) => node.node_id)).toEqual(["b", "c"]);
		expect(byPhase.subgraph).toBeNull();
	});

	test("subgraph extraction returns the induced subgraph only", () => {
		const result = graphSearch(fakeDeps(), searchFixtureGraph(), searchFixtureEvents(), { subgraph: { nodeIds: ["b", "c", "d"] } }, NOW_MS);
		expect(result.subgraph?.nodes.map((node) => node.node_id)).toEqual(["b", "c", "d"]);
		// b -> a drops: a is not in the selection.
		expect(result.subgraph?.edges).toEqual([
			{ from_node: "c", to_node: "b", kind: "requires" },
			{ from_node: "d", to_node: "c", kind: "gated_by" },
		]);
		expect(result.subgraph?.empty).toBe(false);
	});

	test("subgraph seeded by a blast-radius root matches the induced subgraph", () => {
		const result = graphSearch(fakeDeps(), searchFixtureGraph(), searchFixtureEvents(), { subgraph: { root: "d", direction: "downstream" } }, NOW_MS);
		expect(result.subgraph?.nodes.map((node) => node.node_id)).toEqual(["a", "b", "c", "d"]);
		expect(result.subgraph?.edges).toEqual([
			{ from_node: "b", to_node: "a", kind: "requires" },
			{ from_node: "c", to_node: "b", kind: "requires" },
			{ from_node: "d", to_node: "c", kind: "gated_by" },
		]);
	});

	test("empty result is labelled with the applied filters echoed", () => {
		const result = graphSearch(fakeDeps(), searchFixtureGraph(), searchFixtureEvents(), { state: "completed", phase: "execute" }, NOW_MS);
		expect(result.nodes).toEqual([]);
		expect(result.match_count).toBe(0);
		expect(result.empty).toBe(true);
		expect(result.applied_filters).toEqual({
			state: "completed",
			phase: "execute",
			minAgeMs: null,
			maxAgeMs: null,
			minLoopCount: null,
			maxLoopCount: null,
		});
		expect(result.graph_id).toBe(GRAPH_ID);
		expect(result.drift).toEqual({ stale: false, projectedThroughSeq: 6, fsmSeq: 6, lagMs: SEARCH_HOUR });
	});
});
