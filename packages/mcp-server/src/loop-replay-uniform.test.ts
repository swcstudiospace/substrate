/**
 * SB-8 uniform replay: the fixtures are ledger rows built byte-shaped
 * from the real emitter contracts — the substrate envelope
 * (`loop-event.ts`'s schema, as in `loop-trace.test.ts`), the F1
 * contract event (`swarm/loop_contract.py:build_transition_event`,
 * copied as data), and today's real tee shape (swarm_type +
 * correlation_id only, F1 fields dropped). The recorded side runs
 * through the same fold projector the graph-query suites use, so a
 * `matches` verdict is the production-shaped comparison, not a
 * fixture agreeing with itself.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { LoopGraph, LoopGraphDeps } from "./loop-graph-query.ts";
import { replayGraphUniform } from "./loop-replay-uniform.ts";

const NOW_MS = Date.parse("2026-12-07T00:00:00.000Z");
const GRAPH_ID = "graph-replay-1";

/** The fold projector, on the loop-graph-query.test.ts pattern (latest seq per node wins). */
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

function fakeDeps(): LoopGraphDeps {
	return {
		projectLoopTransitions: foldProjector,
		frontier: () => [],
		graphHealth: () => ({}),
	};
}

/** The stored frame: two pending nodes, n2 blocked by n1. */
function fixtureGraph(): LoopGraph {
	return {
		graph_id: GRAPH_ID,
		nodes: [
			{ node_id: "n1", state: "pending" },
			{ node_id: "n2", state: "pending" },
		],
		edges: [{ from_node: "n1", to_node: "n2", kind: "blocks" }],
	};
}

/** One ledger row around a payload, in the stored-event shape. */
function row(payload: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: `ev-${Math.random().toString(36).slice(2, 10)}`,
		ts: "2026-12-06T10:00:00.000Z",
		surface: "swarm",
		session_id: "sess-1",
		graph_id: GRAPH_ID,
		node_id: null,
		kind: "note",
		summary: "fixture",
		payload,
		hash: "h",
		prev: null,
		...overrides,
	};
}

/** A substrate envelope transition payload (loop-event.ts's schema). */
function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		action: "loop.transition",
		graph_id: GRAPH_ID,
		node_id: "n1",
		phase: "execute",
		from_state: "pending",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: [],
		idempotency_key: "loop:fixture:1",
		wall_ts: "2026-12-06T10:00:00.000Z",
		seq: 0,
		schema_version: "1",
		source: "emitted",
		...overrides,
	};
}

/** An F1 contract event payload, copied as data from build_transition_event's output shape. */
function f1(table: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		contract: "loop-contract",
		contract_version: "1",
		kind: "transition",
		table,
		table_version: 1,
		table_digest: "deadbeef",
		entity: { kind: "task", id: "task-1" },
		graph_id: GRAPH_ID,
		correlation_id: "run-1",
		from: "queued",
		to: "running",
		event: null,
		guards: [],
		seq: 0,
		...overrides,
	};
}

/** A tee marker row: the transition was evidenced, its F1 fields dropped. */
function teeMarker(): Record<string, unknown> {
	return row({ swarm_type: "loop.transition", correlation_id: "run-1", msg_id: "msg-1" });
}

/** The clean envelope stream: both nodes run to done, seqs 0..3. */
function cleanEnvelopeStream(): Array<Record<string, unknown>> {
	return [
		row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "running", idempotency_key: "loop:fixture:0" })),
		row(envelope({ seq: 1, node_id: "n1", from_state: "running", to_state: "done", idempotency_key: "loop:fixture:1" })),
		row(envelope({ seq: 2, node_id: "n2", from_state: "pending", to_state: "running", idempotency_key: "loop:fixture:2" })),
		row(envelope({ seq: 3, node_id: "n2", from_state: "running", to_state: "done", idempotency_key: "loop:fixture:3" })),
	];
}

describe("uniform replay — the envelope stream", () => {
	test("a clean stream replays to the recorded states and frontier: verdict matches", () => {
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), cleanEnvelopeStream(), NOW_MS);
		expect(result.verdict).toBe("matches");
		expect(result.envelope).not.toBeNull();
		expect(result.envelope?.events).toBe(4);
		expect(result.envelope?.applied).toBe(4);
		expect(result.envelope?.last_seq).toBe(3);
		expect(result.envelope?.gaps).toEqual([]);
		expect(result.envelope?.refused).toBe(0);
		expect(result.envelope?.inferred).toBe(0);
		expect(result.envelope?.state_diff).toEqual([]);
		expect(result.envelope?.frontier.recorded).toEqual({ ready: [], blocked: [], terminal: ["n1", "n2"] });
		expect(result.envelope?.frontier.replayed).toEqual(result.envelope?.frontier.recorded);
		expect(result.envelope?.frontier.diff.matches).toBe(true);
		expect(result.envelope?.verdict).toBe("matches");
		expect(result.drift).not.toBeNull();
		expect(result.markers).toBe(0);
		expect(result.other_rows).toBe(0);
	});

	test("a gap stops the fold at the prefix; the past-gap diff and the frontier diff are named", () => {
		const rows = [
			row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "running", idempotency_key: "loop:fixture:0" })),
			row(envelope({ seq: 1, node_id: "n1", from_state: "running", to_state: "done", idempotency_key: "loop:fixture:1" })),
			// seq 2 never reached the ledger; seq 3 did.
			row(envelope({ seq: 3, node_id: "n2", from_state: "running", to_state: "done", idempotency_key: "loop:fixture:3" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.envelope?.applied).toBe(2);
		expect(result.envelope?.last_seq).toBe(1);
		expect(result.envelope?.gaps).toEqual([2]);
		// The recorded projection took seq 3 (n2 done); the fold could not.
		expect(result.envelope?.state_diff).toEqual([{ nodeId: "n2", replayed: "pending", truth: "done" }]);
		// Recorded: n2 terminal. Replayed: n2 pending with n1 terminal — ready.
		expect(result.envelope?.frontier.diff.terminal.recorded_only).toEqual(["n2"]);
		expect(result.envelope?.frontier.diff.ready.replayed_only).toEqual(["n2"]);
		expect(result.envelope?.frontier.diff.matches).toBe(false);
		expect(result.envelope?.verdict).toBe("differs");
		expect(result.verdict).toBe("differs");
	});

	test("a duplicate seq: the fold keeps the first event; the divergence from the projection is named", () => {
		const rows = [
			row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "running", idempotency_key: "loop:fixture:0a" })),
			row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "bogus", idempotency_key: "loop:fixture:0b" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.envelope?.events).toBe(2);
		expect(result.envelope?.applied).toBe(1);
		// replayGraph is first-wins; the fold projector is latest-wins. The replay surfaces the split.
		expect(result.envelope?.state_diff).toEqual([{ nodeId: "n1", replayed: "running", truth: "bogus" }]);
		expect(result.envelope?.verdict).toBe("differs");
	});

	test("an inferred envelope event keeps its provenance in the answer", () => {
		const rows = [
			row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "done", source: "inferred", idempotency_key: "loop:fixture:0" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.envelope?.inferred).toBe(1);
		expect(result.envelope?.state_diff).toEqual([]);
		expect(result.envelope?.verdict).toBe("matches");
	});

	test("a refused envelope row is counted, bounds the verdict to partial, and is never folded", () => {
		const broken = envelope({ seq: 0 });
		delete broken.to_state;
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), [row(broken)], NOW_MS);
		expect(result.envelope).not.toBeNull();
		expect(result.envelope?.events).toBe(0);
		expect(result.envelope?.refused).toBe(1);
		expect(result.envelope?.applied).toBe(0);
		expect(result.envelope?.verdict).toBe("partial");
		expect(result.verdict).toBe("partial");
		expect(result.other_rows).toBe(0);
	});

	test("a node the stream never transitions keeps its stored state on both sides", () => {
		const rows = [row(envelope({ seq: 0, node_id: "n1", from_state: "pending", to_state: "done", idempotency_key: "loop:fixture:0" }))];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.envelope?.state_diff).toEqual([]);
		// n2 is blocked behind n1 in the stored frame; with n1 done it is ready on both sides.
		expect(result.envelope?.frontier.recorded).toEqual({ ready: ["n2"], blocked: [], terminal: ["n1"] });
		expect(result.envelope?.frontier.replayed).toEqual(result.envelope?.frontier.recorded);
		expect(result.verdict).toBe("matches");
	});
});

describe("uniform replay — the F1 streams", () => {
	test("an F1 stream folds in its own seq space against the ledger's latest states", () => {
		const rows = [
			row(f1("swarm.lifecycle", { seq: 0, from: "queued", to: "running" })),
			row(f1("swarm.lifecycle", { seq: 1, from: "running", to: "done" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.envelope).toBeNull();
		expect(result.drift).toBeNull();
		expect(result.f1_streams).toHaveLength(1);
		const stream = result.f1_streams[0];
		expect(stream?.table).toBe("swarm.lifecycle");
		expect(stream?.truth).toBe("ledger-latest");
		expect(stream?.events).toBe(2);
		expect(stream?.applied).toBe(2);
		expect(stream?.state_diff).toEqual([]);
		expect(stream?.verdict).toBe("matches");
		expect(result.verdict).toBe("matches");
	});

	test("an F1 gap: the fold stops at the prefix and the ledger-latest diff is named", () => {
		const rows = [
			row(f1("swarm.lifecycle", { seq: 0, from: "queued", to: "running" })),
			row(f1("swarm.lifecycle", { seq: 2, from: "running", to: "done" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		const stream = result.f1_streams[0];
		expect(stream?.applied).toBe(1);
		expect(stream?.gaps).toEqual([1]);
		expect(stream?.state_diff).toEqual([{ nodeId: "task-1", replayed: "running", truth: "done" }]);
		expect(stream?.verdict).toBe("differs");
		expect(result.verdict).toBe("differs");
	});

	test("an F1 stream whose ledger order disagrees with its seq order is named, not hidden", () => {
		const rows = [
			row(f1("realm.machine", { seq: 1, from: "running", to: "done" })),
			row(f1("realm.machine", { seq: 0, from: "queued", to: "running" })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		const stream = result.f1_streams[0];
		// The fold honours seq (done); the ledger's latest row says running.
		expect(stream?.state_diff).toEqual([{ nodeId: "task-1", replayed: "done", truth: "running" }]);
		expect(stream?.verdict).toBe("differs");
	});

	test("an F1 row without foldable fields is refused under its table; an unknown table still replays", () => {
		const broken = f1("swarm.workbook", { seq: 0 });
		delete broken.to;
		const rows = [
			row(broken),
			row(f1("pstack.checks", { seq: 0, from: "queued", to: "passed", entity: { kind: "check", id: "check-1" } })),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.f1_streams.map((stream) => stream.table)).toEqual(["pstack.checks", "swarm.workbook"]);
		const workbook = result.f1_streams.find((stream) => stream.table === "swarm.workbook");
		expect(workbook?.events).toBe(0);
		expect(workbook?.refused).toBe(1);
		expect(workbook?.verdict).toBe("partial");
		const checks = result.f1_streams.find((stream) => stream.table === "pstack.checks");
		expect(checks?.verdict).toBe("matches");
		expect(result.verdict).toBe("partial");
	});
});

describe("uniform replay — markers, other rows, and the empty graph", () => {
	test("tee markers are counted, never folded, and bound the verdict to partial", () => {
		const rows = [...cleanEnvelopeStream(), teeMarker()];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.markers).toBe(1);
		expect(result.envelope?.verdict).toBe("matches");
		expect(result.verdict).toBe("partial");
	});

	test("rows that are neither envelope, F1, nor markers are counted as other", () => {
		const rows = [row({ action: "loop.htil.ask", graph_id: GRAPH_ID, question: "proceed?" }), row({ note: "free text" })];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.other_rows).toBe(2);
		expect(result.envelope).toBeNull();
		expect(result.f1_streams).toEqual([]);
		// Nothing replayable is a partial, never an empty success.
		expect(result.verdict).toBe("partial");
	});

	test("no rows at all: partial with every counter at zero", () => {
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), [], NOW_MS);
		expect(result.rows).toBe(0);
		expect(result.verdict).toBe("partial");
		expect(result.envelope).toBeNull();
		expect(result.drift).toBeNull();
	});
});

describe("uniform replay — SB-8.3: one sibling-shaped graph end to end", () => {
	test("an envelope graph plus its F1 lifecycle stream replays end-to-end: verdict matches", () => {
		const rows = [
			...cleanEnvelopeStream(),
			row(f1("swarm.lifecycle", { seq: 0, entity: { kind: "task", id: "n1" }, from: "queued", to: "running" })),
			row(f1("swarm.lifecycle", { seq: 1, entity: { kind: "task", id: "n1" }, from: "running", to: "done" })),
			row(f1("swarm.lifecycle", { seq: 2, entity: { kind: "task", id: "n2" }, from: "queued", to: "done" })),
			row({ action: "loop.note", graph_id: GRAPH_ID, text: "operator note" }),
		];
		const result = replayGraphUniform(fakeDeps(), fixtureGraph(), rows, NOW_MS);
		expect(result.rows).toBe(8);
		expect(result.other_rows).toBe(1);
		expect(result.envelope?.verdict).toBe("matches");
		expect(result.envelope?.frontier.diff.matches).toBe(true);
		expect(result.envelope?.frontier.replayed.terminal).toEqual(["n1", "n2"]);
		expect(result.f1_streams).toHaveLength(1);
		expect(result.f1_streams[0]?.verdict).toBe("matches");
		expect(result.f1_streams[0]?.state_diff).toEqual([]);
		expect(result.verdict).toBe("matches");
	});
});

describe("uniform replay — registration (lesson 16: all three places)", () => {
	test("graph_replay is registered as a tool, admitted as read, and fail-open in the audit policy", () => {
		const mcp = readFileSync(new URL("./mcp.ts", import.meta.url), "utf8");
		const admission = readFileSync(new URL("./admission.ts", import.meta.url), "utf8");
		const policy = readFileSync(new URL("../../audit/src/policy.ts", import.meta.url), "utf8");
		expect(mcp).toContain('"graph_replay"');
		expect(admission).toContain('graph_replay: "read"');
		expect(policy).toContain('"graph_replay"');
	});
});
