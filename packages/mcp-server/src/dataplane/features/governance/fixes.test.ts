import { expect, test } from "bun:test";
import { VERDICT_SESSION } from "../../../verdict-graph.ts";
import type { Surface } from "../../../types.ts";
import { claude, codex, ledgerEvent, stateOf, world } from "./testkit.ts";

const R = "CF-GOVERNANCE-15";

async function fixed() {
	const w = world();
	const record = async (by: Surface, payload: Record<string, unknown>) => {
		const event = ledgerEvent({ surface: by, session_id: VERDICT_SESSION, payload: { action: "verdict.record", ...payload }, ts: w.now().toISOString() });
		w.ledger.push(event);
		w.advance(1);
		await w.harness.observe(event);
	};
	await record("codex", { node_kind: "finding", ref: "F-1", severity: "high", summary: "a defect" });
	await record("omp", { node_kind: "fix", ref: "X-1", targets: ["F-1"] });
	return { w, record };
}

test("Given the fixer records resolved itself, when observed, then the record is self_certified, not verified.", async () => {
	const { w, record } = await fixed();
	await record("omp", { node_kind: "rereview", ref: "R-1", targets: ["F-1"], outcome: "resolved" });
	expect(await stateOf(w, R, "X-1")).toBe("self_certified");
});

test("Given two peers claim one fix, then one is assigned.", async () => {
	const { w } = await fixed();
	const results = await Promise.all([w.harness.act(codex, R, "X-1", "claim", {}), w.harness.act(claude, R, "X-1", "claim", {})]);
	expect(results.filter((result) => result.ok)).toHaveLength(1);
	expect(await stateOf(w, R, "X-1")).toBe("assigned");
});

test("Given the assignee misses the due time, when swept, then the fix is open for another reviewer.", async () => {
	const { w } = await fixed();
	await w.harness.act(codex, R, "X-1", "claim", {});
	w.advance(3 * 86_400);
	await w.harness.sweep();
	expect(await stateOf(w, R, "X-1")).toBe("unassigned");
	expect((await w.harness.act(claude, R, "X-1", "claim", {})).ok).toBe(true);
});
