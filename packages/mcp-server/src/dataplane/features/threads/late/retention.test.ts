import { expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import { sealedRefusal } from "../../../hooks/rooms.ts";
import { hookWorld } from "../../../hooks/testkit.ts";
import { ESCALATION, RETENTION, RETENTION_MODULES } from "./retention.ts";
import { config, delivered, fakeRooms, GRAPH, message, NOW, omp, operator, recordsOf } from "./testkit.ts";

const closedAt = "2026-12-28T11:00:00.000Z";
const retention = { graph_id: GRAPH, closed_at: closedAt, retention_days: 7 };
const key = `${GRAPH}|${closedAt}`;

function setup() {
	const rooms = fakeRooms();
	const task = { state: "completed" };
	const substrate = { ...rooms.substrate, getGraph: async () => ({ nodes: [{ state: task.state }] }) } as unknown as Partial<Substrate>;
	const harness = testHarness([recordsOf("CF-THREADS-03", "current"), recordsOf("CF-THREADS-04", "armed"), recordsOf("CF-THREADS-19", "accepted"), ...RETENTION_MODULES], { now: () => NOW, substrate, config: config() });
	return { rooms, task, harness };
}

test("Given a sealed room, then room_post is refused room-sealed.", async () => {
	const world = hookWorld(RETENTION_MODULES, { getGraph: (async () => ({ nodes: [{ state: "completed" }] })) as unknown as Substrate["getGraph"] });
	await world.seed("CF-THREADS-23", key, "closing", { graphId: GRAPH, threads: [], closedAt, finalDigestId: "d1", retentionDays: 7, sealedAt: null });
	expect(await sealedRefusal(world.engine, GRAPH)).toBeNull();
	await world.seed("CF-THREADS-23", `${GRAPH}|2026-12-28T11:30:00.000Z`, "sealed", { graphId: GRAPH, closedAt: "2026-12-28T11:30:00.000Z" });
	expect((await sealedRefusal(world.engine, GRAPH))?.body["error"]).toBe("room-sealed");
});

test("a landed task's room seals once its final digest is stored", async () => {
	const { harness } = setup();
	await harness.create(operator, RETENTION, retention);
	await harness.create(omp, "CF-THREADS-19", { key: "d1", graphId: GRAPH });
	await harness.sweep();
	await harness.sweep();
	expect(await harness.features.get(RETENTION, key)).toMatchObject({ state: "sealed", data: { finalDigestId: "d1" } });
});

test("Given a reopen during closing, then the room returns to active with its cursors.", async () => {
	const { harness, task } = setup();
	await harness.create(omp, "CF-THREADS-03", { key: "t-room|omp", graphId: GRAPH, lastItemId: "m9" });
	await harness.create(operator, RETENTION, retention);
	await harness.sweep();
	expect((await harness.features.get(RETENTION, key))?.state).toBe("closing");
	task.state = "in_progress";
	await harness.sweep();
	const reopened = await harness.features.get(RETENTION, key);
	expect(reopened?.state).toBe("active");
	expect((await harness.features.get("CF-THREADS-03", "t-room|omp"))?.data).toMatchObject({ lastItemId: "m9" });
});

const CHILD = "ut-abc-00000002";
const escalation = { child_graph_id: CHILD, parent_graph_id: GRAPH, thread_id: "t-room", source_message_id: "b1" };
const blocker = delivered("b1", "omp", "room", CHILD);

function relaySetup(patch = config()) {
	const rooms = fakeRooms({ [CHILD]: [message("b1", "omp", "blocked on the schema")] });
	const harness = testHarness(RETENTION_MODULES, { now: () => NOW, ledger: [blocker], substrate: rooms.substrate, config: patch });
	return { rooms, harness };
}

test("Given a retried escalation, then the parent sees one copy.", async () => {
	const { rooms, harness } = relaySetup();
	await harness.create(omp, ESCALATION, escalation);
	await harness.create(omp, ESCALATION, escalation);
	await harness.sweep();
	expect(rooms.posts.filter((post) => post.graph === GRAPH)).toHaveLength(1);
	expect((await harness.features.get(ESCALATION, `${CHILD}|b1`))?.state).toBe("relayed");
});

test("Given the parent audience is wider than the child scope, then nothing is relayed.", async () => {
	const scope = `graph:${CHILD}`;
	const { rooms, harness } = relaySetup(config({ memoryScope: { registry: new Map([[scope, { scope, kind: "programme", owner: "omp", bank: null }]]), grants: [] } }));
	await harness.create(omp, ESCALATION, escalation);
	expect(rooms.posts).toHaveLength(0);
	expect((await harness.features.get(ESCALATION, `${CHILD}|b1`))?.state).toBe("dropped");
});
