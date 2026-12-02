#!/usr/bin/env bun
/**
 * Loop SLO benchmark (`bun scripts/loop-bench.ts`): times the three hot loop
 * operations over deterministic fixture graphs and a fixture transition
 * stream, and exits 0/1 against the SLO thresholds documented in
 * `docs/loop-slo.md` (the script's `THRESHOLDS` are the gate; the doc is
 * the record of the same numbers).
 *
 * Fixtures: `chain` and `diamond` graphs at 100 and 10,000 nodes, built
 * deterministically (no clock, no RNG, no I/O). Ops measured per fixture:
 *
 * - `frontier`: `frontier(graph, nowMs)` from packages/graph/src/frontier.ts.
 * - `transition-ingest`: the incremental upsert — `projectLoopTransitions`
 *   fed the fixture transition stream in chunks, each chunk projected on
 *   top of the delta the previous chunks produced (prior = so-far delta).
 * - `aggregate-clock`: `aggregateClock(events)` from loop-clock.ts over
 *   the whole fixture transition stream.
 *
 * Each op prints one `{ op, n, p50Ms, p95Ms }` row (plus topo). Percentiles
 * use the nearest-rank method from loop-clock (`percentileNearestRank`), so
 * the bench and the clock aggregates agree on what "p95" means.
 *
 * Exit 0 when every gated row is under its threshold, 1 on a breach (the
 * breached op is named), 2 on a usage or measurement failure. Never writes.
 */
import { frontier, type FrontierGraph } from "../packages/graph/src/frontier.ts";
import { aggregateClock, percentileNearestRank, type LoopTransition as ClockTransition } from "../packages/mcp-server/src/loop-clock.ts";
import { projectLoopTransitions, type LoopGraphDelta, type LoopGraphNode, type LoopTransition as GraphTransition } from "../packages/mcp-server/src/loop-graph.ts";
import { LOOP_PHASES } from "../packages/mcp-server/src/loop-event.ts";

const USAGE = "usage: bun scripts/loop-bench.ts [--json] [--size <n>] [--topo <chain|diamond>]";

/** Graph shapes the bench builds. */
export type Topo = "chain" | "diamond";

/** Every topo and size the bench runs by default, in report order. */
export const TOPOS: readonly Topo[] = ["chain", "diamond"];
export const SIZES: readonly number[] = [100, 10_000];

/** The three timed operations. */
export type OpId = "frontier" | "transition-ingest" | "aggregate-clock";

/** Repetitions per op: frontier and aggregate each re-run over the full fixture; ingest runs the chunked pass once (~100 chunk samples at 10k). */
export const FRONTIER_REPS = 21;
export const AGGREGATE_REPS = 21;

/** One SLO threshold: the p95 ceiling for one op. `n` pins the threshold to a fixture size (frontier is gated at 10k only). */
export interface Threshold {
	op: OpId;
	n?: number;
	maxP95Ms: number;
}

/**
 * The SLO gate (mirrored in docs/loop-slo.md): frontier p95 < 100 ms at
 * 10k nodes; transition-ingest p95 < 50 ms per chunk step, at any size.
 */
export const THRESHOLDS: readonly Threshold[] = [
	{ op: "frontier", n: 10_000, maxP95Ms: 100 },
	{ op: "transition-ingest", maxP95Ms: 50 },
];

/** One measured row: the `{ op, n, p50Ms, p95Ms }` the bench prints, plus the topo that produced it. */
export interface BenchRow {
	op: OpId;
	topo: Topo;
	n: number;
	p50Ms: number;
	p95Ms: number;
}

/** One gated breach: the row, the ceiling it crossed, and the excess. */
export interface Breach {
	op: OpId;
	topo: Topo;
	n: number;
	p95Ms: number;
	maxP95Ms: number;
}

/** The parsed bench arguments: which fixtures to measure, and which output shape to print. */
export interface ParsedArgs {
	json: boolean;
	sizes: number[];
	topos: Topo[];
}

/** A usage or measurement error (exit 2): the message is printed, never thrown to the operator. */
export class BenchError extends Error {
	override name = "BenchError";
}

/** Fixed base instant for every fixture timestamp: deterministic, so fixture building never reads a clock. */
export const FIXTURE_BASE_MS = Date.parse("2026-11-30T10:00:00.000Z");

/** Benchmark `nowMs`: fixture ages are measured at the base plus one day, so every blocked node has a positive age. */
export const FIXTURE_NOW_MS = FIXTURE_BASE_MS + 86_400_000;

/** Zero-padded node id: lexical order is numeric order, so the bench can diff rows across runs. */
export function nodeId(index: number): string {
	return `n-${String(index).padStart(5, "0")}`;
}

function historyEntry(seq: number, from: string, to: string): LoopGraphNode["stateHistory"][number] {
	return {
		from,
		to,
		seq,
		wall_ts: new Date(FIXTURE_BASE_MS + seq * 1_000).toISOString(),
		inferred: false,
		phase: "execute",
		schema_version: "1",
		correlation_id: "corr-loop-bench",
		idempotency_key: `loop:bench:${seq}`,
		provenance: "legacy",
	};
}

function fixtureNode(index: number): LoopGraphNode {
	const terminal = index % 3 === 0;
	const state = terminal ? "complete" : "running";
	return {
		id: nodeId(index),
		graphId: "loop-bench",
		type: "workunit",
		state,
		phase: "execute",
		stateHistory: [historyEntry(index + 1, "new", state)],
		provenance: "legacy",
		inferred: false,
		schema_version: null,
		correlation_id: null,
	};
}

function dependsEdge(from: number, to: number): FrontierGraph["edges"][number] {
	return { from: nodeId(from), to: nodeId(to), kind: "depends", count: 1, graphId: "loop-bench", provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

/**
 * Build a deterministic fixture graph: `chain` is a single spine (node i
 * depends on i-1); `diamond` gives every node two parents (i-1 and i-2), so
 * each node completes a diamond with the two before it. Every third node
 * (including the root) is terminal, so the frontier has ready, blocked and
 * terminal buckets at every size. Node ids are zero-padded for stable order.
 */
export function buildFixtureGraph(topo: Topo, n: number): FrontierGraph {
	if (!Number.isInteger(n) || n < 1) {
		throw new BenchError(`fixture size must be a positive integer, got ${n}`);
	}
	const nodes: LoopGraphNode[] = [];
	const edges: FrontierGraph["edges"][number][] = [];
	for (let i = 0; i < n; i++) {
		nodes.push(fixtureNode(i));
		if (i >= 1) edges.push(dependsEdge(i, i - 1));
		if (topo === "diamond" && i >= 2) edges.push(dependsEdge(i, i - 2));
	}
	return { nodes, edges };
}

/** Wrap a fixture graph as the prior delta the incremental ingest projects on top of. */
export function fixtureDelta(graph: FrontierGraph): LoopGraphDelta {
	return {
		nodes: graph.nodes,
		edges: graph.edges,
		graph: {
			graph_id: "loop-bench",
			nodes: graph.nodes.map((node) => ({ node_id: node.id, state: node.state, phase: node.phase })),
			edges: graph.edges.map((edge) => ({ from_node: edge.from, to_node: edge.to, kind: edge.kind })),
		},
		projectedThroughSeq: null,
	};
}

/** The fixture stream instant for seq: base plus one second per seq, plus an optional ingest offset. */
function streamInstant(seq: number, offsetMs = 0): string {
	return new Date(FIXTURE_BASE_MS + seq * 1_000 + offsetMs).toISOString();
}

/** The loop-graph projection shape for one fixture transition (seq 1..n over the fixture nodes). */
export function buildGraphTransitions(n: number): GraphTransition[] {
	if (!Number.isInteger(n) || n < 0) {
		throw new BenchError(`transition stream size must be a non-negative integer, got ${n}`);
	}
	const transitions: GraphTransition[] = [];
	for (let seq = 1; seq <= n; seq++) {
		transitions.push({
			graph_id: "loop-bench",
			node_id: nodeId(seq - 1),
			phase: LOOP_PHASES[seq % LOOP_PHASES.length] as GraphTransition["phase"],
			from_state: "new",
			to_state: seq % 4 === 0 ? "done" : "running",
			correlation_id: "corr-loop-bench",
			actor: "loop-bench",
			evidence_refs: [],
			idempotency_key: `loop:bench:${seq}`,
			wall_ts: streamInstant(seq),
			seq,
			schema_version: "1",
			inferred: false,
		});
	}
	return transitions;
}

/** The loop-clock event shape for the same fixture transition stream (the clock's ingest lag is 1 s per event). */
export function buildClockEvents(n: number): ClockTransition[] {
	if (!Number.isInteger(n) || n < 0) {
		throw new BenchError(`transition stream size must be a non-negative integer, got ${n}`);
	}
	const events: ClockTransition[] = [];
	for (let seq = 1; seq <= n; seq++) {
		events.push({
			graph_id: "loop-bench",
			node_id: nodeId(seq - 1),
			ts: streamInstant(seq),
			phase: LOOP_PHASES[seq % LOOP_PHASES.length] as string,
			from_state: "new",
			to_state: seq % 4 === 0 ? "done" : "running",
			correlation_id: "corr-loop-bench",
			seq,
			recorded_ts: streamInstant(seq, 1_000),
		});
	}
	return events;
}

/** Chunk size for the incremental ingest: ~100 steps over the stream (10 at n=100). */
export function ingestChunkSize(n: number): number {
	return Math.max(10, Math.round(n / 100));
}

/** Summarise ms samples as nearest-rank p50/p95. Pure: no I/O. */
export function summarize(samples: readonly number[]): { p50Ms: number; p95Ms: number } {
	const sorted = [...samples].sort((a, b) => a - b);
	return { p50Ms: percentileNearestRank(sorted, 50) ?? 0, p95Ms: percentileNearestRank(sorted, 95) ?? 0 };
}

/** A clock reading in milliseconds; injected in tests so timing assertions never depend on wall time. */
export type BenchClock = () => number;

/** The live clock: monotonic `performance.now()`. */
export function defaultClock(): number {
	return performance.now();
}

/** Time one op: run it `repetitions` times, returning the per-run ms samples. */
export function sampleOp(run: () => void, repetitions: number, now: BenchClock): number[] {
	const samples: number[] = [];
	for (let i = 0; i < repetitions; i++) {
		const start = now();
		run();
		samples.push(now() - start);
	}
	return samples;
}

/**
 * Run the incremental ingest over the fixture stream once: each chunk is
 * projected on top of the delta the previous chunks produced. Returns the
 * per-chunk ms samples (the op's samples); the final delta is discarded.
 */
export function runIngestPass(prior: LoopGraphDelta, stream: readonly GraphTransition[], now: BenchClock): number[] {
	const chunkSize = ingestChunkSize(stream.length);
	const samples: number[] = [];
	let delta = prior;
	for (let offset = 0; offset < stream.length; offset += chunkSize) {
		const chunk = stream.slice(offset, offset + chunkSize);
		const start = now();
		delta = projectLoopTransitions(chunk, delta);
		samples.push(now() - start);
	}
	return samples;
}

/** Measure one fixture: the three ops, each as a `{ op, n, p50Ms, p95Ms }` row. */
export function benchFixture(topo: Topo, n: number, now: BenchClock): BenchRow[] {
	const graph = buildFixtureGraph(topo, n);
	const stream = buildGraphTransitions(n);
	const clockEvents = buildClockEvents(n);
	const prior = fixtureDelta(graph);

	const frontierSamples = sampleOp(() => {
		frontier(graph, FIXTURE_NOW_MS);
	}, FRONTIER_REPS, now);
	const ingestSamples = runIngestPass(prior, stream, now);
	const aggregateSamples = sampleOp(() => {
		aggregateClock(clockEvents);
	}, AGGREGATE_REPS, now);

	return [
		{ op: "frontier", topo, n, ...summarize(frontierSamples) },
		{ op: "transition-ingest", topo, n, ...summarize(ingestSamples) },
		{ op: "aggregate-clock", topo, n, ...summarize(aggregateSamples) },
	];
}

/** The SLO verdict: every gated row at or above its ceiling. Pure: no I/O. */
export function findBreaches(rows: readonly BenchRow[], thresholds: readonly Threshold[] = THRESHOLDS): Breach[] {
	const breaches: Breach[] = [];
	for (const row of rows) {
		for (const threshold of thresholds) {
			if (threshold.op !== row.op) continue;
			if (threshold.n !== undefined && threshold.n !== row.n) continue;
			if (row.p95Ms >= threshold.maxP95Ms) {
				breaches.push({ op: row.op, topo: row.topo, n: row.n, p95Ms: row.p95Ms, maxP95Ms: threshold.maxP95Ms });
			}
		}
	}
	return breaches;
}

/** The human report: one line per row, one line per breach naming its op. */
export function formatReport(rows: readonly BenchRow[], breaches: readonly Breach[]): string {
	const lines = rows.map((row) => `${row.op} ${row.topo} n=${row.n} p50=${row.p50Ms.toFixed(2)}ms p95=${row.p95Ms.toFixed(2)}ms`);
	if (breaches.length > 0) {
		for (const breach of breaches) {
			lines.push(`${breach.op} ${breach.topo} n=${breach.n}: p95 ${breach.p95Ms.toFixed(2)}ms over SLO ${breach.maxP95Ms}ms`);
		}
		return `SLO breach (${breaches.length}):\n${lines.join("\n")}`;
	}
	return `clean: ${rows.length} loop SLO rows under their ceilings\n${lines.join("\n")}`;
}

export interface BenchDeps {
	now?: BenchClock;
}

/** Parse `--size <n>` / `--topo <name>` / `--json`; anything else or a bad value is a usage error. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
	let json = false;
	let size: number | undefined;
	let topo: Topo | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--json") {
			json = true;
		} else if (arg === "--size" && i + 1 < argv.length) {
			const raw = argv[++i] as string;
			const value = Number(raw);
			if (!Number.isInteger(value) || value < 1) throw new BenchError(`--size must be a positive integer, got ${raw}`);
			size = value;
		} else if (arg === "--topo" && i + 1 < argv.length) {
			const raw = argv[++i] as string;
			if (raw !== "chain" && raw !== "diamond") throw new BenchError(`--topo must be "chain" or "diamond", got ${raw}`);
			topo = raw;
		} else {
			throw new BenchError(`unknown argument ${arg === undefined ? "(missing value)" : arg}`);
		}
	}
	return { json, sizes: size === undefined ? [...SIZES] : [size], topos: topo === undefined ? [...TOPOS] : [topo] };
}

/**
 * Exit code: 0 when every gated row is under its SLO, 1 on a breach (the
 * breached op is named), 2 on a usage or measurement failure. Never writes.
 * `deps.now` injects the clock; the live measurement is the real
 * frontier/projection/aggregate over the fixture (an injected clock only
 * replaces the readings, never the work).
 */
export async function main(argv: readonly string[], deps: BenchDeps = {}): Promise<number> {
	let parsed: ParsedArgs;
	try {
		parsed = parseArgs(argv);
	} catch (error) {
		console.error(error instanceof BenchError ? error.message : `invalid arguments: ${error instanceof Error ? error.message : String(error)}`);
		console.error(USAGE);
		return 2;
	}
	const now = deps.now ?? defaultClock;
	let rows: BenchRow[];
	try {
		rows = [];
		for (const topo of parsed.topos) {
			for (const size of parsed.sizes) {
				rows.push(...benchFixture(topo, size, now));
			}
		}
		if (rows.length === 0) throw new BenchError("no fixture was measured");
	} catch (error) {
		console.error(`measurement failed: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	const breaches = findBreaches(rows);
	if (parsed.json) {
		console.log(JSON.stringify({ rows, breaches, ok: breaches.length === 0 }));
	} else {
		console.log(formatReport(rows, breaches));
	}
	return breaches.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
