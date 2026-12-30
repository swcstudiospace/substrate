/**
 * The idempotent consumer kit (MF3). Acceptance tests run on the in-memory adapter. The Postgres block runs only when
 * SUBSTRATE_TEST_PG_URL is set, against a database where migration step 65 can be applied:
 *
 *   SUBSTRATE_TEST_PG_URL=postgres://… bun test fabric-consumer
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FabricConsumer } from "./fabric-consumer.ts";
import { MemoryFabricStore, PostgresFabricStore } from "./fabric-outbox.ts";
import { MIGRATION_STEPS, migrationStatements } from "./index-migrations.ts";
import { REDACTED } from "./redact.ts";

const clock = (): number => 5_000;

function recordingSleep(): { sleep: (ms: number) => Promise<void>; waits: number[] } {
	const waits: number[] = [];
	return {
		waits,
		sleep: (ms: number): Promise<void> => {
			waits.push(ms);
			return Promise.resolve();
		},
	};
}

describe("consume", () => {
	test("a duplicate delivery produces one side effect", async () => {
		const store = new MemoryFabricStore();
		const consumer = new FabricConsumer(store, { clock, sleep: recordingSleep().sleep });
		let effects = 0;
		const apply = async (): Promise<void> => {
			effects++;
		};

		expect(await consumer.consume("projector", "msg-1", apply)).toEqual({ outcome: "applied", attempts: 1 });
		expect(await consumer.consume("projector", "msg-1", apply)).toEqual({ outcome: "duplicate", attempts: 0 });
		expect(effects).toBe(1);
		expect(store.deadLetters()).toEqual([]);
	});

	test("a handler that fails on every attempt dead-letters once, with its error redacted, and a redelivery adds no second row", async () => {
		const store = new MemoryFabricStore();
		const { sleep, waits } = recordingSleep();
		const consumer = new FabricConsumer(store, { clock, sleep, maxAttempts: 3 });
		let calls = 0;
		const failing = async (): Promise<void> => {
			calls++;
			throw new Error("upstream refused: password: hunter2");
		};

		expect(await consumer.consume("projector", "msg-2", failing)).toEqual({ outcome: "dead-lettered", attempts: 3 });
		expect(calls).toBe(3);
		expect(store.deadLetters()).toEqual([
			{ consumer: "projector", dedupeKey: "msg-2", attempts: 3, error: `upstream refused: password: ${REDACTED}`, failedAt: 5_000 },
		]);

		expect(await consumer.consume("projector", "msg-2", failing)).toEqual({ outcome: "dead-lettered", attempts: 3 });
		expect(store.deadLetters()).toHaveLength(1);
		expect(waits).toEqual([200, 400, 200, 400]);
	});

	test("five attempts by default, and the wait doubles per attempt and stops at the cap", async () => {
		const store = new MemoryFabricStore();
		const { sleep, waits } = recordingSleep();
		const consumer = new FabricConsumer(store, { clock, sleep, baseDelayMs: 100, maxDelayMs: 250 });
		let calls = 0;
		const failing = async (): Promise<void> => {
			calls++;
			throw new Error("still down");
		};

		expect(await consumer.consume("projector", "msg-3", failing)).toEqual({ outcome: "dead-lettered", attempts: 5 });
		expect(calls).toBe(5);
		expect(waits).toEqual([100, 200, 250, 250]);
		expect(store.deadLetters()).toHaveLength(1);
	});

	test("a handler that fails twice and then succeeds applies once with no dead letter", async () => {
		const store = new MemoryFabricStore();
		const { sleep, waits } = recordingSleep();
		const consumer = new FabricConsumer(store, { clock, sleep, baseDelayMs: 100 });
		let calls = 0;
		let effects = 0;
		const flaky = async (): Promise<void> => {
			calls++;
			if (calls <= 2) throw new Error("transient");
			effects++;
		};

		expect(await consumer.consume("projector", "msg-4", flaky)).toEqual({ outcome: "applied", attempts: 3 });
		expect(effects).toBe(1);
		expect(waits).toEqual([100, 200]);
		expect(store.deadLetters()).toEqual([]);
		expect(await consumer.consume("projector", "msg-4", flaky)).toEqual({ outcome: "duplicate", attempts: 0 });
		expect(effects).toBe(1);
	});
});

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim() ?? "";
if (!PG_URL) console.log("skipped: fabric consumer Postgres tests need SUBSTRATE_TEST_PG_URL (migration step 65)");
const describeLive = PG_URL ? describe : describe.skip;

describeLive("fabric consumer on Postgres", () => {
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

	test("a duplicate delivery produces one side effect", async () => {
		const consumer = new FabricConsumer(new PostgresFabricStore(sql), { clock, sleep: recordingSleep().sleep });
		const consumerName = `dup-${run}`;
		let effects = 0;
		const apply = async (): Promise<void> => {
			effects++;
		};

		expect(await consumer.consume(consumerName, "msg-1", apply)).toEqual({ outcome: "applied", attempts: 1 });
		expect(await consumer.consume(consumerName, "msg-1", apply)).toEqual({ outcome: "duplicate", attempts: 0 });
		expect(effects).toBe(1);
	});

	test("a handler that fails on every attempt writes exactly one dead-letter row with redacted text", async () => {
		const consumer = new FabricConsumer(new PostgresFabricStore(sql), { clock, sleep: recordingSleep().sleep, maxAttempts: 2 });
		const consumerName = `dlq-${run}`;
		const failing = async (): Promise<void> => {
			throw new Error("upstream refused: password: hunter2");
		};

		expect(await consumer.consume(consumerName, "msg-2", failing)).toEqual({ outcome: "dead-lettered", attempts: 2 });
		expect(await consumer.consume(consumerName, "msg-2", failing)).toEqual({ outcome: "dead-lettered", attempts: 2 });
		const rows = await sql`select attempts, error from fabric_dlq where consumer = ${consumerName} and dedupe_key = ${"msg-2"}`;
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ attempts: 2, error: `upstream refused: password: ${REDACTED}` });
	});
});
