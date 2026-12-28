/**
 * The receipt store adapters against one contract. The in-memory adapter runs it always. The Postgres adapter runs the same
 * cases against the real `memory_receipts` table (migration step 66 in `MIGRATION_STEPS`) and skips without a database:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test memory-receipts-store
 *
 * Point the variable at a disposable database. Every key is namespaced to one run by a marker, and the rows the cases wrote are
 * deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { MIGRATION_STEPS } from "./index-migrations.ts";
import { sha256Hex } from "./event.ts";
import {
	InMemoryMemoryReceiptStore,
	MemoryReceiptStoreError,
	PostgresMemoryReceiptStore,
	RECEIPT_FIND_SQL,
	RECEIPT_INSERT_SQL,
	RECEIPT_LOG_SQL,
} from "./memory-receipts-store.ts";
import type { MemoryReceipt, MemoryReceiptStore } from "./memory-receipts.ts";
import { defined } from "./test-support.ts";

const EVENT = sha256Hex("receipt-event-a");
const OTHER_EVENT = sha256Hex("receipt-event-b");
const PERIOD = "2026-09-30T01:00:00.000Z";

interface ReceiptHarness {
	store: MemoryReceiptStore;
	/** A name unique to this case and to `label`, so a shared database never reads another case's row. */
	token(label: string): string;
}

/** One set of cases for every receipt store adapter. Call inside a `describe`; each case takes a fresh harness. */
function receiptStoreContract(harness: () => ReceiptHarness): void {
	test("find returns null for a receipt that was never inserted", async () => {
		const { store, token } = harness();
		expect(await store.find(token("bank"), token("key"))).toBeNull();
	});

	test("insert then find returns the receipt as it was inserted", async () => {
		const { store, token } = harness();
		const receipt: MemoryReceipt = { event_hash: EVENT, bank: token("bank"), dedupe_key: token("key"), anchor_period: null };
		await store.insert(receipt);
		expect(await store.find(receipt.bank, receipt.dedupe_key)).toEqual(receipt);
	});

	test("an anchored receipt keeps its anchor period", async () => {
		const { store, token } = harness();
		const receipt: MemoryReceipt = { event_hash: EVENT, bank: token("bank"), dedupe_key: token("key"), anchor_period: PERIOD };
		await store.insert(receipt);
		expect(await store.find(receipt.bank, receipt.dedupe_key)).toEqual(receipt);
	});

	test("a repeat insert under one bank and key keeps the first row and does not throw", async () => {
		const { store, token } = harness();
		const bank = token("bank");
		const dedupeKey = token("key");
		const first: MemoryReceipt = { event_hash: EVENT, bank, dedupe_key: dedupeKey, anchor_period: null };
		await store.insert(first);
		await store.insert({ event_hash: OTHER_EVENT, bank, dedupe_key: dedupeKey, anchor_period: null });
		expect(await store.find(bank, dedupeKey)).toEqual(first);
	});

	test("the same dedupe_key under another bank is a separate receipt", async () => {
		const { store, token } = harness();
		const dedupeKey = token("key");
		const a: MemoryReceipt = { event_hash: EVENT, bank: token("bank-a"), dedupe_key: dedupeKey, anchor_period: null };
		const b: MemoryReceipt = { event_hash: OTHER_EVENT, bank: token("bank-b"), dedupe_key: dedupeKey, anchor_period: null };
		await store.insert(a);
		await store.insert(b);
		expect(await store.find(a.bank, dedupeKey)).toEqual(a);
		expect(await store.find(b.bank, dedupeKey)).toEqual(b);
	});

	test("an event hash that is not 64 lowercase hex is refused as invalid, and nothing is stored", async () => {
		const { store, token } = harness();
		const bank = token("bank");
		const dedupeKey = token("key");
		const attempt = store.insert({ event_hash: "ABC", bank, dedupe_key: dedupeKey, anchor_period: null });
		await expect(attempt).rejects.toBeInstanceOf(MemoryReceiptStoreError);
		await expect(store.insert({ event_hash: "ABC", bank, dedupe_key: dedupeKey, anchor_period: null })).rejects.toMatchObject({
			code: "invalid",
		});
		expect(await store.find(bank, dedupeKey)).toBeNull();
	});
}

describe("the in-memory receipt store", () => {
	let runs = 0;
	receiptStoreContract(() => {
		const prefix = `ut-rs-${++runs}`;
		return { store: new InMemoryMemoryReceiptStore(), token: (label) => `${prefix}-${label}` };
	});

	test("the log is in recorded_at, bank, dedupe_key order, each receipt keeping the instant it was recorded", async () => {
		let clock = "2026-01-01T11:00:00.000Z";
		const store = new InMemoryMemoryReceiptStore({ now: () => clock });
		await store.insert({ event_hash: EVENT, bank: "b", dedupe_key: "late", anchor_period: null });
		clock = "2026-01-01T10:00:00.000Z";
		await store.insert({ event_hash: "b".repeat(64), bank: "b", dedupe_key: "early", anchor_period: null });

		const log = await store.list();
		expect(log.map((receipt) => receipt.dedupe_key)).toEqual(["early", "late"]);
		expect(log[0]?.recorded_at).toBe("2026-01-01T10:00:00.000Z");
	});

	test("findByEventHash names every receipt carrying the hash, untruncated", async () => {
		const store = new InMemoryMemoryReceiptStore();
		await store.insert({ event_hash: EVENT, bank: "b", dedupe_key: "k1", anchor_period: null });
		await store.insert({ event_hash: EVENT, bank: "b", dedupe_key: "k2", anchor_period: null });
		await store.insert({ event_hash: EVENT, bank: "b", dedupe_key: "k3", anchor_period: null });

		expect((await store.findByEventHash(EVENT)).map((receipt) => receipt.dedupe_key)).toEqual(["k1", "k2", "k3"]);
		expect(await store.findByEventHash("c".repeat(64))).toEqual([]);
	});
});

/** A SQL client that records each statement and answers it with no rows, or throws `failure` when one is given. */
function recordingSql(failure?: unknown): { sql: SQL; calls: Array<{ text: string; params: unknown[] }> } {
	const calls: Array<{ text: string; params: unknown[] }> = [];
	const fake = {
		async unsafe(text: string, params: unknown[] = []): Promise<unknown[]> {
			calls.push({ text, params });
			if (failure !== undefined) throw failure;
			return [];
		},
	};
	return { sql: fake as unknown as SQL, calls };
}

describe("the Postgres receipt store's statements", () => {
	test("the insert leaves a repeat under one (bank, dedupe_key) untouched, so a repeated write records one row", () => {
		expect(RECEIPT_INSERT_SQL).toMatch(/on conflict \(bank, dedupe_key\) do nothing$/);
	});

	test("insert issues the insert statement with the receipt's four columns, the anchor period as null when unanchored", async () => {
		const { sql, calls } = recordingSql();
		await new PostgresMemoryReceiptStore(sql).insert({ event_hash: EVENT, bank: "sub-claude", dedupe_key: "k1", anchor_period: null });
		expect(calls).toEqual([{ text: RECEIPT_INSERT_SQL, params: ["sub-claude", "k1", EVENT, null] }]);
	});

	test("the log joins the ledger write on key alone, so a hash mismatch surfaces as the ledger hash and refuses receipt-unverified, not chain-broken", () => {
		expect(RECEIPT_LOG_SQL).toContain("w.idempotency_key = r.dedupe_key");
		expect(RECEIPT_LOG_SQL).not.toContain("w.entry_hash = r.event_hash");
	});

	test("find reads by (bank, dedupe_key) and maps the row it finds", async () => {
		const { sql, calls } = recordingSql();
		expect(await new PostgresMemoryReceiptStore(sql).find("sub-claude", "k1")).toBeNull();
		expect(calls).toEqual([{ text: RECEIPT_FIND_SQL, params: ["sub-claude", "k1"] }]);
	});

	test("list maps each joined row to a logged receipt, its recorded instant as ISO and a missing ledger write as null", async () => {
		const row = { bank: "sub-claude", dedupe_key: "k1", event_hash: EVENT, anchor_period: null, recorded_at: new Date("2026-01-01T10:00:00Z"), entry_id: null, entry_hash: null };
		const sql = { unsafe: async () => [row] } as unknown as SQL;
		expect(await new PostgresMemoryReceiptStore(sql).list()).toEqual([
			{ bank: "sub-claude", dedupe_key: "k1", event_hash: EVENT, anchor_period: null, recorded_at: "2026-01-01T10:00:00.000Z", entry_id: null, entry_hash: null },
		]);
	});

	test("findByEventHash returns the receipts that carry the hash, as receipts", async () => {
		const row = { bank: "sub-claude", dedupe_key: "k1", event_hash: EVENT, anchor_period: null };
		const sql = { unsafe: async () => [row] } as unknown as SQL;
		expect(await new PostgresMemoryReceiptStore(sql).findByEventHash(EVENT)).toEqual([row]);
	});

	test("a driver error in class 23 or 22 is refused as invalid, keeping only its SQLSTATE and not its message", async () => {
		const secret = "Failing row contains (sub-secret-bank, secret-key, ...)";
		const { sql } = recordingSql(Object.assign(new Error(secret), { code: "23514" }));
		const attempt = new PostgresMemoryReceiptStore(sql).insert({ event_hash: EVENT, bank: "b", dedupe_key: "k", anchor_period: null });
		await expect(attempt).rejects.toMatchObject({ code: "invalid", sqlstate: "23514" });
		const error = await attempt.catch((caught: unknown) => caught);
		expect(String(error)).not.toContain("secret");
		expect(error).toBeInstanceOf(MemoryReceiptStoreError);
	});

	test("a connection failure is unavailable, with no SQLSTATE", async () => {
		const { sql } = recordingSql(Object.assign(new Error("connection closed"), { code: "ERR_POSTGRES_CONNECTION_CLOSED" }));
		await expect(new PostgresMemoryReceiptStore(sql).find("b", "k")).rejects.toMatchObject({ code: "unavailable", sqlstate: null });
	});

	test("a SQLSTATE outside classes 22 and 23 is unavailable, not a data problem", async () => {
		const { sql } = recordingSql(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
		await expect(new PostgresMemoryReceiptStore(sql).insert({ event_hash: EVENT, bank: "b", dedupe_key: "k", anchor_period: null })).rejects.toMatchObject({
			code: "unavailable",
			sqlstate: "42P01",
		});
	});

	test("a malformed event hash is refused before any statement is sent", async () => {
		const { sql, calls } = recordingSql();
		await expect(new PostgresMemoryReceiptStore(sql).insert({ event_hash: "xyz", bank: "b", dedupe_key: "k", anchor_period: null })).rejects.toMatchObject({
			code: "invalid",
		});
		expect(calls).toEqual([]);
	});
});

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-rs-pg-${Date.now().toString(36)}`;

if (!PG_URL) {
	console.log("memory-receipts-store: the Postgres receipt store contract is skipped: SUBSTRATE_TEST_PG_URL is not set");
}

const describeLive = PG_URL ? describe : describe.skip;

describeLive("the Postgres receipt store against a live database", () => {
	let client: SQL | null = null;
	let runs = 0;
	let createdTable = false;

	beforeAll(async () => {
		client = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		const [probe] = (await client.unsafe("select to_regclass('memory_receipts') is not null as present")) as Array<{ present: boolean }>;
		createdTable = probe?.present !== true;
		await client.unsafe(defined(MIGRATION_STEPS.find((step) => step.name === "memory_receipts"), "memory_receipts migration").sql);
	});

	afterAll(async () => {
		if (client === null) return;
		await client.unsafe("delete from memory_receipts where bank like $1", [`${MARKER}%`]).catch(() => undefined);
		// The table is this suite's only when it was absent before: drop it, so the shared schema is as it was for the archive whitelist test.
		if (createdTable) await client.unsafe("drop table if exists memory_receipts").catch(() => undefined);
		await client.close().catch(() => undefined);
	});

	receiptStoreContract(() => {
		const prefix = `${MARKER}-${++runs}`;
		return {
			store: new PostgresMemoryReceiptStore(defined(client, "the Postgres client")),
			token: (label) => `${prefix}-${label}`,
		};
	});
});
