import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { foldGraph, foldNode, GPC_STATE_MAP, type GpcTransition, orderTransitions, transitionFromPayload } from "./machine.ts";

let serial = 0;
function t(seq: number, from: string, to: string, evidence: string[] = []): GpcTransition {
	serial += 1;
	return { key: `idem-${serial}`, graph_id: "g", node_id: "n", from_state: from, to_state: to, actor: "a01", evidence_refs: evidence, wall_ts: new Date(Date.UTC(2026, 11, 23, 0, 0, seq)).toISOString(), seq };
}

const fold = (transitions: GpcTransition[], resolved: string[] = []) => foldNode("g", "n", orderTransitions(transitions), new Set(resolved));
const events = (result: ReturnType<typeof fold>) => result.records.map((record) => record.event);

const LIFECYCLE = () => [t(1, "PHASE_QUEUED", "PHASE_DISCUSSED"), t(2, "PHASE_DISCUSSED", "PHASE_PLANNED"), t(3, "PHASE_PLANNED", "PHASE_EXECUTING"), t(4, "PHASE_EXECUTING", "PHASE_IN_REVIEW"), t(5, "PHASE_IN_REVIEW", "PHASE_MERGED"), t(6, "PHASE_MERGED", "PHASE_AUDITED", ["event:receipt-1"])];

describe("the estate contract", () => {
	test("the state map is the estate contract's, and only the five kernel states exist", async () => {
		const contract = (await Bun.file(join(import.meta.dir, "estate-contract.json")).json()) as { state_map: Record<string, string> };
		expect(GPC_STATE_MAP).toEqual(contract.state_map as typeof GPC_STATE_MAP);
		expect(new Set(Object.values(GPC_STATE_MAP))).toEqual(new Set(["proposed", "active", "gated", "held", "landed"]));
	});
});

describe("foldNode", () => {
	test("a loop lands on a resolved receipt; working moves inside active take no edge", () => {
		const result = fold(LIFECYCLE(), ["event:receipt-1"]);
		expect(result.state).toBe("landed");
		expect(events(result)).toEqual(["ACTIVATE", "LAND"]);
		expect(result.records.at(-1)?.evidence_ref).toBe("event:receipt-1");
		expect(result.refusals).toEqual([]);
	});

	test("a landing whose receipt does not resolve is refused and the node stays active", () => {
		const result = fold(LIFECYCLE());
		expect(result.state).toBe("active");
		expect(result.refusals.map((refusal) => refusal.code)).toEqual(["unresolved-evidence"]);
	});

	test("a hold from a gate returns to the gate, never straight into work", () => {
		const result = fold([t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), t(2, "executing", "human_needed"), t(3, "human_needed", "blocked_hold"), t(4, "blocked_hold", "executing"), t(5, "blocked_hold", "human_needed"), t(6, "human_needed", "verification")]);
		expect(events(result)).toEqual(["ACTIVATE", "GATE", "BLOCK", "RESUME", "GATE_APPROVE"]);
		expect(result.refusals).toMatchObject([{ code: "illegal-transition", from_state: "blocked_hold", to_state: "executing" }]);
		expect(result.state).toBe("active");
	});

	test("a held node remembers where it came from", () => {
		const result = fold([t(1, "PHASE_QUEUED", "PHASE_DISCUSSED"), t(2, "PHASE_DISCUSSED", "PHASE_BLOCKED")]);
		expect(result).toMatchObject({ state: "held", hold_origin: "active" });
	});

	test("rework is a recorded scope reset, never a backward edge", () => {
		const reviewed = fold([t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), t(2, "PHASE_EXECUTING", "PHASE_IN_REVIEW"), t(3, "PHASE_IN_REVIEW", "PHASE_EXECUTING")]);
		expect(events(reviewed)).toEqual(["ACTIVATE", "HOLD", "REPROPOSE", "ACTIVATE"]);
		const gaps = fold([t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), t(2, "verification", "gaps_found"), t(3, "gaps_found", "verification")]);
		expect(events(gaps)).toEqual(["ACTIVATE", "HOLD", "REPROPOSE", "ACTIVATE"]);
		for (const result of [reviewed, gaps]) expect(result.records.filter((record) => record.to_state === "proposed").map((record) => record.event)).toEqual(["REPROPOSE"]);
	});

	test("landed is terminal", () => {
		const result = fold([...LIFECYCLE(), t(7, "PHASE_AUDITED", "PHASE_EXECUTING")], ["event:receipt-1"]);
		expect(result.state).toBe("landed");
		expect(result.refusals).toMatchObject([{ code: "illegal-transition", to_state: "PHASE_EXECUTING" }]);
	});

	test("replayed and reordered delivery fold to the same records", () => {
		const script = LIFECYCLE();
		const shuffled = [...script].reverse().concat(script[2] as GpcTransition, script[0] as GpcTransition);
		expect(fold(shuffled, ["event:receipt-1"])).toEqual(fold(script, ["event:receipt-1"]));
	});

	test("a transition from a state the node is not in, or an unmapped one, is refused and changes nothing", () => {
		const result = fold([t(1, "PHASE_QUEUED", "PHASE_DISCUSSED"), t(2, "PHASE_BLOCKED", "PHASE_EXECUTING"), t(3, "PHASE_DISCUSSED", "done")]);
		expect(result.refusals.map((refusal) => refusal.code)).toEqual(["state-mismatch", "unknown-state"]);
		expect(events(result)).toEqual(["ACTIVATE"]);
	});

	test("record ids are graph-scoped and conflicting duplicate keys surface a refusal", () => {
		const a = t(1, "PHASE_QUEUED", "PHASE_EXECUTING");
		const sameKeyOtherGraph = { ...a, graph_id: "g2" };
		const idG = foldNode("g", "n", [a], new Set()).records[0]?.id;
		const idG2 = foldNode("g2", "n", [sameKeyOtherGraph], new Set()).records[0]?.id;
		expect(idG).not.toBe(idG2);
		const conflict = { ...a, to_state: "PHASE_BLOCKED" };
		const dup = fold([a, conflict]);
		expect(dup.refusals.length).toBeGreaterThan(0);
		expect(fold([a, { ...a }]).refusals).toEqual([]);
	});

	test("a conflicting same-key transition legal after the first is refused, not recorded under colliding ids", () => {
		const a = t(1, "PHASE_QUEUED", "PHASE_EXECUTING");
		const conflict = { ...a, seq: 2, from_state: "PHASE_EXECUTING", to_state: "PHASE_BLOCKED" };
		const result = fold([a, conflict]);
		expect(new Set(result.records.map((record) => record.id)).size).toBe(result.records.length);
		expect(result.refusals).toMatchObject([{ code: "unrecordable" }]);
		expect(result.state).toBe("active");
	});

	test("a fresh held history uses HOLD or BLOCK by its from_state, and a graph_id needing normalization still folds", () => {
		expect(events(fold([t(1, "paused_user_choice", "PHASE_EXECUTING")]))).toEqual(["ACTIVATE", "HOLD", "RESUME"]);
		expect(events(fold([t(1, "held", "PHASE_EXECUTING")]))).toEqual(["ACTIVATE", "HOLD", "RESUME"]);
		expect(events(fold([t(1, "PHASE_BLOCKED", "PHASE_EXECUTING")]))).toEqual(["ACTIVATE", "BLOCK", "RESUME"]);
		const padded = { ...t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), graph_id: " g " };
		const folded = foldNode("g", "n", [padded], new Set());
		expect(folded.refusals).toEqual([]);
		expect(folded.records).toHaveLength(1);
	});

	test("the same key reused across two nodes records distinct node-scoped ids", () => {
		const base = t(1, "PHASE_QUEUED", "PHASE_EXECUTING");
		const folds = foldGraph("g", [{ ...base, node_id: "n1" }, { ...base, node_id: "n2" }], new Set());
		const ids = [...folds.values()].flatMap((fold) => fold.records.map((record) => record.id));
		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(2);
		expect([...folds.values()].every((fold) => fold.records.length === 1 && fold.refusals.length === 0)).toBe(true);
	});

	test("a fractional or unsafe seq is unrecordable, not folded or carried", () => {
		const bad = { ...t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), seq: 1.5 };
		const result = foldNode("g", "n", [bad], new Set());
		expect(result.records).toEqual([]);
		expect(result.refusals).toMatchObject([{ code: "unrecordable" }]);
		expect(transitionFromPayload({ action: "loop.transition", idempotency_key: "k", graph_id: "g", node_id: "n", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", actor: "a", evidence_refs: [], wall_ts: new Date(0).toISOString(), seq: 2 ** 53 })).toBeNull();
	});

	test("a history that starts mid-lifecycle is rebuilt from where it starts", () => {
		const result = fold([t(1, "PHASE_IN_REVIEW", "PHASE_MERGED")]);
		expect(result.state).toBe("active");
		expect(events(result)).toEqual(["ACTIVATE"]);
		expect(result.refusals).toEqual([]);
	});
});
