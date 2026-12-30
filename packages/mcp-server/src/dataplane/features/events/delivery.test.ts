import { describe, expect, test } from "bun:test";
import { announcement } from "../../../event-outbox.ts";
import { FabricConsumer, originalMessageId } from "../../../fabric-consumer.ts";
import { MemoryFabricStore } from "../../../fabric-outbox.ts";
import type { NatsDelivery } from "../../../planes/nats.ts";
import type { FeatureDeps } from "../../engine/types.ts";
import { DEAD_LETTER, deadLetterModule, parkDelivery } from "./dead-letter.ts";
import { ledgerEvent, OMP, OPERATOR, read, record, SUBJECT, world } from "./fixtures.testkit.ts";
import { GAP, gapModule } from "./gap.ts";
import { DRAIN_TIMEOUT_MS, REPLAY, replayModule } from "./replay.ts";

const stored = [ledgerEvent("e1", -600_000), ledgerEvent("e2", -500_000), ledgerEvent("e3", -400_000)];
const gaps = () => world((broker) => [gapModule(broker.source)], stored);
const announced = (messages: readonly { msgId: string }[]) => messages.map((message) => message.msgId).sort();

describe("CF-EVENTS-02 gap repair", () => {
	test("Given the broker was down, when it returns, then every stored event is delivered at least once.", async () => {
		const w = gaps();
		w.broker.down = true;
		await w.h.sweep();
		expect(w.broker.messages).toHaveLength(0);
		w.broker.down = false;
		await w.h.sweep();
		expect(announced(w.broker.messages)).toEqual(["evt:e1", "evt:e2", "evt:e3"]);
		expect((await read(w.h, GAP, "FABRIC")).state).toBe("aligned");
	});

	test("Given a republish inside the dedupe window, when the original did arrive, then the consumer sees one copy.", async () => {
		const w = gaps();
		w.broker.refusing = true;
		await w.h.sweep();
		expect((await read(w.h, GAP, "FABRIC")).state).toBe("repairing");
		const note = announcement(ledgerEvent("e1", -600_000));
		w.broker.append(note.subject, note.payload, note.dedupeKey);
		w.broker.refusing = false;
		await w.h.sweep();
		expect(announced(w.broker.messages)).toEqual(["evt:e1", "evt:e2", "evt:e3"]);
	});

	test("a guest's event, which the server never announces, is not republished", async () => {
		const w = world((broker) => [gapModule(broker.source)], [...stored, ledgerEvent("guest", -450_000, { surface: "guest-01" })]);
		await w.h.sweep();
		expect(announced(w.broker.messages)).toEqual(["evt:e1", "evt:e2", "evt:e3"]);
	});

	test("with the event outbox off nothing is scanned or published", async () => {
		const w = world((broker) => [gapModule(broker.source)], stored, { eventOutbox: { enabled: false, sweepS: 300 } });
		await w.h.sweep();
		expect(w.broker.messages).toHaveLength(0);
		expect(await w.h.features.get(GAP, "FABRIC")).toBeNull();
	});

	test("a broker that keeps refusing fails the repair, which resumes when publishing works again", async () => {
		const w = gaps();
		w.broker.refusing = true;
		for (let pass = 0; pass < 3; pass++) await w.h.sweep();
		expect((await read(w.h, GAP, "FABRIC")).state).toBe("failed");
		w.broker.refusing = false;
		await w.h.sweep();
		expect(announced(w.broker.messages)).toEqual(["evt:e1", "evt:e2", "evt:e3"]);
	});
});

async function replayed() {
	const w = world((broker) => [replayModule(broker.source)]);
	w.broker.addConsumer("projector", { filter: SUBJECT, metadata: { replay_safe: "true" } });
	w.broker.append(SUBJECT, { id: "e1" }, "m1");
	w.broker.append(SUBJECT, { id: "e2" }, "m2");
	const effects: string[] = [];
	const consumer = new FabricConsumer(new MemoryFabricStore());
	const apply = async (delivery: NatsDelivery) => {
		const key = delivery.messageId ?? "";
		await consumer.consume("projector", key, async () => {
			effects.push(key);
		});
		await delivery.ack();
	};
	const first = await w.broker.pull("projector", SUBJECT, 10);
	for (const delivery of first) await apply(delivery);
	const created = record(await w.h.create(OPERATOR, REPLAY, { consumer: "projector", generation: 1, fromSeq: 1, reason: "rebuild" }));
	record(await w.h.act(OPERATOR, REPLAY, created.key, "approve"));
	await w.h.sweep();
	expect((await read(w.h, REPLAY, created.key)).state).toBe("replaying");
	return { w, first, apply, effects, key: created.key };
}

describe("CF-EVENTS-03 fenced replay", () => {
	test("Given a consumer is rewound, when an old-generation worker acknowledges, then the cursor does not move.", async () => {
		const { w, first } = await replayed();
		const before = await w.broker.consumer("projector_g1");
		await first[1]?.ack();
		expect(await w.broker.consumer("projector_g1")).toEqual(before);
		expect(before?.ackFloorSeq).toBe(0);
		expect(await w.broker.consumer("projector")).toBeNull();
	});

	test("Given events are redelivered, when applied, then effects are not duplicated.", async () => {
		const { w, apply, effects, key } = await replayed();
		// A dead letter of the first event redriven onto the stream: a new message id around the original one.
		w.broker.append(SUBJECT, { id: "e1" }, "redrive.1.1.m1");
		const again = await w.broker.pull("projector_g1", SUBJECT, 10);
		expect(again).toHaveLength(3);
		for (const delivery of again) await apply(delivery);
		expect(effects).toEqual(["m1", "m2"]);
		await w.h.sweep();
		await w.h.sweep();
		expect((await read(w.h, REPLAY, key)).state).toBe("live");
	});

	test("a filtered consumer goes live although its ack floor never reaches the last sequence of the stream", async () => {
		const w = world((broker) => [replayModule(broker.source)]);
		w.broker.addConsumer("projector", { filter: SUBJECT, metadata: { replay_safe: "true" } });
		w.broker.append(SUBJECT, { id: "e1" }, "m1");
		w.broker.append(`${SUBJECT}.other`, { id: "e2" }, "m2");
		const created = record(await w.h.create(OPERATOR, REPLAY, { consumer: "projector", generation: 1, fromSeq: 1, reason: "rebuild" }));
		record(await w.h.act(OPERATOR, REPLAY, created.key, "approve"));
		await w.h.sweep();
		for (const delivery of await w.broker.pull("projector_g1", SUBJECT, 10)) await delivery.ack();
		await w.h.sweep();
		await w.h.sweep();
		expect((await read(w.h, REPLAY, created.key)).state).toBe("live");
	});

	test("a drained consumer whose new generation cannot be created is resumed after the drain timeout", async () => {
		const w = world((broker) => [replayModule(broker.source)]);
		const old = w.broker.addConsumer("projector", { filter: SUBJECT, metadata: { replay_safe: "true" } });
		w.broker.append(SUBJECT, { id: "e1" }, "m1");
		w.broker.copyConsumer = async () => {
			throw new Error("consumer limit reached");
		};
		const created = record(await w.h.create(OPERATOR, REPLAY, { consumer: "projector", generation: 1, fromSeq: 1, reason: "rebuild" }));
		record(await w.h.act(OPERATOR, REPLAY, created.key, "approve"));
		await w.h.sweep();
		expect((await read(w.h, REPLAY, created.key)).state).toBe("pausing");
		w.advance(DRAIN_TIMEOUT_MS);
		await w.h.sweep();
		expect((await read(w.h, REPLAY, created.key)).state).toBe("live");
		expect(old.paused).toBe(false);
	});

	test("a consumer that has not declared itself replay safe is refused", async () => {
		const w = world((broker) => [replayModule(broker.source)]);
		w.broker.addConsumer("mailer", { filter: SUBJECT });
		const outcome = await w.h.create(OPERATOR, REPLAY, { consumer: "mailer", generation: 1, fromSeq: 1, reason: "rebuild" });
		expect(outcome.ok).toBe(false);
	});
});

const fabricLetters = async () => {
	const store = new MemoryFabricStore();
	let at = 1_000;
	const consumer = new FabricConsumer(store, { maxAttempts: 1, clock: () => at });
	const failing = () =>
		consumer.consume(
			"anda-docs",
			"doc|1",
			async () => {
				throw new Error("upstream unavailable");
			},
			{ subject: SUBJECT, payload: { id: "d1" } },
		);
	await failing();
	const w = world((broker) => [deadLetterModule(broker.source, () => store)]);
	return {
		w,
		failAgain: () => {
			at = Date.parse("2100-01-01T00:00:00.000Z");
			return failing();
		},
	};
};

describe("CF-EVENTS-04 stored consumer letters", () => {
	test("a FabricConsumer dead letter is parked once and redriven with its original subject and payload", async () => {
		const { w, failAgain } = await fabricLetters();
		await w.h.sweep();
		await w.h.sweep();
		const parked = await w.h.features.list(DEAD_LETTER);
		expect(parked).toHaveLength(1);
		const key = parked[0]?.key ?? "";
		// The transient error is triaged and redriven by policy.
		await w.h.sweep();
		expect((await read(w.h, DEAD_LETTER, key)).state).toBe("redriven");
		const copy = w.broker.messages.at(-1);
		expect(copy?.subject).toBe(SUBJECT);
		expect(JSON.parse(copy?.payload ?? "null")).toEqual({ id: "d1" });
		expect(originalMessageId(copy?.msgId ?? "")).toBe("doc|1");
		await failAgain();
		await w.h.sweep();
		// Parked again, and the policy has already classed it for another redrive.
		expect((await read(w.h, DEAD_LETTER, key)).state).toBe("triaged");
		expect(await w.h.features.list(DEAD_LETTER)).toHaveLength(1);
	});
});

const letters = () => {
	const w = world((broker) => [deadLetterModule(broker.source)]);
	w.broker.addConsumer("indexer", { filter: SUBJECT, maxDeliver: 3 });
	w.broker.append(SUBJECT, { id: "e1" }, "m1");
	return w;
};

describe("CF-EVENTS-04 dead letters", () => {
	test("Given a message exceeds its delivery limit, when parked, then redelivery stops and one letter exists.", async () => {
		const w = letters();
		let terminated = 0;
		const delivery: NatsDelivery = {
			subject: SUBJECT,
			payload: "{}",
			streamSequence: 1,
			deliveryCount: 3,
			ack: async () => {},
			term: async () => {
				terminated += 1;
			},
		};
		const context = { features: w.h.features, lock: w.h.lock, deps: {} as FeatureDeps };
		expect(await parkDelivery(w.broker.source, context, "indexer", delivery, "boom")).toBe(true);
		w.broker.requeue({ consumer: "indexer", streamSeq: 1, deliveries: 3 });
		await w.h.sweep();
		expect(terminated).toBe(1);
		expect(await w.h.features.list(DEAD_LETTER)).toHaveLength(1);
	});

	test("Given a redrive succeeds, when it is processed, then the original idempotency key prevents a double effect.", async () => {
		const w = letters();
		const consumer = new FabricConsumer(new MemoryFabricStore());
		let effects = 0;
		const apply = (msgId: string) =>
			consumer.consume("indexer", msgId, async () => {
				effects += 1;
			});
		await apply("m1");
		w.broker.requeue({ consumer: "indexer", streamSeq: 1, deliveries: 3 });
		await w.h.sweep();
		record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "triage", { failureClass: "transient" }));
		expect(record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "redrive")).state).toBe("redriven");
		const copy = w.broker.messages[1];
		expect(copy?.msgId).not.toBe("m1");
		expect((await apply(copy?.msgId ?? "")).outcome).toBe("duplicate");
		expect(effects).toBe(1);
	});

	test("a surface cannot park a letter it describes itself", async () => {
		const w = letters();
		const outcome = await w.h.create(OMP, DEAD_LETTER, { consumer: "indexer", streamSeq: 1, attempts: 3, error: "timeout" });
		expect(outcome).toMatchObject({ ok: false, code: "dataplane.forbidden" });
	});

	test("a redrive that fails again parks the same letter, and only a human discards it", async () => {
		const w = letters();
		w.broker.requeue({ consumer: "indexer", streamSeq: 1, deliveries: 3 });
		await w.h.sweep();
		record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "triage", { failureClass: "poison" }));
		expect((await w.h.act(OMP, DEAD_LETTER, "indexer:1", "redrive")).ok).toBe(false);
		record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "redrive"));
		w.broker.requeue({ consumer: "indexer", streamSeq: 2, deliveries: 3 });
		await w.h.sweep();
		expect((await read(w.h, DEAD_LETTER, "indexer:1")).state).toBe("parked");
		expect(await w.h.features.list(DEAD_LETTER)).toHaveLength(1);
		record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "triage", { failureClass: "poison" }));
		expect((await w.h.features.act(DEAD_LETTER, "indexer:1", "discard", { note: "x" })).ok).toBe(false);
		expect(record(await w.h.act(OPERATOR, DEAD_LETTER, "indexer:1", "discard", { note: "bad input" })).state).toBe("discarded");
	});
});
