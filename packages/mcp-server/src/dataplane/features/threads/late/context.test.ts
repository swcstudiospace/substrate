import { expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import { CONTEXT_MODULES, DIGEST, SLICE } from "./context.ts";
import { FORGET, forgetModules } from "./forget.ts";
import { codex, config, delivered, event, fakeRooms, GRAPH, message, NOW, omp, operator } from "./testkit.ts";

const long = "x".repeat(400);
const sliceInput = { graph_id: GRAPH, session_id: "s1", newest_item_id: "m3", token_budget: 120 };

function setup(patch = config()) {
	const rooms = fakeRooms({ [GRAPH]: [message("m1", "human:Op", "stop the deploy", true), message("m2", "codex", long), message("m3", "codex", long)] });
	const forgotten: string[] = [];
	const substrate = {
		...rooms.substrate,
		writeMemory: async () => ({ entry: { id: "mem-1" }, reason: "ok" }),
		memoryForget: async (request: { entry_ids: string[] }) => {
			forgotten.push(...request.entry_ids);
			return {};
		},
	} as unknown as Partial<Substrate>;
	const harness = testHarness([...CONTEXT_MODULES, ...forgetModules({ salts: () => null })], {
		now: () => NOW,
		ledger: [event("ev-forget", { action: "memory.forget", forget_id: "fg-1" }), delivered("m1", "human:Op"), delivered("m2", "codex"), delivered("m3", "codex")],
		substrate,
		config: patch,
	});
	return { rooms, harness, forgotten };
}

test("Given more unread than the budget, then the slice reports the omitted count and keeps operator instructions.", async () => {
	const { harness } = setup();
	const made = await harness.create(omp, SLICE, sliceInput);
	expect(made).toMatchObject({ ok: true, record: { data: { messageIds: ["m1", "m3"], omitted: 1 } } });
});

test("Given access was revoked since assembly, then nothing is injected.", async () => {
	const { harness, rooms } = setup();
	await harness.create(omp, SLICE, sliceInput);
	rooms.revoked.add("omp");
	expect((await harness.act(omp, SLICE, "s1|m3", "inject")).ok).toBe(false);
	expect(await harness.query(omp, SLICE, "messages", { key: "s1|m3" })).toMatchObject({ result: { messages: [] } });
});

const proposalInput = { graph_id: GRAPH, thread_id: "t-room", from_item_id: "m2", to_item_id: "m3", claims: [{ text: "ship on Friday", cites: ["m2"] }] };

test("Given overlapping digest runs, then one digest per range is stored.", async () => {
	const { harness } = setup();
	await Promise.all([harness.create(omp, DIGEST, proposalInput), harness.create(codex, DIGEST, proposalInput)]);
	const digests = await harness.features.list(DIGEST);
	expect(digests).toHaveLength(1);
	expect(digests[0]?.state).toBe("cited");
});

test("Given a surface without the task grant, then it recalls no digest even with Delta down.", async () => {
	const scope = `graph:${GRAPH}`;
	const { harness, rooms } = setup(config({ memoryScope: { registry: new Map([[scope, { scope, kind: "programme", owner: "codex", bank: null }]]), grants: [] } }));
	await harness.create(omp, DIGEST, proposalInput);
	await harness.act(codex, DIGEST, "t-room|m2|m3", "confirm");
	rooms.boxes.clear();
	expect(await harness.query(codex, DIGEST, "recall", { graph_id: GRAPH })).toMatchObject({ result: { digests: [{ key: "t-room|m2|m3" }] } });
	expect(await harness.query(omp, DIGEST, "recall", { graph_id: GRAPH })).toMatchObject({ result: { digests: [] } });
});

test("Given a cited item is forgotten, then the digest is withdrawn from recall.", async () => {
	const { harness, forgotten } = setup();
	await harness.create(omp, DIGEST, proposalInput);
	expect((await harness.act(codex, DIGEST, "t-room|m2|m3", "confirm")).ok).toBe(true);
	expect(await harness.query(omp, DIGEST, "recall", { graph_id: GRAPH })).toMatchObject({ result: { digests: [{ key: "t-room|m2|m3" }] } });
	await harness.create(operator, FORGET, { forget_id: "fg-1", graph_id: GRAPH, thread_id: "t-room", message_id: "m2" });
	await harness.sweep();
	expect(await harness.query(omp, DIGEST, "recall", { graph_id: GRAPH })).toMatchObject({ result: { digests: [] } });
	expect(forgotten).toContain("mem-1");
});
