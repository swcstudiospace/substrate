import { describe, expect, test } from "bun:test";
import { VERDICT_RECORD_ACTION, VERDICT_SESSION } from "../../../verdict-graph.ts";
import { blockerHolds, planningBlockerRefusal } from "./blockers.ts";
import { verdictFindings } from "./findings.ts";
import { planningReceiptRefusal, receiptPolicies } from "./policy.ts";
import { agent, operator, world } from "./testkit.ts";

const HOLD = "CF-PLANNING-12";
const FIND = "CF-PLANNING-13";
const POLICY = "CF-PLANNING-14";
const reviewer = agent("claude-code");
const fixer = agent("codex");

function setup() {
	const w = world([blockerHolds, verdictFindings, receiptPolicies]);
	w.setGraph("g", { nodes: { n: "started" } });
	const context = {
		deps: { substrate: w.substrate, config: { verdicts: false }, now: w.now, ledger: async (filter: { graph_id?: string; action?: string }) => w.ledger.filter((event) => (filter.graph_id === undefined || event.graph_id === filter.graph_id) && (filter.action === undefined || event.action === filter.action)).reverse() },
		features: w.h.features,
		lock: w.h.lock,
	} as unknown as Parameters<typeof planningBlockerRefusal>[0];
	const finding = (ref: string, graphId: string | null = "g") => w.h.create(reviewer, FIND, { node_kind: "finding", ref, graph_id: graphId, severity: "high", summary: "broken thing" });
	const fix = (ref: string, target: string) => w.h.create(fixer, FIND, { node_kind: "fix", ref, fixes: [target] });
	const review = (ref: string, target: string) => w.h.create(reviewer, FIND, { node_kind: "rereview", ref, of: [target], outcome: "resolved" });
	const land = () => planningBlockerRefusal(context, { graphId: "g", nodeId: "n" }, "enforce");
	const status = async (ref: string) => (await w.h.features.get(FIND, ref))?.state;
	return { w, context, finding, fix, review, land, status };
}

describe(HOLD, () => {
	test("Given an open high finding, when a landing transition is emitted under enforce, then it is refused naming the finding.", async () => {
		const { finding, land } = setup();
		await finding("F1");
		expect(await land()).toContain("F1");
	});

	test("Given the finding is verified by re-review, when the landing is retried, then it is accepted.", async () => {
		const { finding, fix, review, land, w } = setup();
		await finding("F1");
		expect(await land()).not.toBeNull();
		await fix("X1", "F1");
		await review("R1", "F1");
		expect(await land()).toBeNull();
		expect((await w.h.features.get(HOLD, "g|n"))?.state).toBe("clear");
	});

	test("Given a finding is recorded concurrently with a landing, then either the landing is refused or the hold records the late finding.", async () => {
		const { finding, land, w } = setup();
		const [refusal] = await Promise.all([land(), finding("F9")]);
		const hold = await w.h.features.get<{ findingRefs: string[] }>(HOLD, "g|n");
		expect(refusal !== null || (hold?.state === "blocking" && hold.data.findingRefs.includes("F9"))).toBe(true);
	});
});

describe(FIND, () => {
	test("Given more records than the old cap, when a new finding is recorded and traced, then both succeed.", async () => {
		const { finding, w } = setup();
		for (let index = 0; index < 510; index += 1) await finding(`old-${index}`, null);
		expect((await finding("new", null)).ok).toBe(true);
		const reply = await w.h.query(reviewer, FIND, "trace", { ref: "new" });
		expect(reply.ok && reply.result).toMatchObject({ found: true, nodes: [{ ref: "new" }] });
	});

	test("Given the import is interrupted, when it resumes, then no finding is duplicated or downgraded.", async () => {
		const { w, status } = setup();
		const note = (payload: Record<string, unknown>, writer: "claude-code" | "omp" = "claude-code") => {
			w.advance(1);
			w.record(VERDICT_RECORD_ACTION, { session_id: VERDICT_SESSION, payload, writer });
		};
		note({ node_kind: "finding", ref: "F1", severity: "high", summary: "broken thing" });
		note({ node_kind: "fix", ref: "X1", targets: ["F1"] });
		await w.h.sweep();
		expect(await status("F1")).toBe("fixed");
		note({ node_kind: "rereview", ref: "R1", targets: ["F1"], outcome: "resolved" }, "omp");
		await w.h.sweep();
		await w.h.sweep();
		expect(await status("F1")).toBe("verified");
		expect((await w.h.features.list(FIND)).length).toBe(3);
	});

	test("Given two fixes for one finding arrive together, then both are linked and the status moves once.", async () => {
		const { finding, fix, w } = setup();
		await finding("F1", null);
		await Promise.all([fix("X1", "F1"), fix("X2", "F1")]);
		expect((await w.h.features.get(FIND, "F1"))?.version).toBe(2);
		const reply = await w.h.query(reviewer, FIND, "trace", { ref: "F1" });
		expect(reply.ok && (reply.result as { edges: unknown[] }).edges.length).toBe(2);
	});
});

describe(POLICY, () => {
	async function enforced() {
		const s = setup();
		const made = await s.w.h.create(reviewer, POLICY, { graphId: "g", acceptedActions: ["verification.passed"] });
		if (!made.ok) throw new Error(made.error);
		await s.w.h.act(fixer, POLICY, made.record.key, "approve");
		const on = await s.w.h.act(operator("cursor"), POLICY, made.record.key, "enforce");
		if (!on.ok) throw new Error(on.error);
		const judge = (eventId: string) => planningReceiptRefusal(s.context, { graphId: "g", nodeId: "n", evidenceRefs: [`event:${eventId}`], surface: "claude-code" }, "enforce");
		return { ...s, judge };
	}

	test("Given a policy requiring a passed verification event from another surface, when a landing cites a note, then it is refused with the rule.", async () => {
		const { w, judge } = await enforced();
		const note = w.record("note.added", { graph_id: "g", writer: "omp" });
		expect(await judge(note.id)).toContain("verification.passed");
	});

	test("Given a qualifying receipt, then the landing is accepted.", async () => {
		const { w, judge } = await enforced();
		const receipt = w.record("verification.passed", { graph_id: "g", writer: "omp" });
		expect(await judge(receipt.id)).toBeNull();
	});

	test("Given the policy is edited while a landing is judged, then the landing is judged by one whole revision.", async () => {
		const { w, judge } = await enforced();
		const receipt = w.record("verification.passed", { graph_id: "g", writer: "omp" });
		const edit = async () => {
			const made = await w.h.create(reviewer, POLICY, { graphId: "g", acceptedActions: ["something.else"] });
			if (made.ok) await w.h.act(fixer, POLICY, made.record.key, "approve");
		};
		const [refusal] = await Promise.all([judge(receipt.id), edit()]);
		expect(refusal).toBeNull();
	});
});
