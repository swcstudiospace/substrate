import { describe, expect, test } from "bun:test";
import { buildSnapshotNote } from "../../../loop-phase-checkpoint.ts";
import { SESSION_CHECKPOINT_ACTION, SESSION_ROLLBACK_ACTION } from "../../../session-events.ts";
import { BINDING, type BindingData, bindingModule } from "./binding.ts";
import { graph, runner, world } from "./loops.testkit.ts";

const CKPT = `ckpt_${"0".repeat(26)}`;

async function boundAt12() {
	const w = world([bindingModule]);
	w.graphs.set("g1", graph("g1", [{}, { node_id: "n2" }]));
	w.append({ session_id: "s1", payload: { action: SESSION_CHECKPOINT_ACTION, ckpt_id: CKPT } });
	const note = buildSnapshotNote("g1", { nodes: [{ node_id: "n1", state: "PHASE_PLANNED", phase: null }], through_seq: 12, events_in_cut: 1 }, "evt_source", w.now().toISOString());
	if (note === null) throw new Error("no snapshot");
	w.append({ session_id: note.session_id, payload: note.payload }, "server");
	const made = await w.harness.create(runner, BINDING, { sessionId: "s1", checkpointId: CKPT, graphId: "g1" });
	if (!made.ok) throw new Error(made.error);
	const rollback = () => w.append({ session_id: "s1", payload: { action: SESSION_ROLLBACK_ACTION, to_ckpt_id: CKPT } });
	return { w, key: made.record.key, rollback };
}

describe("CF-LOOPS-09", () => {
	test("Given a binding at sequence 12 and a loop at 18, when the worktree rolls back to the checkpoint, then the record lists the nodes that moved.", async () => {
		const { w, key, rollback } = await boundAt12();
		w.transition("g1", "n1", 13, "PHASE_PLANNED", "PHASE_EXECUTING");
		w.transition("g1", "n2", 18, "PHASE_PLANNED", "PHASE_EXECUTING");
		await w.harness.observe(rollback());
		const record = await w.harness.features.get<BindingData>(BINDING, key);
		expect(record?.state).toBe("diverged");
		expect(record?.data.movedNodes).toEqual(["n1", "n2"]);
	});

	test("Given a transition arriving while the rollback is recorded, when divergence is computed, then that node is included.", async () => {
		const { w, key, rollback } = await boundAt12();
		w.transition("g1", "n1", 13, "PHASE_PLANNED", "PHASE_EXECUTING");
		const noted = rollback();
		w.transition("g1", "n2", 14, "PHASE_PLANNED", "PHASE_EXECUTING");
		await w.harness.observe(noted);
		expect((await w.harness.features.get<BindingData>(BINDING, key))?.data.movedNodes).toEqual(["n1", "n2"]);
	});
});
