import { describe, expect, test } from "bun:test";
import { DEPENDENCY, dependencyHoldGate, dependencyModule } from "./dependency.ts";
import { graph, runner, who, world } from "./loops.testkit.ts";

const claim = { graphId: "g1", nodeId: "n1", surface: who("cursor").surface, sessionId: "s2" };

describe("CF-LOOPS-13", () => {
	test("Given 600 declarations, when the first dependency is evaluated, then it still holds its node.", async () => {
		const w = world([dependencyModule]);
		w.graphs.set("g1", graph("g1", Array.from({ length: 600 }, (_, index) => ({ node_id: `n${index + 1}` }))));
		w.graphs.set("g2", graph("g2", [{ node_id: "t", state: "started" }]));
		for (let index = 1; index <= 600; index += 1) {
			const made = await w.harness.create(runner, DEPENDENCY, { graphId: "g1", nodeId: `n${index}`, onGraph: "g2", onNode: "t" });
			if (!made.ok) throw new Error(made.error);
		}
		expect((await dependencyHoldGate(await w.server(), claim, "enforce")).refusal?.reason).toBe("loop-dependency-held");
	});

	test("Given the target reopening while the dependent claim is granted, when the sweep runs, then the edge is regressed and the holder is told once.", async () => {
		const w = world([dependencyModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		w.graphs.set("g2", graph("g2", [{ node_id: "t", state: "completed" }]));
		const made = await w.harness.create(runner, DEPENDENCY, { graphId: "g1", nodeId: "n1", onGraph: "g2", onNode: "t" });
		if (!made.ok) throw new Error(made.error);
		await w.harness.sweep();
		w.graphs.set("g2", graph("g2", [{ node_id: "t", state: "started" }]));
		w.graphs.set("g1", graph("g1", [{ claimed_by: claim.surface, claim_session: "s2" }]));
		await w.harness.sweep();
		await w.harness.sweep();
		expect((await w.harness.features.get(DEPENDENCY, made.record.key))?.state).toBe("regressed");
		const told = (await (await w.server()).deps.ledger({ action: "loops.dependency.notice" })).filter((event) => event.session_id === "s2");
		expect(told).toHaveLength(1);
	});
});
