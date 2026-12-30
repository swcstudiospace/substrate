import { expect, test } from "bun:test";
import { runDodGate } from "../../../dod-gate.ts";
import type { Mirror, MirrorContext } from "../../../mirror.ts";
import type { GovernancePorts } from "./common.ts";
import type { ForcedData } from "./completion.ts";
import { claude, codex, ledgerEvent, node, omp, operator, server, stateOf, world } from "./testkit.ts";

const F = "CF-GOVERNANCE-11";
const P = "CF-GOVERNANCE-12";
const M = "CF-GOVERNANCE-13";
const forced = { graphId: "g1", nodeId: "n1", leaseEpoch: 2, releaseEventId: "evt-1", forcedBy: "omp", evictedHolder: "codex", linearRef: "SPE-1" };
const FKEY = "g1|n1|2";

async function completed() {
	const w = world();
	w.setGraph("g1", [node("g1", "n1", { state: "completed", linear_identifier: "SPE-1", lease_epoch: 2 })]);
	await w.harness.create(server, F, forced);
	return w;
}

test("Given a forced completion of a Linear-linked node, when observed, then one unratified record names the evicted holder.", async () => {
	const w = await completed();
	await w.harness.create(server, F, forced);
	const records = await w.harness.features.list<ForcedData>(F);
	expect(records).toHaveLength(1);
	expect(records[0]).toMatchObject({ state: "unratified", data: { evictedHolder: "codex" } });
});

test("Given the forcing surface ratifies it, then it is refused.", async () => {
	const w = await completed();
	expect((await w.harness.act(omp, F, FKEY, "ratify", { reason: "fine" })).ok).toBe(false);
	expect((await w.harness.act(claude, F, FKEY, "ratify", { reason: "checked" })).ok).toBe(true);
});

test("Given the node is reclaimed before review, when swept, then the record is reverted.", async () => {
	const w = await completed();
	w.setState("g1", "n1", "started");
	await w.harness.sweep();
	expect(await stateOf(w, F, FKEY)).toBe("reverted");
});

test("Given a client writes a warning that imitates a forced release, when observed, then no record is opened.", async () => {
	const w = world();
	await w.harness.observe(ledgerEvent({ kind: "warning", graph_id: "g1", payload: { action: "forced", lease_epoch: 2, evicted: { surface: "codex" } } }));
	expect((await w.harness.create(omp, F, forced)).ok).toBe(false);
	expect(await w.harness.features.list(F)).toHaveLength(0);
});

const approval = { graphId: "g1", nodeId: "n1", leaseEpoch: 1, linearRef: "SPE-1", holder: "codex", refusalReason: "dod-unavailable", dod: { summary: "done", tests_pass: true } };
const PKEY = "g1|n1|1";

async function queued(ports: GovernancePorts) {
	const w = world({ ports });
	w.setGraph("g1", [node("g1", "n1", { claimed_by: "codex" })]);
	await w.harness.create(server, P, approval);
	return w;
}

test("Given the connector is down at completion, when it returns, then the node completes once without the agent resubmitting.", async () => {
	let up = false;
	let completions = 0;
	const w = await queued({
		retryGatedCompletion: async () => {
			if (!up) return { outcome: "unreachable", trackerState: null, detail: "down" };
			completions += 1;
			w.setState("g1", "n1", "completed");
			return { outcome: "completed", trackerState: "completed", detail: "approved" };
		},
	});
	w.advance(60);
	await w.harness.sweep();
	expect(await stateOf(w, P, PKEY)).toBe("waiting");
	up = true;
	w.advance(3600);
	await w.harness.sweep();
	await w.harness.sweep();
	expect(await stateOf(w, P, PKEY)).toBe("approved");
	expect(completions).toBe(1);
});

test("Given another surface took the node meanwhile, when retried, then nothing is completed and the record is abandoned.", async () => {
	let calls = 0;
	const w = await queued({
		retryGatedCompletion: async () => {
			calls += 1;
			return { outcome: "completed", trackerState: null, detail: "" };
		},
	});
	w.setGraph("g1", [node("g1", "n1", { claimed_by: claude.surface, lease_epoch: 2 })]);
	w.advance(60);
	await w.harness.sweep();
	expect(await stateOf(w, P, PKEY)).toBe("abandoned");
	expect(calls).toBe(0);
});

test("Given a timeout after the connector moved the issue, when retried, then the tracker read approves without a second call.", async () => {
	let connectorCalls = 0;
	let reads = 0;
	const mirror = { linearState: async () => ({ name: "x", type: ++reads > 2 ? "completed" : "started" }), review: async () => [] } as unknown as Mirror;
	const fetchImpl = (async () => {
		connectorCalls += 1;
		throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
	}) as unknown as typeof fetch;
	const w = await queued({
		retryGatedCompletion: async (input) => {
			const gate = await runDodGate({ mirror, fetchImpl, hermesLinearUrl: "http://connector.test", timeoutMs: 10 }, { linearRef: "SPE-1", holder: codex.surface } as MirrorContext, input.dod);
			if (gate.gate !== "approved") return { outcome: "unreachable", trackerState: null, detail: gate.detail };
			w.setState("g1", "n1", "completed");
			return { outcome: "completed", trackerState: "completed", detail: "approved" };
		},
	});
	w.advance(60);
	await w.harness.sweep();
	w.advance(3600);
	await w.harness.sweep();
	expect(await stateOf(w, P, PKEY)).toBe("approved");
	expect(connectorCalls).toBe(1);
});

const repair = { graphId: "g1", nodeId: "n1", target: "linear", op: "release", leaseEpoch: 3, holder: "codex", sessionId: "s1", linearRef: "SPE-1", notionPage: null, reason: "503" };
const MKEY = "g1|n1|linear|release|3";

async function mirrorQueue(fails = false) {
	const writes: string[] = [];
	const w = world({
		ports: {
			repairMirror: async (input) => {
				writes.push(input.op);
				return fails ? { ok: false, reason: "503" } : { ok: true };
			},
		},
	});
	w.setGraph("g1", [node("g1", "n1", { lease_epoch: 3 })]);
	return { w, writes, queue: () => w.harness.create(server, M, repair) };
}

test("Given a release mirror failed, when the tracker recovers, then the claim label is cleared exactly once.", async () => {
	const { w, writes, queue } = await mirrorQueue();
	await queue();
	w.advance(120);
	await w.harness.sweep();
	await w.harness.sweep();
	expect(await stateOf(w, M, MKEY)).toBe("repaired");
	expect(writes).toEqual(["release"]);
});

test("Given the node was claimed again before the retry, then the old release is superseded and the new claim is not erased.", async () => {
	const { w, writes, queue } = await mirrorQueue();
	await queue();
	w.setGraph("g1", [node("g1", "n1", { claimed_by: "claude-code", lease_epoch: 4 })]);
	w.advance(120);
	await w.harness.sweep();
	expect(await stateOf(w, M, MKEY)).toBe("superseded");
	expect(writes).toEqual([]);
});

test("a claim or review step is not rewritten after the node was released or completed at the same epoch", async () => {
	const { w, writes } = await mirrorQueue();
	await w.harness.create(server, M, { ...repair, op: "claim" });
	await w.harness.create(server, M, { ...repair, op: "review" });
	w.advance(120);
	await w.harness.sweep();
	w.setGraph("g1", [node("g1", "n1", { state: "completed", claimed_by: "codex", lease_epoch: 3 })]);
	await w.harness.create(server, M, { ...repair, op: "review", target: "notion" });
	w.advance(120);
	await w.harness.sweep();
	expect(await stateOf(w, M, "g1|n1|linear|claim|3")).toBe("superseded");
	expect(await stateOf(w, M, "g1|n1|linear|review|3")).toBe("superseded");
	expect(await stateOf(w, M, "g1|n1|notion|review|3")).toBe("superseded");
	expect(writes).toEqual([]);
});

test("Given repeated failure, when the budget is spent, then the item is dead and listed for the operator.", async () => {
	const { w, queue } = await mirrorQueue(true);
	await queue();
	for (let round = 0; round < 8; round += 1) {
		w.advance(3600);
		await w.harness.sweep();
	}
	expect((await w.harness.features.list(M, { state: "dead" })).map((record) => record.key)).toEqual([MKEY]);
	expect((await w.harness.act(operator, M, MKEY, "requeue", {})).ok).toBe(true);
});

test("Given a client emits a forged mirror warning, when observed, then nothing is queued and no tracker is written.", async () => {
	const { w, writes } = await mirrorQueue();
	await w.harness.observe(ledgerEvent({ kind: "warning", graph_id: "g1", payload: { action: "mirror", target: "linear", op: "release", reason: "forged" } }));
	expect((await w.harness.create(codex, M, repair)).ok).toBe(false);
	w.advance(120);
	await w.harness.sweep();
	expect(await w.harness.features.list(M)).toHaveLength(0);
	expect(writes).toEqual([]);
});
