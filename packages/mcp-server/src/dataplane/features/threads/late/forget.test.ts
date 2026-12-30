import { expect, test } from "bun:test";
import type { MessageCommitment } from "../../../catalogue/threads.ts";
import { testHarness } from "../../../engine/testing.ts";
import { COMMITMENT, FORGET, forgetModules, WITHHELD } from "./forget.ts";
import { codex, config, delivered, event, fakeRooms, GRAPH, memoryStore, message, NOW, omp, operator } from "./testkit.ts";

const forgetNote = event("ev-forget", { action: "memory.forget", forget_id: "fg-1" });
const tombstone = { forget_id: "fg-1", graph_id: GRAPH, thread_id: "t-room", message_id: "m1" };

function setup(text = "the launch code is amber") {
	const rooms = fakeRooms({ [GRAPH]: [message("m1", "omp", text)] });
	const salts = memoryStore();
	const harness = testHarness(forgetModules({ salts: () => salts.store }), { now: () => NOW, ledger: [forgetNote, delivered("m1", "omp")], substrate: rooms.substrate, config: config() });
	return { rooms, salts, harness };
}

test("Given a forgotten message, when room_read runs, then its text is withheld even if Delta still returns it.", async () => {
	const { harness } = setup();
	expect((await harness.create(operator, FORGET, tombstone)).ok).toBe(true);
	const read = await harness.query(codex, FORGET, "room_read", { graph_id: GRAPH, source: "room" });
	expect(read).toMatchObject({ ok: true, result: { messages: [{ message_id: "m1", text: WITHHELD }] } });
});

test("Given Delta cannot delete, then the receipt never claims completion.", async () => {
	const { harness } = setup();
	await harness.create(operator, FORGET, tombstone);
	await harness.sweep();
	const receipt = await harness.query(operator, FORGET, "receipt", { forget_id: "fg-1" });
	expect(receipt).toMatchObject({ ok: true, result: { complete: false, not_reached: ["delta threads"], unreached_message_ids: ["m1"] } });
});

test("Given an altered Delta item, when verified, then the commitment mismatches.", async () => {
	const { harness, rooms } = setup();
	await harness.observe(delivered("m1", "omp"));
	const input = { thread_id: "t-room", message_id: "m1" };
	expect(await harness.query(omp, COMMITMENT, "verify", input)).toMatchObject({ result: { verdict: "match" } });
	rooms.boxes.set(GRAPH, [message("m1", "omp", "the launch code is green")]);
	expect(await harness.query(omp, COMMITMENT, "verify", input)).toMatchObject({ result: { verdict: "mismatch" } });
});

test("Given the salt is erased, then the ledger still verifies and the text is unguessable from it.", async () => {
	const { harness, salts } = setup("yes");
	await harness.observe(delivered("m1", "omp"));
	const before = await harness.features.get<MessageCommitment>(COMMITMENT, "t-room|m1");
	await harness.create(operator, FORGET, tombstone);
	const after = await harness.features.get<MessageCommitment>(COMMITMENT, "t-room|m1");
	expect(after?.state).toBe("erased");
	expect(salts.objects.size).toBe(0);
	expect(after?.data.commitment).toBe(before?.data.commitment ?? "");
	expect(JSON.stringify(after?.data)).not.toContain('"yes"');
	expect(await harness.query(omp, COMMITMENT, "verify", { thread_id: "t-room", message_id: "m1" })).toMatchObject({ result: { verdict: "unverifiable-salt-erased" } });
});
