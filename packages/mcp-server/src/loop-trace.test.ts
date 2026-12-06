/**
 * SB-5 (F4) trace assembly: the fixtures are ledger rows built byte-shaped
 * from the two real emitter contracts — the substrate envelope
 * (`loop-event.ts`'s schema, the shape `loop-graph-query.test.ts` uses) and
 * the F1 contract event (`swarm/loop_contract.py:build_transition_event`,
 * copied as data) — plus today's real tee shape (`substrate_tee.py:
 * build_event`: swarm_type + correlation_id only, F1 fields dropped).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { LoopGraph, LoopGraphDeps } from "./loop-graph-query.ts";
import { classifyTraceRows, graphNodeTrace, graphTrace, TRACE_LAYERS } from "./loop-trace.ts";

const NOW_MS = Date.parse("2026-12-07T00:00:00.000Z");
const GRAPH_ID = "graph-trace-1";

/** The fold projector, on the loop-graph-query.test.ts pattern. */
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

function fixtureGraph(): LoopGraph {
	return {
		graph_id: GRAPH_ID,
		nodes: [
			{ node_id: "node-1", state: "ready" },
			{ node_id: "node-2", state: "ready" },
		],
		edges: [],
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
		node_id: "node-1",
		phase: "execute",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: [],
		idempotency_key: "loop:fixture:1",
		wall_ts: "2026-12-06T10:00:00.000Z",
		seq: 1,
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
		entity: { kind: "task", id: "node-1" },
		graph_id: GRAPH_ID,
		correlation_id: "run-1",
		from: "queued",
		to: "running",
		event: null,
		guards: [],
		seq: 7,
		...overrides,
	};
}

/** The full five-layer fixture stream, interleaved across shapes. */
function fullStream(): Array<Record<string, unknown>> {
	return [
		row(envelope({ seq: 1, phase: "plan", from_state: "backlog", to_state: "ready" })),
		row(f1("swarm.lifecycle", { seq: 3, from: "queued", to: "running" })),
		row(f1("swarm.workbook", { entity: { kind: "step", id: "node-1" }, seq: 4, from: "pending", to: "passed" })),
		row(envelope({ seq: 2, phase: "execute", from_state: "ready", to_state: "running" })),
		row(f1("realm.machine", { entity: { kind: "session", id: "node-1" }, seq: 5, from: "starting", to: "ready" })),
		row(envelope({ seq: 3, node_id: "node-2", phase: "verify", from_state: "pstack:running", to_state: "pstack:completed" })),
		row({ swarm_type: "loop.transition", correlation_id: "run-1", msg_id: "m-9" }, { node_id: "node-2" }),
		row({ action: "loop.htil.ask", question_id: "q-1" }),
	];
}

const fixedClock = () => 0;

describe("classifyTraceRows", () => {
	test("classifies both real shapes into their layers, in ledger order", () => {
		const classified = classifyTraceRows(fullStream());
		expect(classified.entries.map((entry) => [entry.ledger_pos, entry.layer])).toEqual([
			[0, "ultrathink"],
			[1, "swarm"],
			[2, "workbook"],
			[3, "ultrathink"],
			[4, "realm"],
			[5, "pstack"],
		]);
		expect(classified.markers).toEqual([{ layer: "swarm", ledger_pos: 6, event_id: expect.any(String), node_id: "node-2" }]);
		expect(classified.envelopeEvents.map((event) => event.seq)).toEqual([1, 2, 3]);
		expect(classified.refusedTransitions).toBe(0);
		expect(classified.unclassified).toEqual([]);
	});

	test("entries carry their native seq and seq space, never merged", () => {
		const classified = classifyTraceRows(fullStream());
		const envelopeEntry = classified.entries[0];
		const f1Entry = classified.entries[1];
		expect(envelopeEntry?.seq).toBe(1);
		expect(envelopeEntry?.seq_space).toBe("envelope");
		expect(envelopeEntry?.phase).toBe("plan");
		expect(f1Entry?.seq).toBe(3);
		expect(f1Entry?.seq_space).toBe("f1:swarm.lifecycle");
		expect(f1Entry?.table).toBe("swarm.lifecycle");
		expect(f1Entry?.node_id).toBe("node-1");
	});

	test("an unknown-table F1 event is unclassified and named, never forced into a layer", () => {
		const classified = classifyTraceRows([row(f1("other.thing")), row(f1("other.thing")), row(f1("acme.custom"))]);
		expect(classified.entries).toEqual([]);
		expect(classified.unclassified).toEqual([
			{ table: "acme.custom", count: 1 },
			{ table: "other.thing", count: 2 },
		]);
	});

	test("a refused envelope row is counted, not thrown; other actions are ignored", () => {
		const classified = classifyTraceRows([
			row({ action: "loop.transition", junk: true }),
			row({ action: "loop.htil.ask", question_id: "q-1" }),
			row({ swarm_type: "task.transition", correlation_id: "run-1", msg_id: "m-1" }),
		]);
		expect(classified.refusedTransitions).toBe(1);
		expect(classified.entries).toEqual([]);
		expect(classified.markers).toEqual([]);
	});
});

describe("graph_trace", () => {
	test("assembles all five layers for the fixture graph, grouped by node", () => {
		const answer = graphTrace(fakeDeps(), fixtureGraph(), fullStream(), { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		expect(answer.graph_id).toBe(GRAPH_ID);
		expect(answer.layers.map((layer) => [layer.layer, layer.presence])).toEqual([
			["ultrathink", "present"],
			["swarm", "present"],
			["workbook", "present"],
			["realm", "present"],
			["pstack", "present"],
		]);
		const node1 = answer.nodes.find((node) => node.node_id === "node-1");
		expect(node1?.entries.map((entry) => entry.layer)).toEqual(["ultrathink", "swarm", "workbook", "ultrathink", "realm"]);
		const node2 = answer.nodes.find((node) => node.node_id === "node-2");
		expect(node2?.layers.find((layer) => layer.layer === "swarm")?.presence).toBe("marker-only");
		expect(node2?.layers.find((layer) => layer.layer === "realm")?.presence).toBe("absent");
		expect(answer.rows).toEqual({ returned: 8, cap: 500, cap_reached: false });
		expect(answer.latency).toEqual({ assembly_ms: 0, budget_ms: 1200, within_budget: true });
	});

	test("an envelope-only graph reports the other layers absent, with reasons", () => {
		const rows = [row(envelope({ seq: 1 }))];
		const answer = graphTrace(fakeDeps(), fixtureGraph(), rows, { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		const byLayer = new Map(answer.layers.map((layer) => [layer.layer, layer]));
		expect(byLayer.get("ultrathink")?.presence).toBe("present");
		expect(byLayer.get("realm")?.presence).toBe("absent");
		expect(byLayer.get("realm")?.reason).toContain("host-carried");
		expect(byLayer.get("swarm")?.presence).toBe("absent");
		expect(byLayer.get("workbook")?.presence).toBe("absent");
		expect(byLayer.get("pstack")?.presence).toBe("absent");
	});

	test("a marker-only swarm layer says so, with the tee reason", () => {
		const rows = [row({ swarm_type: "loop.transition", correlation_id: "run-1", msg_id: "m-1" }, { node_id: "node-1" })];
		const answer = graphTrace(fakeDeps(), fixtureGraph(), rows, { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		const swarm = answer.layers.find((layer) => layer.layer === "swarm");
		expect(swarm?.presence).toBe("marker-only");
		expect(swarm?.markers).toBe(1);
		expect(swarm?.reason).toContain("tee");
	});

	test("the row cap is reported when reached, never a silent partial trace", () => {
		const rows = [row(envelope({ seq: 1 })), row(envelope({ seq: 2 }))];
		const answer = graphTrace(fakeDeps(), fixtureGraph(), rows, { nowMs: NOW_MS, rowCap: 2, clock: fixedClock });
		expect(answer.rows).toEqual({ returned: 2, cap: 2, cap_reached: true });
	});

	test("drift comes from the shared computation: a lagging projection reads stale", () => {
		const rows = [
			row(envelope({ seq: 1, from_state: "backlog", to_state: "ready" })),
			row(envelope({ seq: 2, from_state: "ready", to_state: "running" })),
		];
		// A projection that has only folded seq 1: the stored view, watermark 1.
		const laggingDeps: LoopGraphDeps = {
			projectLoopTransitions: (_events, prior) => ({ graph: prior ?? fixtureGraph(), projectedThroughSeq: 1 }),
			frontier: () => [],
			graphHealth: () => ({}),
		};
		const answer = graphTrace(laggingDeps, fixtureGraph(), rows, { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		expect(answer.drift).toEqual({ stale: true, projectedThroughSeq: 1, fsmSeq: 2, lagMs: 50_400_000 });
		// The same inputs through the folding projector read fresh.
		const fresh = graphTrace(fakeDeps(), fixtureGraph(), rows, { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		expect(fresh.drift.stale).toBe(false);
		expect(fresh.drift.fsmSeq).toBe(2);
	});
});

describe("graph_node_trace", () => {
	test("returns only the node's entries, with its absent layers marked", () => {
		const answer = graphNodeTrace(fakeDeps(), fixtureGraph(), fullStream(), "node-2", { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		expect(answer.entries.map((entry) => entry.layer)).toEqual(["pstack"]);
		const byLayer = new Map(answer.layers.map((layer) => [layer.layer, layer.presence]));
		expect(byLayer.get("pstack")).toBe("present");
		expect(byLayer.get("swarm")).toBe("marker-only");
		expect(byLayer.get("realm")).toBe("absent");
		expect(byLayer.get("ultrathink")).toBe("absent");
	});

	test("every layer name is one of the canonical five", () => {
		const answer = graphNodeTrace(fakeDeps(), fixtureGraph(), [], "node-1", { nowMs: NOW_MS, rowCap: 500, clock: fixedClock });
		expect(answer.layers.map((layer) => layer.layer)).toEqual([...TRACE_LAYERS]);
		expect(answer.layers.every((layer) => layer.presence === "absent")).toBe(true);
	});
});

describe("registration", () => {
	test("the two trace tools register in mcp.ts", () => {
		const source = readFileSync(new URL("./mcp.ts", import.meta.url), "utf8");
		for (const name of ["graph_trace", "graph_node_trace"]) {
			expect(source).toContain(`registerTool(\n\t\t"${name}"`);
		}
		expect(source).toContain("loopRowsFor");
	});
});
