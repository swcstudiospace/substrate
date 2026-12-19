import { describe, expect, test } from "bun:test";
import type { LoopTransition } from "./loop-graph.ts";
import { assembleAsOf, diffStates, eventsInCut, parseCut, stateAsOf } from "./loop-state-as-of.ts";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
let key = 0;
function tr(node: string, seq: number, from: string, to: string, ts: string, phase = "execute"): LoopTransition {
	key += 1;
	return { graph_id: "g1", node_id: node, from_state: from, to_state: to, phase, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `k${key}`, wall_ts: ts, seq, schema_version: "1", inferred: false } as LoopTransition;
}
const events = [
	tr("A", 1, "new", "running", "2026-12-19T01:00:00.000Z"),
	tr("B", 2, "new", "running", "2026-12-19T02:00:00.000Z"),
	tr("A", 3, "running", "verifying", "2026-12-19T03:00:00.000Z", "verify"),
	tr("A", 4, "verifying", "done", "2026-12-19T04:00:00.000Z", "verify"),
	tr("B", 5, "running", "done", "2026-12-19T05:00:00.000Z"),
];

describe("parseCut", () => {
	test("exactly one of as_of or as_of_seq; an ISO instant not in the future; a non-negative integer", () => {
		expect(parseCut({ as_of: "2026-12-19T03:30:00Z" }, NOW)).toMatchObject({ ok: true, value: { basis: "ts", value: "2026-12-19T03:30:00.000Z" } });
		expect(parseCut({ as_of_seq: 3 }, NOW)).toEqual({ ok: true, value: { basis: "seq", value: 3 } });
		for (const bad of [{}, { as_of: "2026-12-19T03:30:00Z", as_of_seq: 3 }, { as_of: "yesterday" }, { as_of: "2027-01-01T00:00:00Z" }, { as_of_seq: -1 }, { as_of_seq: 1.5 }, { as_of_seq: "3" }]) {
			expect(parseCut(bad, NOW).ok).toBe(false);
		}
	});
});

describe("state as of a cut", () => {
	test("a seq cut folds exactly the transitions up to it", () => {
		const at = stateAsOf(events, { basis: "seq", value: 3 });
		expect(at.nodes).toEqual([{ node_id: "A", state: "verifying", phase: "verify" }, { node_id: "B", state: "running", phase: "execute" }]);
		expect(at.through_seq).toBe(3);
		expect(at.events_in_cut).toBe(3);
	});
	test("a timestamp cut is inclusive and ignores events with an unreadable time", () => {
		const bad = tr("C", 6, "new", "running", "not-a-time");
		const cut = parseCut({ as_of: "2026-12-19T04:00:00Z" }, NOW);
		if (!cut.ok) throw new Error("cut");
		expect(eventsInCut([...events, bad], cut.value).map((event) => event.seq)).toEqual([1, 2, 3, 4]);
		expect(stateAsOf(events, cut.value).nodes.find((node) => node.node_id === "A")?.state).toBe("done");
	});
	test("a cut before the first event is empty, and the state does not depend on input order", () => {
		expect(stateAsOf(events, { basis: "seq", value: 0 })).toEqual({ nodes: [], through_seq: null, events_in_cut: 0 });
		expect(stateAsOf([...events].reverse(), { basis: "seq", value: 3 })).toEqual(stateAsOf(events, { basis: "seq", value: 3 }));
	});
});

describe("diffStates", () => {
	test("names each node whose state changed, with null for a node absent on one side", () => {
		const a = stateAsOf(events, { basis: "seq", value: 2 }).nodes;
		const b = stateAsOf(events, { basis: "seq", value: 5 }).nodes;
		expect(diffStates(a, b)).toEqual([{ node_id: "A", from: "running", to: "done" }, { node_id: "B", from: "running", to: "done" }]);
		expect(diffStates([], a)).toEqual([{ node_id: "A", from: null, to: "running" }, { node_id: "B", from: null, to: "running" }]);
		expect(diffStates(b, b)).toEqual([]);
	});
});

describe("assembleAsOf", () => {
	test("answers the cut with its basis, and a diff from compare_to", () => {
		const reply = assembleAsOf("g1", events, false, { as_of_seq: 5, compare_to: { as_of_seq: 2 } }, NOW);
		expect(reply).toMatchObject({ ok: true, body: { graph_id: "g1", cut: { basis: "seq", value: 5, through_seq: 5 }, diff: { from: { basis: "seq", value: 2 } } } });
		const changes = reply.ok ? (reply.body.diff as { changes: unknown[] }).changes : [];
		expect(changes).toHaveLength(2);
	});
	test("an invalid cut or compare_to is refused typed; a truncated fetch is unavailable, never answered from a partial window", () => {
		expect(assembleAsOf("g1", events, false, {}, NOW)).toMatchObject({ ok: false, error: "as-of-invalid" });
		expect(assembleAsOf("g1", events, false, { as_of_seq: 1, compare_to: { as_of: "nope" } }, NOW)).toMatchObject({ ok: false, error: "as-of-invalid" });
		expect(assembleAsOf("g1", events, true, { as_of_seq: 1 }, NOW)).toMatchObject({ ok: false, error: "as-of-unavailable" });
	});
});
