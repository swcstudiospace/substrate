import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { windowModules } from "./windows.ts";
import { clock, ledgerEvent, omp, operator } from "./test-support.ts";

const plan = (ordinal: number) => ({ phase: "phase-6", ordinal, services: ["api"], steps: ["migrate"], preconditions: ["backup"], rollback: "restore the backup" });

function setup() {
	const time = clock();
	const ledger: SubstrateEvent[] = [];
	const harness = testHarness(windowModules, { now: time.now, ledger });
	return { harness, ledger, time };
}

test("Given two windows touch one service, When scheduled together, Then the second is refused.", async () => {
	const { harness, time } = setup();
	await harness.create(omp, "CF-CORE-13", plan(1));
	await harness.create(omp, "CF-CORE-13", plan(2));
	const slot = { startsAt: time.at(600), minutes: 60 };
	expect((await harness.act(operator, "CF-CORE-13", "phase-6|1", "approve", slot)).ok).toBe(true);
	expect((await harness.act(operator, "CF-CORE-13", "phase-6|2", "approve", slot)).ok).toBe(false);
});

test("Given the runner crashes mid-step, When resumed, Then the step is checked for effect before any repeat.", async () => {
	const { harness, ledger, time } = setup();
	const key = "phase-6|1";
	await harness.create(omp, "CF-CORE-13", plan(1));
	await harness.act(operator, "CF-CORE-13", key, "approve", { startsAt: time.at(600), minutes: 60 });
	time.advance(700);
	ledger.push(ledgerEvent({ writer: "server", ts: time.at(650), payload: { action: "window.precondition", window: key, precondition: "backup", outcome: "verified" } }));
	await harness.act(operator, "CF-CORE-13", key, "start", {});
	ledger.push(ledgerEvent({ writer: "server", ts: time.at(700), payload: { action: "window.step", window: key, step: "migrate", outcome: "started" } }));
	const resumed = await harness.query(omp, "CF-CORE-13", "resume", { phase: "phase-6", ordinal: 1 });
	expect(resumed.ok && resumed.result).toMatchObject({ state: "running", steps: { migrate: "check-effect" } });
	expect((await harness.act(operator, "CF-CORE-13", key, "pass", {})).ok).toBe(false);
	ledger.push(ledgerEvent({ writer: "server", ts: time.at(710), payload: { action: "window.step", window: key, step: "migrate", outcome: "passed" } }));
	expect((await harness.act(operator, "CF-CORE-13", key, "pass", {})).ok).toBe(true);
});

test("a runner report from an untrusted surface neither verifies a precondition nor fails a step", async () => {
	const { harness, ledger, time } = setup();
	const key = "phase-6|1";
	await harness.create(omp, "CF-CORE-13", plan(1));
	await harness.act(operator, "CF-CORE-13", key, "approve", { startsAt: time.at(600), minutes: 60 });
	time.advance(700);
	const verified = { action: "window.precondition", window: key, precondition: "backup", outcome: "verified" };
	ledger.push(ledgerEvent({ ts: time.at(650), payload: verified }));
	expect((await harness.act(operator, "CF-CORE-13", key, "start", {})).ok).toBe(false);
	ledger.push(ledgerEvent({ writer: "server", ts: time.at(660), payload: verified }));
	expect((await harness.act(operator, "CF-CORE-13", key, "start", {})).ok).toBe(true);
	const failed = ledgerEvent({ ts: time.at(700), payload: { action: "window.step", window: key, step: "migrate", outcome: "failed" } });
	ledger.push(failed);
	await harness.observe(failed);
	expect((await harness.features.get("CF-CORE-13", key))?.state).toBe("running");
});
