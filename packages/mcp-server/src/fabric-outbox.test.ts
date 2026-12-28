/**
 * The transactional outbox (MF2). Acceptance tests run on the in-memory adapter. The Postgres block runs only when
 * SUBSTRATE_TEST_PG_URL is set, against a database where migration step 65 can be applied:
 *
 *   SUBSTRATE_TEST_PG_URL=postgres://… bun test fabric-outbox
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FabricConsumer } from "./fabric-consumer.ts";
import {
	FabricOutbox,
	MemoryFabricStore,
	PostgresFabricStore,
	type FabricTx,
	type Publish,
} from "./fabric-outbox.ts";
import { MIGRATION_STEPS, migrationStatements } from "./index-migrations.ts";
import { REDACTED } from "./redact.ts";

const clock = (): number => 1_000;
const noSleep = (): Promise<void> => Promise.resolve();

describe("enqueue", () => {
	test("enqueue inside a rolled-back transaction leaves no outbox row", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		await expect(
			outbox.transaction(async (tx) => {
				await outbox.enqueue(tx, { dedupeKey: "lease-1", subject: "fabric.graph.lease", payload: { graph: "g1" } });
				throw new Error("producer's write failed after enqueue");
			}),
		).rejects.toThrow("producer's write failed after enqueue");
		expect(store.outboxRows()).toEqual([]);
	});

	test("the same enqueue in a committed transaction leaves one pending row", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "lease-1", subject: "fabric.graph.lease", payload: { graph: "g1" } });
		});
		expect(store.outboxRows()).toEqual([
			{ id: 1, dedupeKey: "lease-1", subject: "fabric.graph.lease", payload: { graph: "g1" }, publishedAt: null, attempts: 0, lastError: null },
		]);
	});

	test("a second enqueue with the same dedupe key inserts nothing", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		const message = { dedupeKey: "lease-1", subject: "fabric.graph.lease", payload: { graph: "g1" } };
		const inserted = await outbox.transaction(async (tx) => [await outbox.enqueue(tx, message), await outbox.enqueue(tx, message)]);
		expect(inserted).toEqual([true, false]);
		expect(store.outboxRows()).toHaveLength(1);
	});
});

describe("drainOnce", () => {
	test("publishes each pending row exactly once and marks it published", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "k-a", subject: "fabric.a", payload: { n: 1 } });
			await outbox.enqueue(tx, { dedupeKey: "k-b", subject: "fabric.b", payload: { n: 2 } });
		});
		const published: Array<{ subject: string; payload: unknown; msgId: string }> = [];
		const publish: Publish = async (subject, payload, msgId) => {
			published.push({ subject, payload, msgId });
		};

		expect(await outbox.drainOnce({ publish, deadlineMs: 1000 })).toEqual({ claimed: 2, published: 2, failed: 0, shed: 0, deferred: 0 });
		expect(published).toEqual([
			{ subject: "fabric.a", payload: { n: 1 }, msgId: "k-a" },
			{ subject: "fabric.b", payload: { n: 2 }, msgId: "k-b" },
		]);
		expect(store.outboxRows().map((row) => row.publishedAt)).toEqual([1_000, 1_000]);

		expect(await outbox.drainOnce({ publish, deadlineMs: 1000 })).toEqual({ claimed: 0, published: 0, failed: 0, shed: 0, deferred: 0 });
		expect(published).toHaveLength(2);
	});

	test("a publish that throws is recorded on its row, with redacted text, and retried by the next drain", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "k-1", subject: "fabric.a", payload: {} });
		});
		const failing: Publish = async () => {
			throw new Error("broker refused: password: hunter2");
		};
		expect(await outbox.drainOnce({ publish: failing, deadlineMs: 1000 })).toEqual({ claimed: 1, published: 0, failed: 1, shed: 0, deferred: 0 });
		expect(store.outboxRows()[0]).toMatchObject({ publishedAt: null, attempts: 1, lastError: `broker refused: password: ${REDACTED}` });

		const delivered: string[] = [];
		const recovered: Publish = async (_subject, _payload, msgId) => {
			delivered.push(msgId);
		};
		expect(await outbox.drainOnce({ publish: recovered, deadlineMs: 1000 })).toEqual({ claimed: 1, published: 1, failed: 0, shed: 0, deferred: 0 });
		expect(delivered).toEqual(["k-1"]);
	});

	test("a publish that outlasts the deadline is recorded as a failure and its row stays pending", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "k-slow", subject: "fabric.a", payload: {} });
		});
		const { promise: neverSettles } = Promise.withResolvers<void>();
		const hung: Publish = () => neverSettles;

		expect(await outbox.drainOnce({ publish: hung, deadlineMs: 20 })).toEqual({ claimed: 1, published: 0, failed: 1, shed: 0, deferred: 0 });
		expect(store.outboxRows()[0]).toMatchObject({ publishedAt: null, attempts: 1 });
		expect(store.outboxRows()[0]?.lastError).toContain("deadline of 20ms exceeded");
	});

	test("publish succeeds but the mark fails: the next drain republishes under the same dedupe key and the consumer applies it once", async () => {
		class MarkFailsOnce extends MemoryFabricStore {
			private armed = true;

			override async markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void> {
				if (this.armed) {
					this.armed = false;
					throw new Error("connection reset before the mark committed");
				}
				await super.markPublished(tx, id, publishedAt);
			}
		}
		const store = new MarkFailsOnce();
		const outbox = new FabricOutbox(store, { clock });
		// The consumer keeps its own store: a publish runs while the drain holds its transaction, so it must not reuse this one.
		const consumerStore = new MemoryFabricStore();
		const consumer = new FabricConsumer(consumerStore, { clock, sleep: noSleep });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "lease-7", subject: "fabric.graph.lease", payload: { graph: "g7" } });
		});

		const publishedIds: string[] = [];
		const effects: string[] = [];
		const outcomes: string[] = [];
		const publish: Publish = async (_subject, _payload, msgId) => {
			publishedIds.push(msgId);
			const result = await consumer.consume("graph-projector", msgId, async () => {
				effects.push(msgId);
			});
			outcomes.push(result.outcome);
		};

		await expect(outbox.drainOnce({ publish, deadlineMs: 1000 })).rejects.toThrow("connection reset before the mark committed");
		expect(store.outboxRows()[0]?.publishedAt ?? null).toBeNull();

		expect(await outbox.drainOnce({ publish, deadlineMs: 1000 })).toEqual({ claimed: 1, published: 1, failed: 0, shed: 0, deferred: 0 });
		expect(publishedIds).toEqual(["lease-7", "lease-7"]);
		expect(effects).toEqual(["lease-7"]);
		expect(outcomes).toEqual(["applied", "duplicate"]);
		expect(store.outboxRows()[0]?.publishedAt).toBe(1_000);
	});
});

describe("pendingLag on the in-memory store", () => {
	test("an empty outbox reads zero pending and no oldest row, not an error", async () => {
		expect(await new MemoryFabricStore().pendingLag()).toEqual({ pending: 0, oldestCreatedAt: null });
	});

	test("counts unpublished rows and reports the earliest creation time among them", async () => {
		const store = new MemoryFabricStore();
		const early = new FabricOutbox(store, { clock: () => 1_000 });
		const late = new FabricOutbox(store, { clock: () => 2_000 });
		await early.transaction((tx) => early.enqueue(tx, { dedupeKey: "lag-1", subject: "fabric.test", payload: {} }));
		await late.transaction((tx) => late.enqueue(tx, { dedupeKey: "lag-2", subject: "fabric.test", payload: {} }));
		expect(await store.pendingLag()).toEqual({ pending: 2, oldestCreatedAt: 1_000 });
	});

	test("a later-id row with an older created_at reports the older age, not the lowest id's", async () => {
		const store = new MemoryFabricStore();
		const skewed = new FabricOutbox(store, { clock: () => 9_000 });
		const honest = new FabricOutbox(store, { clock: () => 1_000 });
		await skewed.transaction((tx) => skewed.enqueue(tx, { dedupeKey: "lag-skew-first", subject: "fabric.test", payload: {} }));
		await honest.transaction((tx) => honest.enqueue(tx, { dedupeKey: "lag-skew-second", subject: "fabric.test", payload: {} }));
		expect(await store.pendingLag()).toEqual({ pending: 2, oldestCreatedAt: 1_000 });
	});

	test("a published row leaves the count, and the oldest moves to the next pending row", async () => {
		const store = new MemoryFabricStore();
		const early = new FabricOutbox(store, { clock: () => 1_000 });
		const late = new FabricOutbox(store, { clock: () => 2_000 });
		await early.transaction((tx) => early.enqueue(tx, { dedupeKey: "lag-3", subject: "fabric.test", payload: {} }));
		await late.transaction((tx) => late.enqueue(tx, { dedupeKey: "lag-4", subject: "fabric.test", payload: {} }));
		const publishOnlyFirst: Publish = async (_subject, _payload, msgId) => {
			if (msgId !== "lag-3") throw new Error("not this one");
		};
		await early.drainOnce({ publish: publishOnlyFirst, deadlineMs: 500 });
		expect(await store.pendingLag()).toEqual({ pending: 1, oldestCreatedAt: 2_000 });
	});

	test("a read inside an open transaction sees the last committed state, not the uncommitted row", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock: () => 1_000 });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "lag-open", subject: "fabric.test", payload: {} });
			expect(await store.pendingLag()).toEqual({ pending: 0, oldestCreatedAt: null });
		});
		expect(await store.pendingLag()).toEqual({ pending: 1, oldestCreatedAt: 1_000 });
	});
});

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim() ?? "";
if (!PG_URL) console.log("skipped: fabric outbox Postgres tests need SUBSTRATE_TEST_PG_URL (migration step 65)");
const describeLive = PG_URL ? describe : describe.skip;

describeLive("pendingLag on Postgres", () => {
	const run = crypto.randomUUID();
	let sql: SQL;

	beforeAll(async () => {
		sql = new SQL(PG_URL);
		for (const name of ["fabric_outbox_consumer_kit", "fabric_dlq_message"]) {
			const step = MIGRATION_STEPS.find((candidate) => candidate.name === name);
			if (!step) throw new Error(`migration step ${name} is missing`);
			for (const statement of migrationStatements(step.sql)) await sql.unsafe(statement);
		}
	});

	afterAll(async () => {
		await sql.close();
	});

	test("one read counts only unpublished rows and reports the earliest creation time among them", async () => {
		await sql`update fabric_outbox set published_at = now() where published_at is null`;
		const store = new PostgresFabricStore(sql);
		expect(await store.pendingLag()).toEqual({ pending: 0, oldestCreatedAt: null });
		await new FabricOutbox(store, { clock: () => 5_000 }).transaction((tx) => new FabricOutbox(store, { clock: () => 5_000 }).enqueue(tx, { dedupeKey: `lag-a-${run}`, subject: "fabric.test", payload: {} }));
		await new FabricOutbox(store, { clock: () => 9_000 }).transaction((tx) => new FabricOutbox(store, { clock: () => 9_000 }).enqueue(tx, { dedupeKey: `lag-b-${run}`, subject: "fabric.test", payload: {} }));
		expect(await store.pendingLag()).toEqual({ pending: 2, oldestCreatedAt: 5_000 });
		await sql`update fabric_outbox set published_at = now() where dedupe_key = ${`lag-a-${run}`}`;
		expect(await store.pendingLag()).toEqual({ pending: 1, oldestCreatedAt: 9_000 });
	});

	test("a later-id row with an older created_at reports the older age, not the lowest id's", async () => {
		await sql`update fabric_outbox set published_at = now() where published_at is null`;
		const store = new PostgresFabricStore(sql);
		await new FabricOutbox(store, { clock: () => 9_000 }).transaction((tx) => new FabricOutbox(store, { clock: () => 9_000 }).enqueue(tx, { dedupeKey: `lag-skew-first-${run}`, subject: "fabric.test", payload: {} }));
		await new FabricOutbox(store, { clock: () => 1_000 }).transaction((tx) => new FabricOutbox(store, { clock: () => 1_000 }).enqueue(tx, { dedupeKey: `lag-skew-second-${run}`, subject: "fabric.test", payload: {} }));
		expect(await store.pendingLag()).toEqual({ pending: 2, oldestCreatedAt: 1_000 });
	});
});

describeLive("fabric outbox on Postgres", () => {
	const run = crypto.randomUUID();
	let sql: SQL;

	beforeAll(async () => {
		sql = new SQL(PG_URL);
		for (const name of ["fabric_outbox_consumer_kit", "fabric_dlq_message"]) {
			const step = MIGRATION_STEPS.find((candidate) => candidate.name === name);
			if (!step) throw new Error(`migration step ${name} is missing`);
			for (const statement of migrationStatements(step.sql)) await sql.unsafe(statement);
		}
	});

	afterAll(async () => {
		await sql.close();
	});

	test("enqueue inside a rolled-back transaction leaves no row", async () => {
		const outbox = new FabricOutbox(new PostgresFabricStore(sql), { clock });
		const key = `rollback-${run}`;
		await expect(
			outbox.transaction(async (tx) => {
				await outbox.enqueue(tx, { dedupeKey: key, subject: "fabric.test", payload: { n: 1 } });
				throw new Error("rollback on purpose");
			}),
		).rejects.toThrow("rollback on purpose");
		expect(await sql`select 1 from fabric_outbox where dedupe_key = ${key}`).toHaveLength(0);
	});

	test("a failed mark republishes under the same dedupe key and the consumer applies it once", async () => {
		class MarkFailsOnce extends PostgresFabricStore {
			failingId: number | null = null;

			override async markPublished(tx: FabricTx, id: number, publishedAt: number): Promise<void> {
				if (id === this.failingId) {
					this.failingId = null;
					throw new Error("connection reset before the mark committed");
				}
				await super.markPublished(tx, id, publishedAt);
			}
		}
		const key = `mark-${run}`;
		const store = new MarkFailsOnce(sql);
		const outbox = new FabricOutbox(store, { clock });
		const consumer = new FabricConsumer(new PostgresFabricStore(sql), { clock, sleep: noSleep });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: key, subject: "fabric.test", payload: { n: 2 } });
		});
		const [row] = await sql`select id from fabric_outbox where dedupe_key = ${key}`;
		store.failingId = Number(row?.id);

		const publishedIds: string[] = [];
		const outcomes: string[] = [];
		const publish: Publish = async (_subject, _payload, msgId) => {
			if (msgId !== key) return;
			publishedIds.push(msgId);
			const result = await consumer.consume(`outbox-test-${run}`, msgId, async () => {});
			outcomes.push(result.outcome);
		};

		await expect(outbox.drainOnce({ publish, batch: 1000, deadlineMs: 5000 })).rejects.toThrow("connection reset");
		const second = await outbox.drainOnce({ publish, batch: 1000, deadlineMs: 5000 });
		expect(second.published).toBeGreaterThanOrEqual(1);
		expect(publishedIds).toEqual([key, key]);
		expect(outcomes).toEqual(["applied", "duplicate"]);
		const rows = await sql`select published_at from fabric_outbox where dedupe_key = ${key}`;
		expect(rows[0]?.published_at).not.toBeNull();
	});
});
