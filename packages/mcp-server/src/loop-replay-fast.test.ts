/**
 * loop-replay-fast: snapshot-accelerated replay.
 *
 * Pinned here: taking a snapshot at seq k and replaying only the tail after
 * k equals a full replay of the whole stream — on clean, gapped and
 * duplicate-seq streams; a snapshot is a frozen deep copy (mutating the
 * source state or a state replayed from it never corrupts it); and an empty
 * tail returns an independent copy of the snapshot.
 */
import { describe, expect, test } from "bun:test";
import { briefReplayFindings, replayFromSnapshot, takeSnapshot } from "./loop-replay-fast.ts";
import { replayGraph, scheduledReplayFindings, type ReplayEvent } from "./loop-replay.ts";

function event(seq: number, nodeId: string, toState: string, inferred = false): ReplayEvent {
	return { seq, nodeId, toState, inferred };
}

/** Snapshot at seq k (replay of the <= k prefix) plus the > k tail. */
function snapshotAt(events: ReadonlyArray<ReplayEvent>, k: number) {
	const prefix = events.filter((e) => e.seq <= k);
	const tail = events.filter((e) => e.seq > k);
	return { snapshot: takeSnapshot(replayGraph(prefix)), tail };
}

const clean = [event(0, "a", "discuss"), event(1, "a", "plan"), event(2, "b", "execute"), event(3, "a", "verify")];
const gapped = [event(0, "a", "discuss"), event(1, "a", "plan"), event(3, "a", "ship"), event(4, "b", "execute")];
const duplicated = [
	event(0, "a", "plan"),
	event(0, "a", "execute"), // duplicate seq: loses to the first copy.
	event(1, "a", "verify"),
	event(2, "b", "execute"),
	event(2, "b", "boom"), // duplicate seq: loses.
	event(3, "b", "ship"),
];

describe("snapshot + tail equals full replay", () => {
	test("clean stream, every split point", () => {
		for (const k of [-1, 0, 1, 2, 3]) {
			const { snapshot, tail } = snapshotAt(clean, k);
			expect(replayFromSnapshot(snapshot, tail)).toEqual(replayGraph(clean));
		}
	});

	test("gapped stream, gap falls in the tail", () => {
		for (const k of [-1, 0, 1, 2]) {
			const { snapshot, tail } = snapshotAt(gapped, k);
			expect(replayFromSnapshot(snapshot, tail)).toEqual(replayGraph(gapped));
		}
		// Splitting past the end replays the full gapped stream (gap and all).
		const { snapshot, tail } = snapshotAt(gapped, 4);
		expect(replayFromSnapshot(snapshot, tail)).toEqual(replayGraph(gapped));
	});

	test("duplicate-seq stream, every split point", () => {
		for (const k of [-1, 0, 1, 2, 3]) {
			const { snapshot, tail } = snapshotAt(duplicated, k);
			expect(replayFromSnapshot(snapshot, tail)).toEqual(replayGraph(duplicated));
		}
	});

	test("unordered tail folds in seq order with first-wins duplicates", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "discuss")]));
		const replayed = replayFromSnapshot(snapshot, [event(2, "b", "execute"), event(1, "a", "plan"), event(1, "a", "boom")]);
		expect(replayed).toEqual({ nodeState: { a: "plan", b: "execute" }, lastSeq: 2, gaps: [], eventsApplied: 3 });
	});

	test("state past a gap in the tail is never applied", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "discuss"), event(1, "a", "plan")]));
		const replayed = replayFromSnapshot(snapshot, [event(3, "a", "ship"), event(4, "b", "execute")]);
		expect(replayed).toEqual({ nodeState: { a: "plan" }, lastSeq: 1, gaps: [2], eventsApplied: 2 });
		expect(replayed.nodeState.b).toBeUndefined();
	});

	test("tail events already applied before the snapshot are skipped", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "plan"), event(1, "a", "verify")]));
		// A re-sent prefix event must not overwrite snapshot state or gaps.
		const replayed = replayFromSnapshot(snapshot, [event(0, "a", "boom"), event(1, "a", "boom")]);
		expect(replayed).toEqual(replayGraph([event(0, "a", "plan"), event(1, "a", "verify")]));
	});
});

describe("snapshot immutability", () => {
	test("mutating the source state after takeSnapshot does not corrupt it", () => {
		const state = replayGraph([event(0, "a", "plan"), event(1, "b", "execute")]);
		const snapshot = takeSnapshot(state);
		state.nodeState.a = "corrupted";
		state.nodeState.c = "corrupted";
		state.gaps.push(99);
		expect(snapshot).toEqual({ nodeState: { a: "plan", b: "execute" }, lastSeq: 1, gaps: [] });
	});

	test("mutating a state replayed from a snapshot does not corrupt the snapshot", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "plan")]));
		const replayed = replayFromSnapshot(snapshot, [event(1, "a", "verify")]);
		replayed.nodeState.a = "corrupted";
		replayed.nodeState.c = "corrupted";
		replayed.gaps.push(99);
		expect(snapshot).toEqual({ nodeState: { a: "plan" }, lastSeq: 0, gaps: [] });
		// Replaying again from the same snapshot is unaffected.
		expect(replayFromSnapshot(snapshot, [event(1, "a", "verify")])).toEqual({
			nodeState: { a: "verify" },
			lastSeq: 1,
			gaps: [],
			eventsApplied: 2,
		});
	});

	test("the snapshot and its nested copies are frozen", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "plan")]));
		expect(Object.isFrozen(snapshot)).toBe(true);
		expect(Object.isFrozen(snapshot.nodeState)).toBe(true);
		expect(Object.isFrozen(snapshot.gaps)).toBe(true);
	});

	test("replayFromSnapshot does not mutate the snapshot", () => {
		const snapshot = takeSnapshot(replayGraph([event(0, "a", "plan")]));
		replayFromSnapshot(snapshot, [event(2, "b", "execute")]);
		expect(snapshot).toEqual({ nodeState: { a: "plan" }, lastSeq: 0, gaps: [] });
	});
});

describe("empty tail", () => {
	test("returns an independent copy of the snapshot", () => {
		const snapshot = takeSnapshot(replayGraph(gapped));
		const copy = replayFromSnapshot(snapshot, []);
		expect(copy).toEqual({ nodeState: { a: "plan" }, lastSeq: 1, gaps: [2], eventsApplied: 2 });
		expect(copy.nodeState).not.toBe(snapshot.nodeState);
		expect(copy.gaps).not.toBe(snapshot.gaps);
		// Mutating the copy leaves the snapshot alone.
		copy.nodeState.a = "corrupted";
		copy.gaps.push(99);
		expect(snapshot).toEqual({ nodeState: { a: "plan" }, lastSeq: 1, gaps: [2] });
	});

	test("an empty snapshot with an empty tail replays to nothing", () => {
		const snapshot = takeSnapshot(replayGraph([]));
		expect(replayFromSnapshot(snapshot, [])).toEqual({ nodeState: {}, lastSeq: -1, gaps: [], eventsApplied: 0 });
	});
});

describe("brief replay findings (S8 8.3)", () => {
	const graphId = "graph-fixture-1";
	const fixtureEvents = [event(0, "a", "discuss"), event(1, "a", "plan"), event(2, "b", "execute")];

	test("the fast (brief) and scheduled replay produce the same finding shape for the same discrepancy", () => {
		const truth = { a: "plan", b: "verify" };
		const { snapshot, tail } = snapshotAt(fixtureEvents, 1);
		const fast = briefReplayFindings(graphId, snapshot, tail, truth);
		const scheduled = scheduledReplayFindings(graphId, fixtureEvents, truth);
		expect(fast).toEqual(scheduled);
		expect(fast).toEqual([{ graphId, nodeId: "b", severity: 1, cause: 'replayed state "execute" does not match truth "verify"' }]);
	});

	test("a clean fixture files no finding on the fast path", () => {
		const { snapshot, tail } = snapshotAt(fixtureEvents, 1);
		expect(briefReplayFindings(graphId, snapshot, tail, { a: "plan", b: "execute" })).toEqual([]);
	});
});
