import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../service.ts";
import { OBJECTIVE, objectiveModule } from "./objective.ts";
import { operator, world } from "./loops.testkit.ts";

function estate() {
	const index = { recentGraphs: async () => ["g1", "g2"].map((graph_id) => ({ graph_id, repo: null })) } as unknown as Substrate["index"];
	const w = world([objectiveModule], { substrate: { index } });
	// One converged loop and one churning loop: a convergence rate of 0.5.
	w.transition("g1", "n1", 1, "PHASE_IN_REVIEW", "PHASE_MERGED");
	for (let seq = 1; seq <= 3; seq += 1) w.transition("g2", "n1", seq, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
	return w;
}
const definition = { indicator: "convergence_rate", target: 0.8, windowDays: 1, errorBudget: 0.1 };

describe("CF-LOOPS-06", () => {
	test("Given a 0.8 convergence target, when the windowed samples stay at 0.5, then the objective reaches breached once.", async () => {
		const w = estate();
		const made = await w.harness.create(operator, OBJECTIVE, definition);
		if (!made.ok) throw new Error(made.error);
		for (let hour = 0; hour < 8; hour += 1) {
			await w.harness.sweep();
			w.advance(3600);
		}
		expect((await w.harness.features.get(OBJECTIVE, made.record.key))?.state).toBe("breached");
		expect(w.harness.emitted.filter((event) => event.payload?.["action"] === "loops.objective.breached" || event.action === "loops.objective.breached")).toHaveLength(1);
	});

	test("Given two server instances sampling the same minute, when both write, then one sample is counted.", async () => {
		const w = estate();
		await w.harness.create(operator, OBJECTIVE, definition);
		await Promise.all([w.harness.sweep(), w.harness.sweep()]);
		const samples = (await w.harness.features.list(OBJECTIVE)).filter((record) => record.key.startsWith("s|"));
		expect(samples).toHaveLength(1);
	});
});
