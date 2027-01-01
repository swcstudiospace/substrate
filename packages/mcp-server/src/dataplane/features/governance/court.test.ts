import { expect, test } from "bun:test";
import { encodeCase } from "../../../court.ts";
import { overruledEntries, reservedCourtSubject, rulingDigestOf } from "./court.ts";
import { claude, ledgerEvent, node, omp, operator, operator2, stateOf, world } from "./testkit.ts";

const SCOPE = "repo:app";
const F = "CF-GOVERNANCE-01";
const A = "CF-GOVERNANCE-02";
const LOOP_REFS = ["loop:g1#n1=started", "loop:g1#n1=completed"];

function ruled(options: { refs?: string[]; precedent?: boolean; note?: boolean } = {}) {
	const w = world({ config: { memoryCourt: "enforce" } });
	const refs = options.refs ?? ["memory:a", "memory:b"];
	w.write({ id: "a", scope: SCOPE, text: "claim a" });
	w.write({ id: "b", scope: SCOPE, text: "claim b" });
	const ruling = { outcome: "uphold:0", reason: "r", ruled_by: "cursor", ruled_at: w.now().toISOString() };
	w.write({ scope: SCOPE, subject: "court:case:ct_1", text: encodeCase({ v: 1, status: "ruled", question: "which?", refs, filed_by: "omp", filed_at: w.now().toISOString(), ruling }) });
	if (options.precedent !== false) w.write({ scope: SCOPE, kind: "decision", subject: "court:precedent:ct_1", text: "claim [0] is upheld" });
	const digest = rulingDigestOf(ruling);
	if (options.note !== false) w.ledger.push(ledgerEvent({ writer: "server", ts: w.now().toISOString(), payload: { action: "court.ruled", case_id: "ct_1", scope: SCOPE, ruling_digest: digest } }));
	const key = `${SCOPE}|ct_1|${digest}`;
	const track = () => w.harness.create(omp, F, { scope: SCOPE, caseId: "ct_1", rulingDigest: digest });
	return { w, digest, key, track };
}

test("Given a ruling that upholds claim 0, when claim 1 is still in force, then readers see it marked as overruled by that case until it is dispositioned.", async () => {
	const { w, key, track } = ruled();
	await track();
	expect(await stateOf(w, F, key)).toBe("applying");
	expect([...(await overruledEntries(w.context, SCOPE))]).toEqual([["b", "ct_1"]]);
	await w.harness.act(operator, F, key, "settle", { retained: [{ ref: "memory:b", reason: "still useful" }] });
	expect((await overruledEntries(w.context, SCOPE)).size).toBe(0);
});

test("a surface with no grant neither reads a follow-through record nor lists it through the query", async () => {
	const { w, digest, track } = ruled();
	await track();
	const replay = await w.harness.create(claude, F, { scope: SCOPE, caseId: "ct_1", rulingDigest: digest });
	expect(replay).toMatchObject({ ok: false, code: "dataplane.conflict" });
	expect(await w.harness.query(claude, F, "followThrough", { scope: SCOPE })).toMatchObject({ ok: true, result: { records: [] } });
});

test("Given the precedent write was refused at ruling time, when swept after the gate recovers, then exactly one decision is written although court_rule itself answers already ruled.", async () => {
	const { w, key, track } = ruled({ precedent: false });
	w.faults.memory = true;
	await track();
	await w.harness.sweep();
	expect(await stateOf(w, F, key)).toBe("precedent_missing");
	w.faults.memory = false;
	await w.harness.sweep();
	await w.harness.sweep();
	expect(await stateOf(w, F, key)).toBe("applying");
	expect(w.memory.filter((entry) => entry.subject === "court:precedent:ct_1")).toHaveLength(1);
});

test("Given a loop claim was overruled, when the node still reports the losing state at the window end, then the record is overdue rather than settled.", async () => {
	const { w, key, track } = ruled({ refs: LOOP_REFS });
	w.setGraph("g1", [node("g1", "n1", { state: "completed" })]);
	await track();
	w.advance(8 * 86_400);
	await w.harness.sweep();
	expect(await stateOf(w, F, key)).toBe("overdue");
});

test("Given a scope writer writes a case entry saying ruled through memory_write, when submitted, then it is refused and no follow-through applies.", async () => {
	const { w, key, track } = ruled({ note: false });
	expect(reservedCourtSubject("court:case:ct_1")).toBe(true);
	await track();
	await w.harness.sweep();
	expect(await stateOf(w, F, key)).toBe("ruled");
	expect((await overruledEntries(w.context, SCOPE)).size).toBe(0);
});

async function appealed(evidence: "new" | "old") {
	const base = ruled();
	await base.track();
	if (evidence === "new") base.w.advance(60);
	base.w.write({ id: "ev", scope: SCOPE, text: "evidence", ...(evidence === "old" ? { created: new Date(0).toISOString() } : {}) });
	await base.w.harness.create(claude, A, { scope: SCOPE, caseId: "ct_1", rulingDigest: base.digest, grounds: "wrong", newEvidenceIds: ["ev"] });
	return { ...base, appeal: `${base.key}|claude-code` };
}

test("Given new evidence after a ruling, when an appeal is overturned, then recall serves the replacement decision and not the old precedent.", async () => {
	const { w, appeal } = await appealed("new");
	await w.harness.act(operator, A, appeal, "admit", {});
	const overturned = await w.harness.act(operator, A, appeal, "overturn", { outcome: "uphold:1", reason: "new facts" });
	expect(overturned.ok).toBe(true);
	const served = w.memory.filter((entry) => entry.subject === "court:precedent:ct_1" && entry.superseded_by === undefined);
	expect(served).toHaveLength(1);
	expect(served[0]?.text).toContain("claim [1] is upheld");
});

test("Given an appeal citing only evidence older than the ruling, when admitted, then it is rejected.", async () => {
	const { w, appeal } = await appealed("old");
	expect((await w.harness.act(operator, A, appeal, "admit", {})).ok).toBe(false);
	expect(await stateOf(w, A, appeal)).toBe("rejected");
});

test("Given two operators rehear one accepted appeal at once, then one outcome is stored and the other call gets a conflict.", async () => {
	const { w, appeal } = await appealed("new");
	await w.harness.act(operator, A, appeal, "admit", {});
	const results = await Promise.all([w.harness.act(operator, A, appeal, "affirm", { reason: "stands" }), w.harness.act(operator2, A, appeal, "overturn", { outcome: "uphold:1", reason: "falls" })]);
	expect(results.filter((result) => result.ok)).toHaveLength(1);
	const lost = results.find((result) => !result.ok);
	expect(["dataplane.conflict", "dataplane.wrong-state"]).toContain(lost !== undefined && !lost.ok ? lost.code : "");
});
