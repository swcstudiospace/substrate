import { describe, expect, test } from "bun:test";
import { checkCheckpoint, digestOfState, loopReplayFromEnv, type ReplayInput, replayTrace } from "./loop-replay-trace.ts";

let n = 0;
const ev = (seq: number, node: string, from: string, to: string, over: Partial<ReplayInput> = {}): ReplayInput => ({ event_id: `evt_${++n}`, seq, node_id: node, phase: "execute", from_state: from, to_state: to, actor: "agent", wall_ts: `2026-12-20T00:00:${String(seq).padStart(2, "0")}.000Z`, evidence_refs: [], ...over });
const CLEAN = [ev(1, "p1", "PHASE_QUEUED", "PHASE_DISCUSSED"), ev(2, "p1", "PHASE_DISCUSSED", "PHASE_PLANNED"), ev(3, "p2", "PHASE_QUEUED", "PHASE_BLOCKED"), ev(4, "p1", "PHASE_PLANNED", "PHASE_EXECUTING")];

describe("replayTrace", () => {
	test("a clean stream replays step for step with the state it produced and a digest", () => {
		const replay = replayTrace(CLEAN);
		expect(replay.clean).toBe(true);
		expect(replay.steps.map((s) => [s.seq, s.node_id, s.to_state, s.continuity, s.legal])).toEqual([[1, "p1", "PHASE_DISCUSSED", "first-seen", true], [2, "p1", "PHASE_PLANNED", "ok", true], [3, "p2", "PHASE_BLOCKED", "first-seen", true], [4, "p1", "PHASE_EXECUTING", "ok", true]]);
		expect(replay.state).toEqual([{ node_id: "p1", state: "PHASE_EXECUTING" }, { node_id: "p2", state: "PHASE_BLOCKED" }]);
		expect(replay).toMatchObject({ first_seq: 1, through_seq: 4, digest: digestOfState({ p1: "PHASE_EXECUTING", p2: "PHASE_BLOCKED" }) });
		expect(replay.steps.at(-1)?.state_digest).toBe(replay.digest);
	});

	test("determinism: the same events in any input order, replayed any number of times, give the same steps and digest", () => {
		const a = replayTrace(CLEAN);
		const b = replayTrace([...CLEAN].reverse());
		const c = replayTrace(CLEAN);
		expect(b).toEqual(a);
		expect(c).toEqual(a);
		expect(a.steps.map((s) => s.state_digest)).toEqual(b.steps.map((s) => s.state_digest));
		expect(replayTrace(CLEAN.slice(0, 3)).digest).not.toBe(a.digest);
	});

	test("a seq gap is a finding, steps after it are still shown, and the stream is not clean", () => {
		const replay = replayTrace([CLEAN[0] as ReplayInput, ev(4, "p2", "PHASE_QUEUED", "PHASE_BLOCKED")]);
		expect(replay.clean).toBe(false);
		expect(replay.findings).toEqual([{ kind: "gap", seq: 2, node_id: null, detail: "seq 2 to 3 missing before seq 4" }]);
		expect(replay.steps).toHaveLength(2);
	});

	test("a duplicate seq keeps the first and is a finding", () => {
		const dup = ev(2, "p1", "PHASE_DISCUSSED", "PHASE_BLOCKED");
		const replay = replayTrace([CLEAN[0] as ReplayInput, CLEAN[1] as ReplayInput, dup]);
		expect(replay.steps).toHaveLength(2);
		expect(replay.findings).toEqual([{ kind: "duplicate", seq: 2, node_id: "p1", detail: "seq 2 appears more than once; the first was applied" }]);
	});

	test("a step whose from_state is not where the node was is a from-mismatch; an illegal transition is flagged; an unknown vocabulary is neither legal nor illegal", () => {
		const replay = replayTrace([ev(1, "p1", "PHASE_QUEUED", "PHASE_DISCUSSED"), ev(2, "p1", "PHASE_PLANNED", "PHASE_EXECUTING"), ev(3, "p1", "PHASE_EXECUTING", "PHASE_AUDITED"), ev(4, "x", "new", "running")]);
		expect(replay.steps.map((s) => [s.continuity, s.legal])).toEqual([["first-seen", true], ["from-mismatch", true], ["ok", false], ["first-seen", null]]);
		expect(replay.findings.map((f) => f.kind)).toEqual(["from-mismatch", "illegal"]);
	});

	test("throughSeq replays the loop as of that step", () => {
		const as = replayTrace(CLEAN, { throughSeq: 2 });
		expect(as).toMatchObject({ through_seq: 2, state: [{ node_id: "p1", state: "PHASE_PLANNED" }] });
	});

	test("no events is an empty clean replay", () => {
		expect(replayTrace([])).toMatchObject({ steps: [], first_seq: null, through_seq: null, clean: true, digest: digestOfState({}) });
	});
});

describe("checkCheckpoint", () => {
	test("a checkpoint equal to the replay at its cursor matches; one that disagrees names the nodes", () => {
		expect(checkCheckpoint(CLEAN, { state: { p1: "PHASE_PLANNED" }, cursor: 2 })).toEqual({ through_seq: 2, matches: true, differing: [] });
		const bad = checkCheckpoint(CLEAN, { state: { p1: "PHASE_EXECUTING", ghost: "PHASE_QUEUED" }, cursor: 2 });
		expect(bad.matches).toBe(false);
		expect(bad.differing).toEqual([{ node_id: "ghost", replayed: null, checkpoint: "PHASE_QUEUED" }, { node_id: "p1", replayed: "PHASE_PLANNED", checkpoint: "PHASE_EXECUTING" }]);
	});
});

describe("settings", () => {
	test("on for 1, true, yes or on; anything else is off", () => {
		expect(loopReplayFromEnv(" ON ")).toBe(true);
		expect(loopReplayFromEnv("1")).toBe(true);
		expect(loopReplayFromEnv("enabled")).toBe(false);
		expect(loopReplayFromEnv("2")).toBe(false);
	});
});
