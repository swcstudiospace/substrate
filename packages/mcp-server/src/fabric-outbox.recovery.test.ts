/**
 * Outbox relay crash recovery with dedupe keys (v1.19 phase 129, XFD-02).
 *
 * Kill-and-resume: a relay publishes part of a batch and dies before its marks commit. A fresh relay over the same store
 * resumes. Every row is published again under its own dedupe key; the broker double drops repeats inside its duplicate
 * window (as JetStream does with `Nats-Msg-Id`), a broker that redelivers anyway is absorbed by the consumer's dedupe, and
 * every row is applied exactly once. Row counts are checked before and after.
 */
import { describe, expect, test } from "bun:test";
import { FabricConsumer } from "./fabric-consumer.ts";
import { type FabricTx, FabricOutbox, MemoryFabricStore } from "./fabric-outbox.ts";
import { FabricRelay } from "./planes/nats.ts";

/** A store whose process "dies" during the mark of the Nth row: the mark throws, so the drain's batch rolls back. */
class CrashingStore extends MemoryFabricStore {
	marks = 0;
	crashAtMark: number | null = null;

	override async markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void> {
		this.marks += 1;
		if (this.crashAtMark !== null && this.marks === this.crashAtMark) throw new Error("process killed mid-drain");
		await super.markPublished(tx, id, publishedAt);
	}
}

/** A broker double with JetStream's duplicate detection: a msgId seen inside the window is accepted but not stored again. */
class DedupingBroker {
	readonly stream: { subject: string; payload: unknown; msgId: string }[] = [];
	readonly attempts: string[] = [];
	private readonly seen = new Set<string>();

	constructor(private readonly dedupe: boolean) {}

	publish = async (subject: string, payload: unknown, msgId: string): Promise<void> => {
		this.attempts.push(msgId);
		if (this.dedupe && this.seen.has(msgId)) return;
		this.seen.add(msgId);
		this.stream.push({ subject, payload, msgId });
	};
}

async function seed(outbox: FabricOutbox, n: number): Promise<void> {
	await outbox.transaction(async (tx) => {
		for (let i = 1; i <= n; i++) await outbox.enqueue(tx, { dedupeKey: `evt:${i}`, subject: "fabric.ledger.event.note", payload: { i } });
	});
}

async function applyAll(store: MemoryFabricStore, broker: DedupingBroker): Promise<string[]> {
	const consumer = new FabricConsumer(store, { sleep: async () => {} });
	const applied: string[] = [];
	for (const message of broker.stream) {
		await consumer.consume("ledger_mirror", message.msgId, async () => {
			applied.push(message.msgId);
		});
	}
	return applied;
}

describe("relay crash recovery (kill and resume)", () => {
	for (const dedupe of [true, false]) {
		test(`every row publishes again under its own key and applies once (broker dedupe ${dedupe ? "on" : "off"})`, async () => {
			const store = new CrashingStore();
			await seed(new FabricOutbox(store), 5);
			expect((await new FabricOutbox(store).lag()).pending).toBe(5);

			const broker = new DedupingBroker(dedupe);
			store.crashAtMark = 3;
			const crashed = new FabricRelay({ outbox: new FabricOutbox(store), publish: broker.publish, intervalMs: 1_000, deadlineMs: 1_000 });
			expect(await crashed.tick()).toBeNull();
			expect(crashed.drained).toBe(false);
			// Three publishes reached the broker; the marks rolled back with the batch.
			expect(broker.attempts).toEqual(["evt:1", "evt:2", "evt:3"]);
			expect((await new FabricOutbox(store).lag()).pending).toBe(5);

			store.crashAtMark = null;
			const resumed = new FabricRelay({ outbox: new FabricOutbox(store), publish: broker.publish, intervalMs: 1_000, deadlineMs: 1_000 });
			expect(await resumed.tick()).toMatchObject({ claimed: 5, published: 5, failed: 0 });
			expect(resumed.drained).toBe(true);
			expect((await new FabricOutbox(store).lag()).pending).toBe(0);

			// Every attempt used the row's own dedupe key.
			expect([...new Set(broker.attempts)].sort()).toEqual(["evt:1", "evt:2", "evt:3", "evt:4", "evt:5"]);
			expect(broker.stream.length).toBe(dedupe ? 5 : 8);

			const applied = await applyAll(store, broker);
			expect(applied.sort()).toEqual(["evt:1", "evt:2", "evt:3", "evt:4", "evt:5"]);
			expect(store.outboxRows().every((row) => row.publishedAt !== null)).toBe(true);
		});
	}

	test("a resumed relay never republishes rows that were already marked before the crash", async () => {
		const store = new CrashingStore();
		await seed(new FabricOutbox(store), 4);
		const broker = new DedupingBroker(true);
		await new FabricOutbox(store).drainOnce({ publish: broker.publish, batch: 2, deadlineMs: 1_000 });
		store.crashAtMark = store.marks + 1;
		await new FabricOutbox(store).drainOnce({ publish: broker.publish, batch: 2, deadlineMs: 1_000 }).catch(() => {});
		store.crashAtMark = null;
		broker.attempts.length = 0;
		await new FabricOutbox(store).drainOnce({ publish: broker.publish, deadlineMs: 1_000 });
		expect(broker.attempts).toEqual(["evt:3", "evt:4"]);
	});
});
