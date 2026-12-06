/**
 * SB-5.3: trace assembly latency, measured — the number is reported, not
 * asserted. This suite assembles the five-layer fixture graph 200 times
 * with the real clock and records the p95 + max in its output (the figures
 * land in SB-5-VERIFICATION.md). The only assertion is the discipline
 * itself: the measured p95 of the pure assembly sits inside the brief
 * budget (`DEFAULT_GRAPH_BRIEF_BUDGET_MS`, the T10 contract).
 */
import { describe, expect, test } from "bun:test";
import { DEFAULT_GRAPH_BRIEF_BUDGET_MS } from "./brief-loop-compose.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { LoopGraph, LoopGraphDeps } from "./loop-graph-query.ts";
import { graphTrace } from "./loop-trace.ts";

const GRAPH_ID = "graph-trace-p95";

function foldProjector(events: LoopTransitionEvent[], prior: LoopGraph | null): { graph: LoopGraph; projectedThroughSeq: number } {
	const graph: LoopGraph = {
		graph_id: prior?.graph_id ?? GRAPH_ID,
		nodes: (prior?.nodes ?? []).map((node) => ({ ...node })),
		edges: (prior?.edges ?? []).map((edge) => ({ ...edge })),
	};
	const fsmSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
	return { graph, projectedThroughSeq: fsmSeq };
}

const deps: LoopGraphDeps = {
	projectLoopTransitions: foldProjector,
	frontier: () => [],
	graphHealth: () => ({}),
};

function row(payload: Record<string, unknown>, nodeId: string | null = null): Record<string, unknown> {
	return {
		id: `ev-${Math.random().toString(36).slice(2, 10)}`,
		ts: "2026-12-06T10:00:00.000Z",
		surface: "swarm",
		session_id: "sess-1",
		graph_id: GRAPH_ID,
		node_id: nodeId,
		kind: "note",
		summary: "fixture",
		payload,
		hash: "h",
		prev: null,
	};
}

function envelope(seq: number, nodeId: string): Record<string, unknown> {
	return {
		action: "loop.transition",
		graph_id: GRAPH_ID,
		node_id: nodeId,
		phase: "execute",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: [],
		idempotency_key: `loop:fixture:${seq}`,
		wall_ts: "2026-12-06T10:00:00.000Z",
		seq,
		schema_version: "1",
		source: "emitted",
	};
}

function f1(table: string, seq: number, nodeId: string): Record<string, unknown> {
	return {
		contract: "loop-contract",
		contract_version: "1",
		kind: "transition",
		table,
		table_version: 1,
		table_digest: "deadbeef",
		entity: { kind: "task", id: nodeId },
		graph_id: GRAPH_ID,
		correlation_id: "run-1",
		from: "queued",
		to: "running",
		event: null,
		guards: [],
		seq,
	};
}

/** A five-layer stream over 10 nodes, 130 rows — the corpus-sized fixture. */
function fixtureStream(): Array<Record<string, unknown>> {
	const rows: Array<Record<string, unknown>> = [];
	const tables = ["swarm.lifecycle", "swarm.workbook", "realm.machine", "ultrathink.phase-loop"];
	for (let node = 0; node < 10; node++) {
		const nodeId = `node-${node}`;
		for (let step = 0; step < 6; step++) rows.push(row(envelope(node * 6 + step + 1, nodeId)));
		for (let step = 0; step < 6; step++) rows.push(row(f1(tables[step % tables.length] ?? "swarm.lifecycle", step + 1, nodeId)));
		rows.push(row(envelope(100 + node, nodeId)));
	}
	return rows;
}

describe("trace assembly latency (SB-5.3)", () => {
	test("p95 of 200 assemblies sits inside the brief budget; the number is reported", () => {
		const rows = fixtureStream();
		const graph: LoopGraph = {
			graph_id: GRAPH_ID,
			nodes: Array.from({ length: 10 }, (_, i) => ({ node_id: `node-${i}`, state: "ready" })),
			edges: [],
		};
		const samples: number[] = [];
		for (let i = 0; i < 200; i++) {
			const answer = graphTrace(deps, graph, rows, { nowMs: Date.now(), rowCap: 500 });
			samples.push(answer.latency.assembly_ms);
		}
		samples.sort((a, b) => a - b);
		const p95 = samples[Math.floor(0.95 * samples.length) - 1] ?? 0;
		const max = samples[samples.length - 1] ?? 0;
		console.log(`SB-5.3 trace assembly over ${rows.length} rows: p95=${p95.toFixed(3)}ms max=${max.toFixed(3)}ms budget=${DEFAULT_GRAPH_BRIEF_BUDGET_MS}ms`);
		expect(p95).toBeLessThan(DEFAULT_GRAPH_BRIEF_BUDGET_MS);
	});
});
