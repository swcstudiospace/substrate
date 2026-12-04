#!/usr/bin/env bun
/**
 * Loop load characterisation harness (`bun scripts/loop-load-harness.ts`): the
 * test is the harness — it generates a deterministic 10k-node graph (diamond
 * layers + loop-back edges + lease churn) and drives it through the four
 * existing in-memory query functions, recording per-query p50/p95 for the
 * nightly CI job. Pure in-memory, no live stores: projection
 * (`projectLoopTransitions`), frontier (`frontier`), blocked-by
 * (`graphBlockedBy` over the stored view), and health (`graphHealth`).
 *
 * Explain-the-number: the report surfaces raw percentiles plus the graph size
 * (`graphSize`, `edges`, `churn`); there is no aggregate pass/fail SLO gate.
 * The only failure signal is a sanity ceiling (`P95_CAP_MS`, 5 s) that catches
 * hangs; a breach reports the failing query and percentile, never an
 * aggregate pass. This harness adds no new EVENT_KINDS/SURFACES, so
 * `check:phase-close` has no new surface to gate from it.
 *
 * Graph (seeded, deterministic): diamond layers of 4 nodes chained
 * D-to-A (`b -> a`, `c -> a`, `d -> b`, `d -> c`, next `a -> d`); every third
 * node is terminal (`complete`), the rest `running`, so the frontier has
 * ready, blocked and terminal buckets. Loop-back edges are seeded
 * pseudo-random rework edges; lease churn is seeded extra transition events
 * cycling nodes `running -> leased -> running`, which only cost projection
 * work. The same seed always builds the same graph.
 *
 * Output: one JSON report to stdout,
 * `{ graphSize, edges, churn, perQuery: { name: { p50, p95 } } }`, where the
 * four query names are `projection`, `frontier`, `blocked-by` and `health`
 * (percentiles in milliseconds, nearest-rank, same method as
 * `loop-clock.ts`). Exit 0 on a report, 1 when a query p95 exceeds the
 * sanity cap (the failing query and percentile go to stderr), 2 on a usage
 * or measurement failure. Never writes.
 */
import { frontier, graphHealth, type FrontierGraph } from "../packages/graph/src/frontier.ts";
import { percentileNearestRank } from "../packages/mcp-server/src/loop-clock.ts";
import { projectLoopTransitions, type LoopGraphNode, type LoopTransition } from "../packages/mcp-server/src/loop-graph.ts";
import { graphBlockedBy, toFrontierGraph, type LoopGraph, type LoopGraphDeps } from "../packages/mcp-server/src/loop-graph-query.ts";
import { LOOP_PHASES } from "../packages/mcp-server/src/loop-event.ts";

const USAGE = "usage: bun scripts/loop-load-harness.ts [--size <n>] [--seed <n>] [--reps <n>]";

/** Default fixture size: the 10k-node characterisation graph. */
export const DEFAULT_SIZE = 10_000;
/** Default deterministic seed. */
export const DEFAULT_SEED = 42;
/** Default timed repetitions per query (nearest-rank p95 needs a dozen-plus samples). */
export const DEFAULT_REPS = 21;
/** Fraction of nodes that earn a seeded loop-back edge. */
export const LOOPBACK_RATE = 0.05;
/** Fraction of nodes that earn a seeded lease-churn event pair. */
export const CHURN_RATE = 0.1;
/**
 * Sanity ceiling for any query p95 (ms): not an SLO, just a hang detector. A
 * breach reports the failing query and percentile; the raw numbers stay on
 * stdout either way.
 */
export const P95_CAP_MS = 5_000;

/** The four driven queries, in report order. */
export type QueryName = "projection" | "frontier" | "blocked-by" | "health";
export const QUERY_NAMES: readonly QueryName[] = ["projection", "frontier", "blocked-by", "health"];

/** One query's raw percentiles, in milliseconds. */
export interface QueryPercentiles {
	p50: number;
	p95: number;
}

/** The one JSON report the harness prints for the nightly CI job. */
export interface LoadReport {
	graphSize: number;
	edges: number;
	churn: number;
	perQuery: Record<QueryName, QueryPercentiles>;
}

/** A failure/usage error (exit 1/2): the message is printed, never thrown to the operator. */
export class HarnessError extends Error {
	override name = "HarnessError";
}

/** Fixed base instant for every fixture timestamp: deterministic, so fixture building never reads a clock. */
export const HARNESS_BASE_MS = Date.parse("2026-11-30T10:00:00.000Z");
/** Benchmark `nowMs`: fixture ages are measured at the base plus one day, so every blocked node has a positive age. */
export const HARNESS_NOW_MS = HARNESS_BASE_MS + 86_400_000;
/** Graph id every fixture row carries. */
export const HARNESS_GRAPH_ID = "loop-load-harness";
/** Nodes per diamond layer. */
export const DIAMOND_WIDTH = 4;

/** Zero-padded node id: lexical order is numeric order, so reports diff across runs. */
export function nodeId(index: number): string {
	return `n-${String(index).padStart(5, "0")}`;
}

/** mulberry32: a tiny deterministic PRNG, so a seed rebuilds the identical graph. */
export function mulberry32(seed: number): () => number {
	let state = seed | 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function historyEntry(seq: number, to: string): LoopGraphNode["stateHistory"][number] {
	return {
		from: "new",
		to,
		seq,
		wall_ts: new Date(HARNESS_BASE_MS + seq * 1_000).toISOString(),
		inferred: false,
		phase: "execute",
		schema_version: "1",
		correlation_id: "corr-loop-load-harness",
		idempotency_key: `loop:harness:${seq}`,
		provenance: "legacy",
	};
}

function fixtureNode(index: number, state: string): LoopGraphNode {
	return {
		id: nodeId(index),
		graphId: HARNESS_GRAPH_ID,
		type: "workunit",
		state,
		phase: "execute",
		stateHistory: [historyEntry(index + 1, state)],
		provenance: "legacy",
		inferred: false,
		schema_version: null,
		correlation_id: null,
	};
}

function fixtureEdge(from: number, to: number, kind: "depends" | "loopback", count = 1): FrontierGraph["edges"][number] {
	return { from: nodeId(from), to: nodeId(to), kind, count, graphId: HARNESS_GRAPH_ID, provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

/** The built fixture: the projected-shape graph, the stored-shape graph, and the transition stream. */
export interface LoadGraph {
	frontierGraph: FrontierGraph;
	storeGraph: LoopGraph;
	events: LoopTransition[];
	/** Lease-churn transition events in the stream (nodes cycling running -> leased -> running). */
	churn: number;
	/** Deep target for the blocked-by query: the last node, with the longest transitive chain. */
	targetId: string;
}

/**
 * Build the deterministic load fixture: diamond layers chained D-to-A, a
 * seeded loop-back edge on ~5 % of nodes, and a lease-churn event pair on
 * ~10 % of nodes. One transition per node plus the churn extras form the
 * projection stream, so all four queries run over the same graph.
 */
export function buildLoadGraph(size: number, seed: number): LoadGraph {
	if (!Number.isInteger(size) || size < 1) throw new HarnessError(`fixture size must be a positive integer, got ${size}`);
	if (!Number.isInteger(seed)) throw new HarnessError(`seed must be an integer, got ${seed}`);
	const rng = mulberry32(seed);
	const nodes: LoopGraphNode[] = [];
	const edges: FrontierGraph["edges"][number][] = [];
	const events: LoopTransition[] = [];
	let churn = 0;
	for (let i = 0; i < size; i++) {
		const state = i % 3 === 0 ? "complete" : "running";
		nodes.push(fixtureNode(i, state));
		events.push({
			graph_id: HARNESS_GRAPH_ID,
			node_id: nodeId(i),
			phase: LOOP_PHASES[i % LOOP_PHASES.length] as LoopTransition["phase"],
			from_state: "new",
			to_state: state,
			correlation_id: "corr-loop-load-harness",
			actor: "loop-load-harness",
			evidence_refs: [],
			idempotency_key: `loop:harness:${i + 1}`,
			wall_ts: new Date(HARNESS_BASE_MS + (i + 1) * 1_000).toISOString(),
			seq: i + 1,
			schema_version: "1",
			inferred: false,
		});
		// Seeded loop-back / lease-churn: one roll each per node, in fixed order.
		const loopbackRoll = rng();
		if (i >= 3 && loopbackRoll < LOOPBACK_RATE) {
			const back = 1 + Math.floor(rng() * Math.min(i, 16));
			edges.push(fixtureEdge(i, i - back, "loopback", 1 + Math.floor(rng() * 3)));
		}
		if (rng() < CHURN_RATE) {
			for (let step = 0; step < 2; step++) {
				churn += 1;
				const seq = size + churn;
				events.push({
					graph_id: HARNESS_GRAPH_ID,
					node_id: nodeId(i),
					phase: "execute",
					from_state: step === 0 ? "running" : "leased",
					to_state: step === 0 ? "leased" : "running",
					correlation_id: "corr-loop-load-harness",
					actor: "loop-load-harness",
					evidence_refs: [],
					idempotency_key: `loop:harness:churn:${seq}`,
					wall_ts: new Date(HARNESS_BASE_MS + seq * 1_000).toISOString(),
					seq,
					schema_version: "1",
					inferred: false,
				});
			}
		}
	}
	// Diamond layers: node 4k is A, 4k+1/4k+2 are B/C, 4k+3 is D; D chains to the next A.
	// A partial tail layer keeps its B/C edges and its chain edge, so every node
	// but the root has at least one depends edge.
	for (let base = 0; base < size; base += DIAMOND_WIDTH) {
		const hasB = base + 1 < size;
		const hasC = base + 2 < size;
		const hasD = base + 3 < size;
		if (hasB) edges.push(fixtureEdge(base + 1, base, "depends"));
		if (hasC) edges.push(fixtureEdge(base + 2, base, "depends"));
		if (hasD && hasB) edges.push(fixtureEdge(base + 3, base + 1, "depends"));
		if (hasD && hasC) edges.push(fixtureEdge(base + 3, base + 2, "depends"));
		if (base + DIAMOND_WIDTH < size) edges.push(fixtureEdge(base + DIAMOND_WIDTH, base + 3, "depends"));
	}
	const frontierGraph: FrontierGraph = { nodes, edges };
	const storeGraph: LoopGraph = {
		graph_id: HARNESS_GRAPH_ID,
		nodes: frontierGraph.nodes.map((node) => ({ node_id: node.id, state: node.state, phase: node.phase })),
		edges: frontierGraph.edges
			.filter((edge) => edge.kind === "depends")
			.map((edge) => ({ from_node: edge.from, to_node: edge.to, kind: "requires" })),
	};
	return { frontierGraph, storeGraph, events, churn, targetId: nodeId(size - 1) };
}

/** Real query deps, bound the way `mcp.ts` binds them, so `graphBlockedBy` runs the production projection/frontier/health over the fixture. */
export function harnessQueryDeps(): LoopGraphDeps {
	return {
		projectLoopTransitions,
		frontier: (graph, nowMs) => frontier(toFrontierGraph(graph), nowMs),
		graphHealth: (graph) => graphHealth(toFrontierGraph(graph)),
	};
}

/** Summarise ms samples as nearest-rank p50/p95. Pure: no I/O. */
export function summarize(samples: readonly number[]): QueryPercentiles {
	const sorted = [...samples].sort((a, b) => a - b);
	return { p50: percentileNearestRank(sorted, 50) ?? 0, p95: percentileNearestRank(sorted, 95) ?? 0 };
}

/** A clock reading in milliseconds; injected in tests so timing assertions never depend on wall time. */
export type HarnessClock = () => number;

/** The live clock: monotonic `performance.now()`. */
export function defaultClock(): number {
	return performance.now();
}

/** Time one query `repetitions` times; a throw names the query, never an aggregate pass. */
export function sampleQuery(name: QueryName, run: () => void, repetitions: number, now: HarnessClock): QueryPercentiles {
	const samples: number[] = [];
	for (let i = 0; i < repetitions; i++) {
		const start = now();
		try {
			run();
		} catch (error) {
			throw new HarnessError(`query ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		samples.push(now() - start);
	}
	return summarize(samples);
}

export interface HarnessOptions {
	size?: number;
	seed?: number;
	reps?: number;
	now?: HarnessClock | undefined;
}

/**
 * Build the fixture and time all four queries over it. Same size/seed always
 * builds the same graph; with an injected clock the returned report is
 * identical across runs.
 */
export function runHarness(options: HarnessOptions = {}): LoadReport {
	const size = options.size ?? DEFAULT_SIZE;
	const seed = options.seed ?? DEFAULT_SEED;
	const reps = options.reps ?? DEFAULT_REPS;
	if (!Number.isInteger(reps) || reps < 1) throw new HarnessError(`repetitions must be a positive integer, got ${reps}`);
	const now = options.now ?? defaultClock;
	const fixture = buildLoadGraph(size, seed);
	const deps = harnessQueryDeps();
	const perQuery: Record<QueryName, QueryPercentiles> = {
		projection: sampleQuery("projection", () => {
			projectLoopTransitions(fixture.events);
		}, reps, now),
		frontier: sampleQuery("frontier", () => {
			frontier(fixture.frontierGraph, HARNESS_NOW_MS);
		}, reps, now),
		"blocked-by": sampleQuery("blocked-by", () => {
			graphBlockedBy(deps, fixture.storeGraph, fixture.events, fixture.targetId, HARNESS_NOW_MS);
		}, reps, now),
		health: sampleQuery("health", () => {
			graphHealth(fixture.frontierGraph);
		}, reps, now),
	};
	return { graphSize: fixture.frontierGraph.nodes.length, edges: fixture.frontierGraph.edges.length, churn: fixture.churn, perQuery };
}

/** The first query whose p95 exceeds the sanity cap, or null when every query is under it. */
export function findCapBreach(report: LoadReport, capMs: number = P95_CAP_MS): { query: QueryName; percentile: "p95"; valueMs: number; capMs: number } | null {
	for (const name of QUERY_NAMES) {
		const valueMs = report.perQuery[name].p95;
		if (valueMs > capMs) return { query: name, percentile: "p95", valueMs, capMs };
	}
	return null;
}

/** The parsed harness arguments. */
export interface ParsedArgs {
	size: number;
	seed: number;
	reps: number;
}

/** Parse `--size <n>` / `--seed <n>` / `--reps <n>`; anything else or a bad value is a usage error. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
	let size = DEFAULT_SIZE;
	let seed = DEFAULT_SEED;
	let reps = DEFAULT_REPS;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--size" && i + 1 < argv.length) {
			const raw = argv[++i] as string;
			const value = Number(raw);
			if (!Number.isInteger(value) || value < 1) throw new HarnessError(`--size must be a positive integer, got ${raw}`);
			size = value;
		} else if (arg === "--seed" && i + 1 < argv.length) {
			const raw = argv[++i] as string;
			const value = Number(raw);
			if (!Number.isInteger(value)) throw new HarnessError(`--seed must be an integer, got ${raw}`);
			seed = value;
		} else if (arg === "--reps" && i + 1 < argv.length) {
			const raw = argv[++i] as string;
			const value = Number(raw);
			if (!Number.isInteger(value) || value < 1) throw new HarnessError(`--reps must be a positive integer, got ${raw}`);
			reps = value;
		} else {
			throw new HarnessError(`unknown argument ${arg === undefined ? "(missing value)" : arg}`);
		}
	}
	return { size, seed, reps };
}

export interface HarnessDeps {
	now?: HarnessClock;
}

/**
 * Exit code: 0 on a report, 1 when a query p95 exceeds the sanity cap (the
 * failing query and percentile go to stderr; the raw report stays on stdout),
 * 2 on a usage or measurement failure. Never writes. `deps.now` injects the
 * clock; the live measurement is the real projection/frontier/blocked-by/
 * health over the fixture (an injected clock only replaces the readings,
 * never the work).
 */
export async function main(argv: readonly string[], deps: HarnessDeps = {}): Promise<number> {
	let parsed: ParsedArgs;
	try {
		parsed = parseArgs(argv);
	} catch (error) {
		console.error(error instanceof HarnessError ? error.message : `invalid arguments: ${error instanceof Error ? error.message : String(error)}`);
		console.error(USAGE);
		return 2;
	}
	let report: LoadReport;
	try {
		report = runHarness({ ...parsed, now: deps.now });
	} catch (error) {
		console.error(error instanceof HarnessError ? error.message : `measurement failed: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	console.log(JSON.stringify(report));
	const breach = findCapBreach(report);
	if (breach !== null) {
		console.error(`FAILURE query=${breach.query} percentile=${breach.percentile} valueMs=${breach.valueMs} capMs=${breach.capMs}`);
		return 1;
	}
	return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
