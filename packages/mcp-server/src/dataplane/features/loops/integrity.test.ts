import { describe, expect, test } from "bun:test";
import { resumeLoop, manifestModule } from "./checkpoint.ts";
import { ANOMALY, anomalyModule, type ForeignData, FOREIGN, foreignModule, scanSequence } from "./integrity.ts";
import { operator, who, world } from "./loops.testkit.ts";

const claude = who("claude-code").surface;
const cursor = who("cursor").surface;

const lease = (w: ReturnType<typeof world>, action: string, epoch: number) =>
	w.append({ graph_id: "g1", node_id: "n1", session_id: "s-a", surface: claude, payload: { action, lease_epoch: epoch } }, "server");

describe("CF-LOOPS-10", () => {
	test("Given a node claimed by surface A, when surface B records a transition on it without a fence, then one record names both surfaces and the lease epoch.", async () => {
		const w = world([foreignModule]);
		// The server's claim note keeps the claimant as its surface.
		lease(w, "granted", 4);
		w.advance(1);
		const foreign = w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING", cursor, "s-b");
		await w.harness.observe(foreign);
		await w.harness.observe(foreign);
		const records = await w.harness.features.list<ForeignData>(FOREIGN);
		expect(records).toHaveLength(1);
		expect(records[0]?.data).toMatchObject({ writer: cursor, holder: claude, leaseEpoch: 4 });
	});

	test("Given a release by A racing B's transition, when holders are resolved from ledger order, then B is flagged only if A still held the node at that event.", async () => {
		const w = world([foreignModule]);
		lease(w, "granted", 1);
		w.advance(1);
		const whileHeld = w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING", cursor, "s-b");
		w.advance(1);
		lease(w, "released", 1);
		w.advance(1);
		const afterRelease = w.transition("g1", "n1", 2, "PHASE_EXECUTING", "PHASE_IN_REVIEW", cursor, "s-b");
		await w.harness.observe(afterRelease);
		await w.harness.observe(whileHeld);
		expect((await w.harness.features.list<ForeignData>(FOREIGN)).map((record) => record.data.eventId)).toEqual([whileHeld.id]);
	});
});

const steps = (w: ReturnType<typeof world>, seqs: readonly number[]) => {
	for (const seq of seqs) w.transition("g1", "n1", seq, "PHASE_PLANNED", "PHASE_EXECUTING");
};

describe("CF-LOOPS-11", () => {
	test("Given sequences 1, 2 and 4, when 3 is ruled lost, then resume proceeds past it and reports the ruling.", async () => {
		const w = world([anomalyModule, manifestModule]);
		steps(w, [1, 2, 4]);
		const context = await w.server();
		await scanSequence(context, "g1");
		expect((await w.harness.act(operator, ANOMALY, "g1|3|gap", "ruleLost", { reason: "dropped" })).ok).toBe(true);
		const resume = await resumeLoop(context, "g1");
		expect(resume.through_seq).toBe(4);
		expect(resume.ruled).toEqual([{ seq: 3, kind: "gap", ruling: "lost, ruled by codex" }]);
	});

	test("Given the missing event arriving as the operator rules it lost, when both apply, then the record ends filled.", async () => {
		const w = world([anomalyModule]);
		steps(w, [1, 2, 4]);
		await scanSequence(await w.server(), "g1");
		const arriving = w.transition("g1", "n1", 3, "PHASE_PLANNED", "PHASE_EXECUTING");
		await Promise.all([w.harness.act(operator, ANOMALY, "g1|3|gap", "ruleLost", { reason: "dropped" }), w.harness.observe(arriving)]);
		expect((await w.harness.features.get(ANOMALY, "g1|3|gap"))?.state).toBe("filled");
	});
});
