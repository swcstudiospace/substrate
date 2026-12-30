import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import type { Substrate } from "../../../service.ts";
import { outboxModules } from "./outbox.ts";
import { clock, codex, ledgerEvent, omp } from "./test-support.ts";

const RUN = "ut-core-00000010";
const unscoped: Substrate["scopedWriteRefusal"] = async () => null;
const entry = (seq: number) => ({ runId: RUN, seq, scope: "handoffs", event: { kind: "note", summary: `entry ${seq}` } });

test("Given a router dies after the substrate accepted, When redelivered, Then the same event id is returned.", async () => {
	const time = clock();
	const stored = ledgerEvent({ graph_id: RUN, payload: { fabric_delivery: `${RUN}|4` } });
	let emits = 0;
	const emit: Substrate["emit"] = async () => {
		emits += 1;
		return { event: stored, stored: true };
	};
	const harness = testHarness(outboxModules, { now: time.now, ledger: [stored], substrate: { emit, scopedWriteRefusal: unscoped } });
	const key = `${RUN}|4`;
	await harness.create(omp, "CF-CORE-10", entry(4));
	await harness.act(omp, "CF-CORE-10", key, "claim", {});
	time.advance(120);
	await harness.sweep();
	await harness.act(omp, "CF-CORE-10", key, "claim", {});
	const accepted = await harness.act(omp, "CF-CORE-10", key, "accept", {});
	expect(accepted.ok && accepted.record.data).toMatchObject({ eventId: stored.id });
	expect(emits).toBe(0);
});

test("Given entries 4 and 5 of one scope, When 4 is stuck, Then 5 is not delivered ahead of it.", async () => {
	const harness = testHarness(outboxModules, { substrate: { scopedWriteRefusal: unscoped } });
	await harness.create(omp, "CF-CORE-10", entry(4));
	await harness.create(omp, "CF-CORE-10", entry(5));
	await harness.act(omp, "CF-CORE-10", `${RUN}|4`, "claim", {});
	const ahead = await harness.act(omp, "CF-CORE-10", `${RUN}|5`, "claim", {});
	expect(ahead.ok).toBe(false);
});

test("an entry key taken by another surface is a conflict for the sender, not a replay", async () => {
	const harness = testHarness(outboxModules, { substrate: { scopedWriteRefusal: unscoped } });
	await harness.create(codex, "CF-CORE-10", entry(4));
	expect(await harness.create(omp, "CF-CORE-10", entry(4))).toMatchObject({ ok: false, code: "dataplane.conflict", error: "another surface holds this key" });
});

test("an entry naming a reserved action is refused, so the outbox cannot write what events_emit may not", async () => {
	const harness = testHarness(outboxModules, { substrate: { scopedWriteRefusal: unscoped } });
	const forged = { ...entry(1), event: { kind: "note", summary: "answered", payload: { action: "loop.htil.answer", answer: "yes" } } };
	expect(await harness.create(omp, "CF-CORE-10", forged)).toMatchObject({ ok: false, error: expect.stringContaining("reserved-action") });
});

test("another surface's event naming the delivery does not stand in for it", async () => {
	const planted = ledgerEvent({ surface: "codex", graph_id: RUN, payload: { fabric_delivery: `${RUN}|4` } });
	let emits = 0;
	const emit: Substrate["emit"] = async () => {
		emits += 1;
		return { event: planted, stored: true };
	};
	const harness = testHarness(outboxModules, { ledger: [planted], substrate: { emit, scopedWriteRefusal: unscoped } });
	await harness.create(omp, "CF-CORE-10", entry(4));
	await harness.act(omp, "CF-CORE-10", `${RUN}|4`, "claim", {});
	await harness.act(omp, "CF-CORE-10", `${RUN}|4`, "accept", {});
	expect(emits).toBe(1);
});
