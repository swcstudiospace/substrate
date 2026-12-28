import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { breakerModules } from "./breaker.ts";
import { clock, codex, ledgerEvent, omp, START } from "./test-support.ts";

const RUN = "ut-core-00000009";
const KEY = `${RUN}|pool|timeout|1`;
const failed = (unit: string) => ledgerEvent({ writer: "server", graph_id: RUN, ts: new Date(START + 1000).toISOString(), payload: { action: "fanout.unit", pool_id: "pool", failure_class: "timeout", unit_id: unit, outcome: "failed" } });
const input = { runId: RUN, poolId: "pool", failureClass: "timeout", threshold: 2 };

test("Given the breaker is half-open, When two workers ask to probe, Then one unit is dispatched.", async () => {
	const time = clock();
	const harness = testHarness(breakerModules, { now: time.now, ledger: [failed("u1"), failed("u2")] });
	await harness.create(omp, "CF-CORE-09", input);
	time.advance(5);
	await harness.act(omp, "CF-CORE-09", KEY, "trip", {});
	time.advance(120);
	const probes = await Promise.all([harness.act(omp, "CF-CORE-09", KEY, "probe", { unitId: "u3" }), harness.act(codex, "CF-CORE-09", KEY, "probe", { unitId: "u4" })]);
	expect(probes.filter((probe) => probe.ok)).toHaveLength(1);
});

test("Given a redelivered failure, When counted, Then the count rises once.", async () => {
	const time = clock();
	const event = failed("u1");
	const harness = testHarness(breakerModules, { now: time.now, ledger: [event, failed("u1")] });
	await harness.create(omp, "CF-CORE-09", input);
	time.advance(5);
	await harness.observe(event);
	const tripped = await harness.act(omp, "CF-CORE-09", KEY, "trip", {});
	expect(tripped).toMatchObject({ ok: false, error: expect.stringContaining("1 of 2") });
});

test("failures no trusted runner wrote do not trip the breaker", async () => {
	const time = clock();
	const forged = ["u1", "u2"].map((unit) => ledgerEvent({ graph_id: RUN, ts: new Date(START + 1000).toISOString(), payload: { action: "fanout.unit", pool_id: "pool", failure_class: "timeout", unit_id: unit, outcome: "failed" } }));
	const harness = testHarness(breakerModules, { now: time.now, ledger: forged });
	await harness.create(omp, "CF-CORE-09", input);
	time.advance(5);
	expect(await harness.act(omp, "CF-CORE-09", KEY, "trip", {})).toMatchObject({ ok: false, error: expect.stringContaining("0 of 2") });
});
