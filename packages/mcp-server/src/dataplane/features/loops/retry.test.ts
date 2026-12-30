import { describe, expect, test } from "bun:test";
import { RETRY, retryHoldGate, retryModule } from "./retry.ts";
import { graph, who, world } from "./loops.testkit.ts";

function failed() {
	const w = world([retryModule]);
	w.graphs.set("g1", graph("g1", [{}]));
	const event = w.transition("g1", "n1", 1, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
	return { w, event };
}

describe("CF-LOOPS-12", () => {
	test("Given a node that just failed under enforce, when it is claimed before the delay has passed, then the claim is refused before the lease is taken.", async () => {
		const { w } = failed();
		const verdict = await retryHoldGate(await w.server(), { graphId: "g1", nodeId: "n1", surface: who("cursor").surface, sessionId: "s2" }, "enforce");
		expect(verdict.refusal?.reason).toBe("loop-retry-backing-off");
		expect(w.graphs.get("g1")?.nodes[0]?.claimed_by).toBeNull();
	});

	test("Given the same failing transition delivered twice at once, when both are counted, then the attempt count rises by one.", async () => {
		const { w, event } = failed();
		const redelivered = w.append({ graph_id: "g1", node_id: "n1", payload: event.payload }, null);
		await Promise.all([w.harness.observe(event), w.harness.observe(redelivered)]);
		const records = await w.harness.features.list<{ attempts: number }>(RETRY);
		expect(records.map((record) => record.data.attempts)).toEqual([1]);
	});
});
