/**
 * The `live-steering` event current (ADR 0037): queueing a directive puts one body-free note in the fabric outbox, a replay
 * adds none, and an outbox that is down never fails the queue.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { FabricOutbox, MemoryFabricStore } from "./fabric-outbox.ts";
import { resolveSubject, FABRIC_SUBJECTS } from "./fabric/subjects.ts";
import type { GreptimeClient } from "./greptime.ts";
import { productOfSubject } from "./mesh/products.ts";
import { steeringQueuedMessage, STEERING_QUEUED_SUBJECT } from "./planning/steering-current.ts";
import type { SteeringRecord } from "./planning/steering.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const SECRET_TEXT = "PRIVATE-DIRECTION-MARKER";
const RECORD: SteeringRecord = {
	state: "queued",
	queuedAtMs: 1_000,
	directive: {
		id: "d-1",
		author: { principalId: "person@example", kind: "human" },
		createdAtMs: 900,
		priority: "normal",
		targetSessionId: "ls_target",
		action: "redirect",
		body: SECRET_TEXT,
		conflictsWithActivePlan: false,
	},
};

function world(outbox: FabricOutbox | null) {
	const env = { SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "omp" };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: { append: async () => undefined }, liveSessions: null }, fabricOutbox: outbox } as never);
	const inbox = substrate.steering.inbox;
	if (inbox === null) throw new Error("steering is off");
	inbox.get = (id: string) => (id === RECORD.directive.id ? RECORD : null);
	return substrate;
}

async function published(outbox: FabricOutbox) {
	const seen: Array<{ subject: string; payload: unknown; id: string }> = [];
	await outbox.drainOnce({ publish: async (subject, payload, id) => void seen.push({ subject, payload, id }), deadlineMs: 1_000 });
	return seen;
}

describe("steering event current", () => {
	test("the subject is registered and owned by live-steering", () => {
		expect(resolveSubject(STEERING_QUEUED_SUBJECT, FABRIC_SUBJECTS)).not.toBeNull();
		expect(productOfSubject(STEERING_QUEUED_SUBJECT)?.id).toBe("live-steering");
	});

	test("the note carries ids and codes, never the text or the principal", () => {
		const note = JSON.stringify(steeringQueuedMessage(RECORD));
		expect(note).not.toContain(SECRET_TEXT);
		expect(note).not.toContain("person@example");
		expect(steeringQueuedMessage(RECORD).payload).toEqual({ directive_id: "d-1", session_id: "ls_target", action: "redirect", priority: "normal", author_kind: "human", queued_at_ms: 1_000 });
	});

	test("a queued directive publishes once, however often the hook runs", async () => {
		const outbox = new FabricOutbox(new MemoryFabricStore());
		const substrate = world(outbox);
		await substrate.onSteeringQueued("d-1");
		await substrate.onSteeringQueued("d-1");
		await Bun.sleep(0);
		expect((await published(outbox)).map((entry) => [entry.subject, entry.id])).toEqual([[STEERING_QUEUED_SUBJECT, "steering-queued:d-1"]]);
	});

	test("an outbox that is down or absent never fails the queue", async () => {
		const down = new FabricOutbox({ ...new MemoryFabricStore(), transaction: async () => { throw new Error("outbox down"); } } as never);
		await expect(world(down).onSteeringQueued("d-1")).resolves.toBeUndefined();
		await expect(world(null).onSteeringQueued("d-1")).resolves.toBeUndefined();
		await Bun.sleep(0);
	});
});
