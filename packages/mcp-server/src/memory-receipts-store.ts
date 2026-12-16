/**
 * The receipt store's two adapters for the port in `memory-receipts.ts`: `PostgresMemoryReceiptStore` over the
 * `memory_receipts` table (migration step 66 in `MIGRATION_STEPS`, opt-in `memory-receipts`), and `InMemoryMemoryReceiptStore`, its twin for tests
 * and dry runs. Both keep the first row under (bank, dedupe_key), as `on conflict (bank, dedupe_key) do nothing` does, and both
 * refuse a malformed event hash before writing, with the rule the table's check constraint enforces.
 *
 * No content reaches an error. A receipt is a hash, a bank and a key, and an error names none of them. A driver message can quote
 * the row it refused, so only the SQLSTATE of a driver error is kept, never its text.
 */
import type { SQL } from "bun";
import type { MemoryReceipt, MemoryReceiptStore } from "./memory-receipts.ts";

/** The shape `memory_receipts.event_hash` checks: a lowercase SHA-256 in hex. */
const EVENT_HASH = /^[0-9a-f]{64}$/;

export const RECEIPT_FIND_SQL =
	"select bank, dedupe_key, event_hash, anchor_period from memory_receipts where bank = $1 and dedupe_key = $2";

/** A repeat under one (bank, dedupe_key) leaves the first row in place and writes nothing. */
export const RECEIPT_INSERT_SQL =
	"insert into memory_receipts (bank, dedupe_key, event_hash, anchor_period) values ($1, $2, $3, $4) on conflict (bank, dedupe_key) do nothing";

/** Undo a receipt whose insert landed after its deadline, or whose entry was compensated away. */
export const RECEIPT_DELETE_SQL = "delete from memory_receipts where bank = $1 and dedupe_key = $2";

/**
 * The read side of the receipt table: the log in order, for `as_of` time travel, and a lookup by event hash, for the
 * verifier. Both are reads only; neither writes a row.
 */
/**
 * Receipts by (bank, dedupe_key) and ledger writes by idempotency key alone: the same dedupe_key under two banks would join
 * both receipts to the same ledger write and misattribute its entry, so the join also requires the ledger hash to be the
 * receipt's event hash. A receipt whose ledger write names a different hash joins to null and fails closed downstream.
 */
export const RECEIPT_LOG_SQL =
	"select r.bank, r.dedupe_key, r.event_hash, r.anchor_period, r.recorded_at, w.entry_id, w.entry_hash from memory_receipts r left join memory_writes w on w.idempotency_key = r.dedupe_key and w.entry_hash = r.event_hash order by r.recorded_at, r.bank, r.dedupe_key";

/** Every receipt naming the hash, untruncated: the verifier skips unreadable matches before judging ambiguity, so a limit would let early-sorting rows hide the victim receipt. */
export const RECEIPT_BY_EVENT_SQL =
	"select bank, dedupe_key, event_hash, anchor_period from memory_receipts where event_hash = $1 order by bank, dedupe_key";

/**
 * A receipt as the log holds it: when it was recorded, and the ledger write under its dedupe key (`memory_writes`), joined. `entry_id`
 * and `entry_hash` are null when no write is recorded under that key.
 */
export interface LoggedReceipt extends MemoryReceipt {
	/** When the receipt was recorded, ISO. */
	recorded_at: string;
	entry_id: string | null;
	entry_hash: string | null;
}

/** The read port over the receipt table. Log order is `recorded_at`, then `bank`, then `dedupe_key`. */
export interface MemoryReceiptLog {
	list(): Promise<LoggedReceipt[]>;
	findByEventHash(eventHash: string): Promise<MemoryReceipt[]>;
}

export type MemoryReceiptStoreErrorCode = "invalid" | "unavailable";

/**
 * A receipt store failure, typed. `invalid`: the receipt or the data it holds is one the table refuses (a malformed event hash,
 * or a SQLSTATE in class 22 or 23). `unavailable`: the store could not be reached or did not answer. Neither carries the receipt
 * or the driver's message.
 */
export class MemoryReceiptStoreError extends Error {
	readonly code: MemoryReceiptStoreErrorCode;
	/** The SQLSTATE the driver reported, when it reported one. */
	readonly sqlstate: string | null;

	constructor(code: MemoryReceiptStoreErrorCode, message: string, sqlstate: string | null = null) {
		super(message);
		this.name = "MemoryReceiptStoreError";
		this.code = code;
		this.sqlstate = sqlstate;
	}
}

function checkReceipt(receipt: MemoryReceipt): void {
	if (!EVENT_HASH.test(receipt.event_hash)) {
		throw new MemoryReceiptStoreError("invalid", "a memory receipt's event hash is not 64 lowercase hex characters");
	}
}

/** The SQLSTATE of a driver error. A connection failure carries a driver code of another shape, so it yields null. */
function sqlstateOf(error: unknown): string | null {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
}

function driverError(error: unknown, message: string): MemoryReceiptStoreError {
	const sqlstate = sqlstateOf(error);
	const dataProblem = sqlstate !== null && (sqlstate.startsWith("22") || sqlstate.startsWith("23"));
	return new MemoryReceiptStoreError(dataProblem ? "invalid" : "unavailable", message, sqlstate);
}

interface ReceiptRow {
	bank: string;
	dedupe_key: string;
	event_hash: string;
	anchor_period: string | null;
}

interface LogRow extends ReceiptRow {
	recorded_at: Date | string;
	entry_id: string | null;
	entry_hash: string | null;
}

/** The production adapter: one statement per call over the `memory_receipts` table, on the connection it is given. */
export class PostgresMemoryReceiptStore implements MemoryReceiptStore, MemoryReceiptLog {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	async find(bank: string, dedupeKey: string): Promise<MemoryReceipt | null> {
		let rows: ReceiptRow[];
		try {
			rows = (await this.#sql.unsafe(RECEIPT_FIND_SQL, [bank, dedupeKey])) as ReceiptRow[];
		} catch (error) {
			throw driverError(error, "could not read a memory receipt");
		}
		const row = rows[0];
		if (row === undefined) return null;
		return { event_hash: row.event_hash, bank: row.bank, dedupe_key: row.dedupe_key, anchor_period: row.anchor_period };
	}

	async insert(receipt: MemoryReceipt): Promise<void> {
		checkReceipt(receipt);
		try {
			await this.#sql.unsafe(RECEIPT_INSERT_SQL, [receipt.bank, receipt.dedupe_key, receipt.event_hash, receipt.anchor_period]);
		} catch (error) {
			throw driverError(error, "could not write a memory receipt");
		}
	}

	async delete(bank: string, dedupeKey: string): Promise<void> {
		try {
			await this.#sql.unsafe(RECEIPT_DELETE_SQL, [bank, dedupeKey]);
		} catch (error) {
			throw driverError(error, "could not remove a memory receipt");
		}
	}

	async list(): Promise<LoggedReceipt[]> {
		let rows: LogRow[];
		try {
			rows = (await this.#sql.unsafe(RECEIPT_LOG_SQL)) as LogRow[];
		} catch (error) {
			throw driverError(error, "could not read the memory receipt log");
		}
		return rows.map((row) => ({
			bank: row.bank,
			dedupe_key: row.dedupe_key,
			event_hash: row.event_hash,
			anchor_period: row.anchor_period,
			recorded_at: new Date(row.recorded_at).toISOString(),
			entry_id: row.entry_id ?? null,
			entry_hash: row.entry_hash ?? null,
		}));
	}

	async findByEventHash(eventHash: string): Promise<MemoryReceipt[]> {
		let rows: ReceiptRow[];
		try {
			rows = (await this.#sql.unsafe(RECEIPT_BY_EVENT_SQL, [eventHash])) as ReceiptRow[];
		} catch (error) {
			throw driverError(error, "could not read a memory receipt by event hash");
		}
		return rows.map((row) => ({ event_hash: row.event_hash, bank: row.bank, dedupe_key: row.dedupe_key, anchor_period: row.anchor_period }));
	}
}

function rowKey(bank: string, dedupeKey: string): string {
	return JSON.stringify([bank, dedupeKey]);
}

/**
 * The in-memory adapter: the same contract as the table, for tests and dry runs. Values are copied in and out, as a row is. It keeps
 * no ledger, so `list()` reports `entry_id` and `entry_hash` as null; `now` stamps `recorded_at` and defaults to the wall clock.
 */
export class InMemoryMemoryReceiptStore implements MemoryReceiptStore, MemoryReceiptLog {
	readonly #rows = new Map<string, { receipt: MemoryReceipt; recordedAt: string }>();
	readonly #now: () => string;

	constructor(options: { now?: () => string } = {}) {
		this.#now = options.now ?? (() => new Date().toISOString());
	}

	async find(bank: string, dedupeKey: string): Promise<MemoryReceipt | null> {
		const row = this.#rows.get(rowKey(bank, dedupeKey));
		return row === undefined ? null : { ...row.receipt };
	}

	async insert(receipt: MemoryReceipt): Promise<void> {
		checkReceipt(receipt);
		const key = rowKey(receipt.bank, receipt.dedupe_key);
		if (!this.#rows.has(key)) this.#rows.set(key, { receipt: { ...receipt }, recordedAt: this.#now() });
	}

	async delete(bank: string, dedupeKey: string): Promise<void> {
		this.#rows.delete(rowKey(bank, dedupeKey));
	}

	async list(): Promise<LoggedReceipt[]> {
		return [...this.#rows.values()]
			.sort((a, b) => compareLogOrder(a, b))
			.map(({ receipt, recordedAt }) => ({ ...receipt, recorded_at: recordedAt, entry_id: null, entry_hash: null }));
	}

	async findByEventHash(eventHash: string): Promise<MemoryReceipt[]> {
		return [...this.#rows.values()]
			.map((row) => row.receipt)
			.filter((receipt) => receipt.event_hash === eventHash)
			.sort((a, b) => (a.bank === b.bank ? (a.dedupe_key < b.dedupe_key ? -1 : a.dedupe_key > b.dedupe_key ? 1 : 0) : a.bank < b.bank ? -1 : 1))
			.map((receipt) => ({ ...receipt }));
	}

	/** Every stored receipt, in insertion order, as copies. */
	receipts(): MemoryReceipt[] {
		return [...this.#rows.values()].map((row) => ({ ...row.receipt }));
	}
}

function compareLogOrder(a: { receipt: MemoryReceipt; recordedAt: string }, b: { receipt: MemoryReceipt; recordedAt: string }): number {
	if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? -1 : 1;
	if (a.receipt.bank !== b.receipt.bank) return a.receipt.bank < b.receipt.bank ? -1 : 1;
	if (a.receipt.dedupe_key !== b.receipt.dedupe_key) return a.receipt.dedupe_key < b.receipt.dedupe_key ? -1 : 1;
	return 0;
}
