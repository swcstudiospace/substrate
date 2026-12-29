import { describe, expect, test } from "bun:test";
import { DUE_S, LESSON_ACTION, WRITEBACK, writebackModule } from "./writeback.ts";
import { graph, peer, runner, world } from "./loops.testkit.ts";

async function owed() {
	const w = world([writebackModule]);
	w.graphs.set("g1", graph("g1", [{}]));
	w.transition("g1", "n1", 1, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
	w.transition("g1", "n1", 2, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
	await w.harness.observe(w.transition("g1", "n1", 3, "PHASE_IN_REVIEW", "PHASE_MERGED"));
	const [record] = await w.harness.features.list(WRITEBACK);
	if (record === undefined) throw new Error("nothing owed");
	return { w, key: record.key };
}

describe("CF-LOOPS-17", () => {
	test("Given a node merged after two reworks, when no lesson arrives by the due time, then it is overdue and listed for its surface.", async () => {
		const { w, key } = await owed();
		w.advance(DUE_S);
		await w.harness.sweep();
		expect((await w.harness.features.get(WRITEBACK, key))?.state).toBe("overdue");
		expect(await w.harness.query(runner, WRITEBACK, "overdue")).toMatchObject({ ok: true, result: [{ graphId: "g1", nodeId: "n1" }] });
	});

	test("Given the lesson and the waiver racing, when both apply, then exactly one outcome is recorded.", async () => {
		const { w, key } = await owed();
		const lesson = w.append({ graph_id: "g1", node_id: "n1", payload: { action: LESSON_ACTION, text: "check the edge case" } });
		const [waived] = await Promise.all([w.harness.act(peer, WRITEBACK, key, "waive", { reason: "trivial" }), w.harness.observe(lesson)]);
		const record = await w.harness.features.get(WRITEBACK, key);
		expect(record?.state).toBe(waived.ok ? "waived" : "written");
		expect(record?.version).toBe(2);
	});
});
