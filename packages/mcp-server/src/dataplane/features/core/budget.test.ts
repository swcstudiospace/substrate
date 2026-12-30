import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { budgetModules } from "./budget.ts";
import { clock, codex, ledgerEvent, omp, registry } from "./test-support.ts";

function setup() {
	const time = clock();
	const limit = ledgerEvent({ session_id: "loop-budget:team", payload: { action: "loop.budget.set", scope: "loop", max_tokens: 10_000 } });
	return { harness: testHarness(budgetModules, { now: time.now, ledger: [limit], substrate: registry("omp", [{}]) }), time };
}

const request = (runId: string) => ({ runId, ordinal: 1, poolKey: "team", tokens: 10_000 });

test("Given two runs request the last 10k tokens, When served, Then one is denied.", async () => {
	const { harness, time } = setup();
	await harness.create(omp, "CF-CORE-14", request("run-a"));
	time.advance(1);
	await harness.create(codex, "CF-CORE-14", request("run-b"));
	expect((await harness.features.get("CF-CORE-14", "run-a|1"))?.state).toBe("reserved");
	expect((await harness.features.get("CF-CORE-14", "run-b|1"))?.state).toBe("denied");
});

test("Given a run dies holding a reservation, When it expires, Then the tokens return once.", async () => {
	const { harness, time } = setup();
	await harness.create(omp, "CF-CORE-14", request("run-a"));
	time.advance(7200);
	await harness.sweep();
	await harness.sweep();
	expect((await harness.features.get("CF-CORE-14", "run-a|1"))?.state).toBe("released");
	await harness.create(codex, "CF-CORE-14", request("run-b"));
	expect((await harness.features.get("CF-CORE-14", "run-b|1"))?.state).toBe("reserved");
});

test("a reservation key taken by another surface is a conflict for the run, not a replay", async () => {
	const { harness } = setup();
	await harness.create(codex, "CF-CORE-14", request("run-a"));
	expect(await harness.create(omp, "CF-CORE-14", request("run-a"))).toMatchObject({ ok: false, code: "dataplane.conflict", error: "another surface holds this key" });
});

test("another session's end leaves a live run's reservation held", async () => {
	const { harness } = setup();
	await harness.create(omp, "CF-CORE-14", request("run-a"));
	await harness.observe(ledgerEvent({ session_id: "subagent", graph_id: "run-a", kind: "session.end" }));
	expect((await harness.features.get("CF-CORE-14", "run-a|1"))?.state).toBe("reserved");
});

test("a reservation returns when every node of the run is terminal", async () => {
	const time = clock();
	const limit = ledgerEvent({ session_id: "loop-budget:team", payload: { action: "loop.budget.set", scope: "loop", max_tokens: 10_000 } });
	const harness = testHarness(budgetModules, { now: time.now, ledger: [limit], substrate: registry("omp", [{ state: "completed" }, { state: "canceled" }]) });
	await harness.create(omp, "CF-CORE-14", request("run-a"));
	await harness.sweep();
	expect((await harness.features.get("CF-CORE-14", "run-a|1"))?.state).toBe("released");
});
