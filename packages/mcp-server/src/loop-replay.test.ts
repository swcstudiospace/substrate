/**
 * loop-replay: replay reconstructs state from recorded transition events alone,
 * and diffs cleanly against the FSM truth it was recorded from.
 *
 * Pinned here: a clean replay matches truth (diff empty); a planted
 * discrepancy reports exactly that node; a duplicate seq is idempotent
 * (first wins); a gapped stream lists the gaps and applies only the
 * contiguous prefix (no torn, invented state); and the anchor check counts
 * unverified batches.
 */
import { describe, expect, test } from "bun:test";
import { diffReplay, replayAnchorCheck, replayGraph, replayFindings, scheduledReplayFindings, type ReplayEvent } from "./loop-replay.ts";

function event(seq: number, nodeId: string, toState: string, inferred = false): ReplayEvent {
	return { seq, nodeId, toState, inferred };
}

describe("replayGraph", () => {
	test("a clean replay folds in seq order and matches truth", () => {
		const replayed = replayGraph([event(2, "b", "execute"), event(0, "a", "discuss"), event(1, "a", "plan")]);
		expect(replayed.nodeState).toEqual({ a: "plan", b: "execute" });
		expect(replayed.lastSeq).toBe(2);
		expect(replayed.gaps).toEqual([]);
		expect(replayed.eventsApplied).toBe(3);
		expect(diffReplay(replayed, { a: "plan", b: "execute" })).toEqual([]);
	});

	test("an empty stream replays to nothing", () => {
		const replayed = replayGraph([]);
		expect(replayed).toEqual({ nodeState: {}, lastSeq: -1, gaps: [], eventsApplied: 0 });
		expect(diffReplay(replayed, {})).toEqual([]);
	});

	test("a duplicate seq is idempotent: first wins, counted once", () => {
		const replayed = replayGraph([event(0, "a", "plan"), event(0, "a", "execute"), event(1, "a", "verify")]);
		expect(replayed.nodeState).toEqual({ a: "verify" });
		expect(replayed.eventsApplied).toBe(2);
		expect(replayed.gaps).toEqual([]);
	});

	test("a duplicate seq does not overwrite the first event's state", () => {
		const replayed = replayGraph([event(0, "a", "plan"), event(0, "a", "execute")]);
		expect(replayed.nodeState).toEqual({ a: "plan" });
		expect(replayed.eventsApplied).toBe(1);
	});

	test("a gapped stream lists the gaps and applies only the prefix", () => {
		const replayed = replayGraph([event(0, "a", "discuss"), event(1, "a", "plan"), event(3, "a", "ship"), event(4, "b", "execute")]);
		expect(replayed.gaps).toEqual([2]);
		expect(replayed.nodeState).toEqual({ a: "plan" });
		expect(replayed.lastSeq).toBe(1);
		expect(replayed.eventsApplied).toBe(2);
		// The node whose transition is missing past the gap is never invented.
		expect(replayed.nodeState.b).toBeUndefined();
	});

	test("a stream missing seq 0 applies no prefix at all", () => {
		const replayed = replayGraph([event(1, "a", "plan"), event(2, "a", "execute")]);
		expect(replayed.gaps).toEqual([0]);
		expect(replayed.nodeState).toEqual({});
		expect(replayed.lastSeq).toBe(-1);
		expect(replayed.eventsApplied).toBe(0);
	});
});

describe("diffReplay", () => {
	test("a planted discrepancy reports exactly that node", () => {
		const replayed = replayGraph([event(0, "a", "plan"), event(1, "b", "execute")]);
		expect(diffReplay(replayed, { a: "plan", b: "verify" })).toEqual([{ nodeId: "b", replayed: "execute", truth: "verify" }]);
	});

	test("a node truth knows but replay does not, and vice versa, are reported", () => {
		const replayed = replayGraph([event(0, "a", "plan")]);
		expect(diffReplay(replayed, { a: "plan", b: "execute" })).toEqual([{ nodeId: "b", replayed: undefined, truth: "execute" }]);
		expect(diffReplay(replayed, {})).toEqual([{ nodeId: "a", replayed: "plan", truth: undefined }]);
	});
});

describe("replayAnchorCheck", () => {
	test("counts unverified batches", () => {
		expect(replayAnchorCheck([{ rootHex: "aa", verified: true }, { rootHex: "bb", verified: false }, { rootHex: "cc", verified: false }])).toEqual({ unverified: 2 });
		expect(replayAnchorCheck([{ rootHex: "aa", verified: true }])).toEqual({ unverified: 0 });
		expect(replayAnchorCheck([])).toEqual({ unverified: 0 });
	});
});

describe("replay findings (S8 8.3 nightly replay)", () => {
	const graphId = "graph-fixture-1";
	const fixtureEvents = [event(0, "a", "discuss"), event(1, "a", "plan"), event(2, "b", "execute")];

	test("a planted discrepancy files exactly one severity-one finding with graph/node identity", () => {
		const findings = scheduledReplayFindings(graphId, fixtureEvents, { a: "plan", b: "verify" });
		expect(findings).toHaveLength(1);
		expect(findings).toEqual([{ graphId, nodeId: "b", severity: 1, cause: 'replayed state "execute" does not match truth "verify"' }]);
	});

	test("a clean fixture files no finding", () => {
		expect(scheduledReplayFindings(graphId, fixtureEvents, { a: "plan", b: "execute" })).toEqual([]);
	});

	test("replayFindings files one finding per diff, sorted by nodeId", () => {
		expect(replayFindings(graphId, replayGraph(fixtureEvents), { a: "discuss", b: "verify" })).toEqual([
			{ graphId, nodeId: "a", severity: 1, cause: 'replayed state "plan" does not match truth "discuss"' },
			{ graphId, nodeId: "b", severity: 1, cause: 'replayed state "execute" does not match truth "verify"' },
		]);
	});
});
