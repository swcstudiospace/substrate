import { expect, test } from "bun:test";
import { merkleProofHex, merkleRootHex, verifyMerkleProofHex } from "@substrate/ledger";
import { eventHash } from "../../../event.ts";
import { OPERATOR, OWNER, PLAN, REVIEWER, node, record, stateOf, world } from "./test-support.ts";

const T = "CF-ULTRATHINK-09";
const E = "CF-ULTRATHINK-16";
const row = (nodeKey: string) => ({ planSessionId: PLAN, system: "plane", nodeKey, title: nodeKey });

test("Given a timeout after the tracker accepted a create, When retried, Then the existing row is adopted.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const saga = record(await w.harness.create(OWNER, T, row("n1")));
	record(await w.harness.act(OWNER, T, saga.key, "claim"));
	w.report("ultrathink.tracker.result", { payload: { saga: saga.key, error: "timeout" } });
	record(await w.harness.act(OWNER, T, saga.key, "fail"));
	w.report("ultrathink.tracker.lookup", { payload: { saga: saga.key, found: true, externalId: "CORE-1" } });
	record(await w.harness.act(OWNER, T, saga.key, "retry"));
	const done = await w.harness.features.get<{ externalId: string }>(T, saga.key);
	expect([done?.state, done?.data.externalId]).toEqual(["reconciled", "CORE-1"]);
});

test("a lookup that finds the row of a failed write adopts it", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const saga = record(await w.harness.create(OWNER, T, row("n1")));
	record(await w.harness.act(OWNER, T, saga.key, "claim"));
	await w.harness.observe(w.report("ultrathink.tracker.result", { payload: { saga: saga.key, error: "timeout" } }));
	expect(await stateOf(w.harness, T, saga.key)).toBe("partial");
	await w.harness.observe(w.report("ultrathink.tracker.lookup", { payload: { saga: saga.key, found: true, externalId: "CORE-1" } }));
	expect(await stateOf(w.harness, T, saga.key)).toBe("reconciled");
});

test("an erasure of memory names its entries, and an entry that is not found blocks it", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const unnamed = await w.harness.create(OWNER, E, { planSessionId: PLAN, surfaces: ["memory"] });
	expect(unnamed.ok ? null : unnamed.code).toBe("dataplane.invalid-input");
	w.loseEntries(1);
	const key = await approved(w, ["memory"]);
	record(await w.harness.act(OPERATOR, E, key, "start"));
	expect(await stateOf(w.harness, E, key)).toBe("blocked");
});

test("Given the worker crashes mid-saga, When restarted, Then only unfinished targets are written.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1"), node("n2")]);
	const first = record(await w.harness.create(OWNER, T, row("n1")));
	const second = record(await w.harness.create(OWNER, T, row("n2")));
	record(await w.harness.act(OWNER, T, first.key, "claim"));
	w.report("ultrathink.tracker.result", { payload: { saga: first.key, externalId: "CORE-1" } });
	record(await w.harness.act(OWNER, T, first.key, "reconcile"));
	const pending = await w.harness.query(OWNER, T, "pending", { planSessionId: PLAN });
	expect(pending.ok && (pending.result as { writes: { key: string }[] }).writes.map((write) => write.key)).toEqual([second.key]);
	expect((await w.harness.act(OWNER, T, first.key, "claim")).ok).toBe(false);
});

async function approved(w: ReturnType<typeof world>, surfaces: string[]): Promise<string> {
	const request = record(await w.harness.create(OWNER, E, { planSessionId: PLAN, surfaces, memoryEntryIds: ["mem-1"] }));
	record(await w.harness.act(OWNER, E, request.key, "approve"));
	return request.key;
}

test("Given an anchored event holds only a digest, When content is erased, Then the inclusion proof still verifies.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const events = ["a", "b", "c"].map((value) => w.report(null, { surface: REVIEWER.surface, payload: { digest: value.repeat(64) } }));
	const anchored = events.map((event) => event.hash);
	const root = merkleRootHex(anchored);
	const proof = merkleProofHex(anchored, 1);
	const key = await approved(w, ["memory", "ledger"]);
	record(await w.harness.act(OPERATOR, E, key, "start"));
	expect(await stateOf(w.harness, E, key)).toBe("erased");
	expect(w.forgotten).toEqual([["mem-1"]]);
	// Hashed again from what the ledger holds after the erasure.
	const held = w.ledger.find((event) => event.id === events[1]?.id);
	if (held === undefined) throw new Error("the erasure removed an anchored event");
	const { hash: _hash, ...stored } = held;
	expect(verifyMerkleProofHex(eventHash(stored), proof, root)).toBe(true);
});

test("Given a crash mid-erase, When resumed, Then finished surfaces are not reprocessed.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const key = await approved(w, ["memory", "local"]);
	w.report("ultrathink.erasure.surface_confirmed", { surface: "substrate", writer: "server", payload: { erasure: key, surface: "memory" } });
	record(await w.harness.act(OPERATOR, E, key, "start"));
	expect(await stateOf(w.harness, E, key)).toBe("erasing");
	w.report("ultrathink.erasure.surface_confirmed", { payload: { erasure: key, surface: "local" } });
	await w.harness.sweep();
	expect(await stateOf(w.harness, E, key)).toBe("erased");
	expect(w.forgotten).toEqual([]);
});
