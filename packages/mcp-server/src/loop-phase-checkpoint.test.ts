import { describe, expect, test } from "bun:test";
import { buildSnapshotNote, LOOP_PHASE_SNAPSHOT_ACTION, parseCheckpointMode, parseSnapshotNote, resumeFrom, SNAPSHOT_MAX_NODES, snapshotSession } from "./loop-phase-checkpoint.ts";
import { stampedTransitions, stateAsOf } from "./loop-state-as-of.ts";

const MAX = { basis: "seq", value: Number.MAX_SAFE_INTEGER } as const;
const row = (node: string, seq: number, from: string, to: string, phase = "execute") => ({ id: `evt_${seq}`, payload: { action: "loop.transition", graph_id: "g1", node_id: node, from_state: from, to_state: to, phase, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `idem-key-${seq}-${node}`, wall_ts: "2026-12-19T00:00:00.000Z", seq, schema_version: "1", inferred: false } });
const events = (rows: unknown[]) => stampedTransitions(rows, null).events;
const ROWS = [row("A", 1, "new", "running"), row("B", 2, "new", "running"), row("A", 3, "running", "verifying", "verify"), row("A", 4, "verifying", "done", "verify"), row("B", 5, "running", "done"), row("C", 6, "new", "running", "plan")];

describe("mode and note", () => {
	test("off unless shadow or enforce", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseCheckpointMode)).toEqual(["off", "off", "shadow", "enforce"]);
	});
	test("the note carries the state of every node, each node's phase and the cursor, under the graph's own snapshot session, and round-trips", () => {
		const folded = stateAsOf(events(ROWS.slice(0, 4)), MAX);
		const note = buildSnapshotNote("g1", folded, "evt_4", "2026-12-19T01:00:00.000Z");
		expect(note).not.toBeNull();
		expect(note?.session_id).toBe(snapshotSession("g1"));
		expect(note?.payload).toMatchObject({ action: LOOP_PHASE_SNAPSHOT_ACTION, snapshot_graph: "g1", through_seq: 4, source_event_id: "evt_4", node_count: 2 });
		expect(note?.payload).not.toHaveProperty("graph_id");
		const parsed = parseSnapshotNote(note?.payload, "g1");
		expect(parsed).toMatchObject({ state: { A: "done", B: "running" }, phases: { A: "verify", B: "execute" }, cursor: 4, captured_at: "2026-12-19T01:00:00.000Z" });
	});
	test("nothing to snapshot, or too many nodes, is null; another graph's, a corrupt or a foreign note is never trusted", () => {
		expect(buildSnapshotNote("g1", { nodes: [], through_seq: null, events_in_cut: 0 }, "e", "2026-12-19T01:00:00.000Z")).toBeNull();
		const many = { nodes: Array.from({ length: SNAPSHOT_MAX_NODES + 1 }, (_, i) => ({ node_id: `n${i}`, state: "running", phase: "execute" })), through_seq: 9, events_in_cut: 9 };
		expect(buildSnapshotNote("g1", many, "e", "2026-12-19T01:00:00.000Z")).toBeNull();
		const note = buildSnapshotNote("g1", stateAsOf(events(ROWS), MAX), "evt_6", "2026-12-19T01:00:00.000Z");
		expect(parseSnapshotNote(note?.payload, "g2")).toBeNull();
		expect(parseSnapshotNote({ ...note?.payload, snapshot: "{" }, "g1")).toBeNull();
		expect(parseSnapshotNote({ ...note?.payload, action: "note" }, "g1")).toBeNull();
		expect(parseSnapshotNote(undefined, "g1")).toBeNull();
	});
});

describe("resume", () => {
	const snapshotAt = (n: number) => {
		const note = buildSnapshotNote("g1", stateAsOf(events(ROWS.slice(0, n)), MAX), `evt_${n}`, "2026-12-19T01:00:00.000Z");
		const parsed = parseSnapshotNote(note?.payload, "g1");
		if (parsed === null) throw new Error("snapshot");
		return parsed;
	};
	test("a snapshot at k plus the tail equals the full fold, whatever k is, and ignores tail events at or before the cursor", () => {
		const full = stateAsOf(events(ROWS), MAX);
		for (const k of [1, 2, 3, 4, 5, 6]) {
			const resumed = resumeFrom(snapshotAt(k), events(ROWS));
			expect(resumed.nodes).toEqual(full.nodes);
			expect(resumed).toMatchObject({ through_seq: 6, applied: 6 - k, complete: true, gap_seqs: [] });
		}
	});
	test("a missing transition number in the tail is reported and makes the state partial; a duplicated number applies once", () => {
		const gappy = resumeFrom(snapshotAt(2), events([ROWS[4], ROWS[5]]));
		expect(gappy).toMatchObject({ complete: false, gap_seqs: [3, 4], applied: 2 });
		const dup = resumeFrom(snapshotAt(4), events([ROWS[4], row("B", 5, "running", "failed")]));
		expect(dup.nodes.find((n) => n.node_id === "B")?.state).toBe("done");
		expect(dup.applied).toBe(1);
	});
	test("an empty tail is the snapshot itself", () => {
		const resumed = resumeFrom(snapshotAt(4), []);
		expect(resumed).toMatchObject({ through_seq: 4, applied: 0, complete: true });
		expect(resumed.nodes).toEqual(stateAsOf(events(ROWS.slice(0, 4)), MAX).nodes);
	});
});
