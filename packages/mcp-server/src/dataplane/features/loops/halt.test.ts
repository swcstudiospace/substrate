import { describe, expect, test } from "bun:test";
import { HALT_ADVISED_ACTION } from "../../../loop-health.ts";
import { HALT, HALT_GRACE_S, haltModule } from "./halt.ts";
import { graph, peer, world } from "./loops.testkit.ts";

async function advised() {
	const w = world([haltModule]);
	w.graphs.set("g1", graph("g1", [{}]));
	w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING");
	const advice = w.append({ graph_id: "g1", payload: { action: HALT_ADVISED_ACTION, signature: "g1|churning|n1", convergence: "churning", node_id: "n1" } }, "server");
	await w.harness.observe(advice);
	const [record] = await w.harness.features.list(HALT);
	if (record === undefined) throw new Error("no record");
	return { w, key: record.key };
}

describe("CF-LOOPS-02", () => {
	test("Given an advice on node n, when the runner enters execution on n after the grace period, then the record is ignored and names the transition event.", async () => {
		const { w, key } = await advised();
		w.advance(HALT_GRACE_S + 1);
		const late = w.transition("g1", "n1", 2, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
		await w.harness.observe(late);
		const record = await w.harness.features.get<{ transitionEventId?: string }>(HALT, key);
		expect(record?.state).toBe("ignored");
		expect(record?.data.transitionEventId).toBe(late.id);
	});

	test("Given an override and a violating transition arriving together, when both are applied, then one compare-and-swap wins and the record carries a single disposition.", async () => {
		const { w, key } = await advised();
		w.advance(HALT_GRACE_S + 1);
		const late = w.transition("g1", "n1", 2, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
		const [override] = await Promise.all([w.harness.act(peer, HALT, key, "override", { reason: "carry on" }), w.harness.observe(late)]);
		const record = await w.harness.features.get(HALT, key);
		expect(record?.state).toBe(override.ok ? "overridden" : "ignored");
		expect(record?.version).toBe(2);
	});
});
