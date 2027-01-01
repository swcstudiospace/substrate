import { describe, expect, test } from "bun:test";
import { foldLoopHealth } from "../../../loop-health.ts";
import { effectiveLoopPolicy, POLICY, policyModule } from "./policy.ts";
import { graph, peer, runner, who, world } from "./loops.testkit.ts";

const proposal = (maxIterations: number) => ({ graphId: "g1", maxIterations, churnLimit: 3, stallS: 3600, reason: "tune" });

describe("CF-LOOPS-01", () => {
	test("Given an active policy of 8 iterations, when a caller asks loop_health with max_iterations 2, then the standing verdict still uses 8 and the override is reported separately.", async () => {
		const w = world([policyModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		const made = await w.harness.create(runner, POLICY, proposal(8));
		if (!made.ok) throw new Error(made.error);
		expect((await w.harness.act(runner, POLICY, made.record.key, "ratify")).ok).toBe(false);
		expect((await w.harness.act(peer, POLICY, made.record.key, "ratify")).ok).toBe(true);
		const effective = await effectiveLoopPolicy(await w.server(), "g1", { maxIterations: 2 });
		expect(effective).toMatchObject({ source: "policy", policy: { maxIterations: 8 }, override: { maxIterations: 2 } });
		const entries = [1, 2, 3].map((seq) => ({ node_id: "n1", from_state: "PHASE_PLANNED", to_state: "PHASE_EXECUTING", wall_ts: w.now().toISOString(), seq }));
		expect(foldLoopHealth("g1", entries, [], w.now().getTime(), effective.policy).convergence).toBe("progressing");
	});

	test("Given two proposals for one graph ratified at the same time, when both moves land, then exactly one stays active and the other is superseded.", async () => {
		const w = world([policyModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		const first = await w.harness.create(runner, POLICY, proposal(8));
		const second = await w.harness.create(who("codex"), POLICY, proposal(9));
		if (!first.ok || !second.ok) throw new Error("not proposed");
		await Promise.all([w.harness.act(peer, POLICY, first.record.key, "ratify"), w.harness.act(peer, POLICY, second.record.key, "ratify")]);
		const states = (await w.harness.features.list(POLICY)).map((record) => record.state).sort();
		expect(states).toEqual(["active", "superseded"]);
	});
});
