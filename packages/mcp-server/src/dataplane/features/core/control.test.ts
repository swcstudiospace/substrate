import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { controlModules } from "./control.ts";
import { leaseModules } from "./lease.ts";
import { clock, codex, ledgerEvent, omp, operator, registry, transition } from "./test-support.ts";

const RUN = "ut-core-00000001";

function setup() {
	const time = clock();
	const ledger: SubstrateEvent[] = [ledgerEvent({ surface: "omp", session_id: "worker-1", graph_id: RUN })];
	const harness = testHarness([...controlModules, ...leaseModules()], { now: time.now, ledger, substrate: registry("omp") });
	return { harness, ledger, time };
}

const issue = (directiveSeq: number, kind: "pause" | "resume") => ({ runId: RUN, directiveSeq, phase: "execute", step: "node-1", command: { kind } });
const worker = { sessionId: "worker-1" };

test("Given pause and resume issued out of order, When applied, Then the higher sequence wins.", async () => {
	const { harness } = setup();
	await harness.create(omp, "CF-CORE-01", issue(2, "resume"));
	await harness.create(omp, "CF-CORE-01", issue(1, "pause"));
	await harness.act(omp, "CF-CORE-01", `${RUN}|2`, "deliver", worker);
	await harness.act(omp, "CF-CORE-01", `${RUN}|2`, "acknowledge", { ...worker, directiveSeq: 2 });
	const applied = await harness.act(omp, "CF-CORE-01", `${RUN}|2`, "apply", { ...worker, outcome: "resumed" });
	expect(applied.ok).toBe(true);
	const late = await harness.act(omp, "CF-CORE-01", `${RUN}|1`, "deliver", worker);
	expect(late.ok).toBe(false);
	expect((await harness.features.get("CF-CORE-01", `${RUN}|1`))?.state).toBe("issued");
});

test("Given the worker restarts after acknowledging, When it resumes, Then the directive is applied once.", async () => {
	const { harness, ledger } = setup();
	const key = `${RUN}|1`;
	await harness.create(omp, "CF-CORE-01", issue(1, "pause"));
	await harness.act(omp, "CF-CORE-01", key, "deliver", worker);
	await harness.act(omp, "CF-CORE-01", key, "acknowledge", { ...worker, directiveSeq: 1 });
	const restarted = { sessionId: "worker-2" };
	ledger.push(ledgerEvent({ surface: "omp", session_id: "worker-2", graph_id: RUN }));
	const first = await harness.act(omp, "CF-CORE-01", key, "apply", { ...restarted, outcome: "paused" });
	const again = await harness.act(omp, "CF-CORE-01", key, "apply", { ...restarted, outcome: "paused" });
	expect(first.ok && !first.replayed).toBe(true);
	expect(again.ok && again.replayed).toBe(true);
	expect(harness.emitted.filter((event) => event.action === "core.phase.directive.applied" || event.payload?.["action"] === "core.phase.directive.applied")).toHaveLength(1);
});

const NONCE = "3f2b8f0e-6a0c-4f7e-9f55-6a2f4f0d9b11";
const draft = { runId: RUN, nonce: NONCE, action: "pause", phase: "execute", step: "node-1" };

test("Given a double-clicked confirm, When processed, Then one transition occurs.", async () => {
	const { harness } = setup();
	const key = `${RUN}|${NONCE}`;
	await harness.create(operator, "CF-CORE-15", draft);
	await harness.act(operator, "CF-CORE-15", key, "confirm", { nonce: NONCE });
	await harness.act(operator, "CF-CORE-15", key, "confirm", { nonce: NONCE });
	await harness.sweep();
	await harness.sweep();
	expect(await harness.features.list("CF-CORE-01")).toHaveLength(1);
	expect((await harness.features.get("CF-CORE-15", key))?.state).toBe("executing");
});

test("Given the run advances between draft and confirm, When executed, Then it is rejected.", async () => {
	const { harness, ledger } = setup();
	const key = `${RUN}|${NONCE}`;
	await harness.create(operator, "CF-CORE-15", draft);
	ledger.push(transition(RUN, "node-1", 4, "executing"));
	await harness.act(operator, "CF-CORE-15", key, "confirm", { nonce: NONCE });
	await harness.sweep();
	expect((await harness.features.get("CF-CORE-15", key))?.state).toBe("rejected");
	expect(await harness.features.list("CF-CORE-01")).toHaveLength(0);
});

test("another surface cannot take delivery of a run's directive", async () => {
	const { harness, ledger } = setup();
	ledger.push(ledgerEvent({ surface: "codex", session_id: "intruder", graph_id: RUN }));
	await harness.create(omp, "CF-CORE-01", issue(1, "pause"));
	const taken = await harness.act(codex, "CF-CORE-01", `${RUN}|1`, "deliver", { sessionId: "intruder" });
	expect(taken).toMatchObject({ ok: false, error: expect.stringContaining("run owner") });
});

test("another session's end does not expire a directive", async () => {
	const { harness, ledger } = setup();
	await harness.create(omp, "CF-CORE-01", issue(1, "pause"));
	const ended = ledgerEvent({ surface: "omp", session_id: "subagent", graph_id: RUN, kind: "session.end" });
	ledger.push(ended);
	await harness.observe(ended);
	expect((await harness.features.get("CF-CORE-01", `${RUN}|1`))?.state).toBe("issued");
});

test("two dashboard intents executed at once get their own directives", async () => {
	const { harness } = setup();
	const nonces = [NONCE, "9a1d2c3b-1111-4222-8333-944455556666"];
	for (const nonce of nonces) {
		await harness.create(operator, "CF-CORE-15", { ...draft, nonce });
		await harness.act(operator, "CF-CORE-15", `${RUN}|${nonce}`, "confirm", { nonce });
	}
	await Promise.all(nonces.map((nonce) => harness.act(operator, "CF-CORE-15", `${RUN}|${nonce}`, "execute", {})));
	const directives = await harness.features.list<{ directiveSeq: number; origin: string }>("CF-CORE-01");
	expect(directives.map((record) => record.data.directiveSeq).sort()).toEqual([1, 2]);
	expect(new Set(directives.map((record) => record.data.origin)).size).toBe(2);
});
