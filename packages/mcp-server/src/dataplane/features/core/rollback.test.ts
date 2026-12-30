import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { rollbackModules } from "./rollback.ts";
import { clock, ledgerEvent, omp, operator, sha } from "./test-support.ts";

const projects = [{ path: "app", targetTree: sha("1"), backupTree: sha("2") }];
const hold = (intentId: string) => ({ intentId, store: "store-1", checkpointId: "ckpt-1", backupCheckpointId: "ckpt-2", why: "interrupted", projects });

function setup() {
	const time = clock();
	const ledger = ["ckpt-1", "ckpt-2"].map((id) => ledgerEvent({ payload: { action: "session.checkpoint", ckpt_id: id } }));
	return { harness: testHarness(rollbackModules, { now: time.now, ledger }), time };
}

test("Given a second rollback request while held, When issued, Then it is refused.", async () => {
	const { harness } = setup();
	expect((await harness.create(omp, "CF-CORE-04", hold("intent-1"))).ok).toBe(true);
	expect((await harness.create(omp, "CF-CORE-04", hold("intent-2"))).ok).toBe(false);
});

test("Given a crash during recovery, When restarted, Then the intent returns to held with its backup intact.", async () => {
	const { harness, time } = setup();
	const key = "intent-1|rollback";
	await harness.create(omp, "CF-CORE-04", hold("intent-1"));
	await harness.act(omp, "CF-CORE-04", key, "diagnose", { trees: [{ path: "app", tree: sha("3") }] });
	await harness.act(operator, "CF-CORE-04", key, "approve", { action: "revert" });
	await harness.act(operator, "CF-CORE-04", key, "recover", {});
	time.advance(3600);
	await harness.sweep();
	const record = await harness.features.get("CF-CORE-04", key);
	expect(record?.state).toBe("held");
	expect(record?.data).toMatchObject({ backupCheckpointId: "ckpt-2", projects });
});

test("two holds of one store requested at once leave one", async () => {
	const { harness } = setup();
	const made = await Promise.all([harness.create(omp, "CF-CORE-04", hold("intent-1")), harness.create(omp, "CF-CORE-04", hold("intent-2"))]);
	expect(made.filter((outcome) => outcome.ok)).toHaveLength(1);
});
