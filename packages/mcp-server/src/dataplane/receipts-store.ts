/**
 * `tool_call_receipts` (migration step 74, `SUBSTRATE_TOOL_RECEIPTS`): append-only, one row per captured call. The
 * write is derived from the ledger, so it is fail-open and bounded.
 */
import type { SQL } from "bun";
import { redact } from "../redact.ts";
import type { ToolCallReceipt } from "./contracts.ts";
import { TIMESCALE_INSTALLED_SQL, TOOL_RECEIPTS_HYPERTABLE_SQL } from "./receipts-migration.ts";

export interface ToolReceiptStore {
	/** Whether a row was added; false when the receipt id is already held. */
	insert(receipt: ToolCallReceipt): Promise<boolean>;
}

/** How long a failed hypertable conversion waits before an insert tries it again. */
const PARTITION_RETRY_MS = 60_000;

export class PostgresToolReceiptStore implements ToolReceiptStore {
	private partitioned: Promise<unknown> | undefined;
	private retryAt = 0;

	constructor(private readonly sql: SQL) {}

	/**
	 * Turns the table into a hypertable once per store where TimescaleDB is installed, and says once when it is not;
	 * on failure it stays a plain table until a later insert retries.
	 */
	private partition(): Promise<unknown> {
		if (this.partitioned !== undefined && (this.retryAt === 0 || Date.now() < this.retryAt)) return this.partitioned;
		const first = this.partitioned === undefined;
		this.retryAt = 0;
		this.partitioned = this.convert().catch((cause: unknown) => {
			this.retryAt = Date.now() + PARTITION_RETRY_MS;
			if (first) process.stderr.write(`[substrate] tool_call_receipts stays a plain table: ${redact(String(cause))}\n`);
		});
		return this.partitioned;
	}

	private async convert(): Promise<void> {
		const installed = (await this.sql.unsafe(TIMESCALE_INSTALLED_SQL)) as unknown[];
		if (installed.length === 0) process.stderr.write("[substrate] tool_call_receipts stays a plain table: TimescaleDB is not installed\n");
		else await this.sql.unsafe(TOOL_RECEIPTS_HYPERTABLE_SQL);
	}

	/**
	 * Idempotent by receipt id. The primary key must hold the time column, so it cannot exclude a replay with another
	 * time: a transaction lock on the receipt id orders the writers, and each looks for the row after it holds the lock.
	 */
	async insert(r: ToolCallReceipt): Promise<boolean> {
		await this.partition();
		// Read committed, whatever the database's default: the insert's snapshot must be newer than the lock.
		return await this.sql.begin("isolation level read committed", async (tx: SQL) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${`tool-receipt:${r.receipt_id}`}::text, 0))`;
			const added = (await tx`
				insert into tool_call_receipts (receipt_id, call_id, tool, member, outcome, started_at, duration_ms, args_digest, args_keys,
					result_digest, summary, surface, session_id, repo, graph_id, node_id, event_id, event_hash)
				select ${r.receipt_id}::text, ${r.call_id}::text, ${r.tool}::text, ${r.member}::text, ${r.outcome}::text, ${r.started_at}::timestamptz,
					${r.duration_ms}::double precision, ${r.args_digest}::text, array(select jsonb_array_elements_text(${JSON.stringify(r.args_keys)}::text::jsonb)),
					${r.result_digest ?? null}::text, ${r.summary ?? null}::text, ${r.surface}::text, ${r.session_id}::text, ${r.repo}::text,
					${r.graph_id}::text, ${r.node_id}::text, ${r.event_id}::text, ${r.event_hash}::text
				where not exists (select 1 from tool_call_receipts where receipt_id = ${r.receipt_id}::text)
				on conflict do nothing
				returning receipt_id`) as unknown[];
			return added.length > 0;
		});
	}
}

export interface ReceiptCounts {
	written: number;
	failed: number;
	dropped: number;
}

/** What became of one receipt handed to the writer; a full queue and a failed write both lose it. */
export type ReceiptWriteResult = "captured" | "duplicate" | "dropped";

/** Writes receipts in the background, at most `capacity` at once; what does not fit is dropped and counted. */
export class ReceiptWriter {
	private readonly tally: ReceiptCounts = { written: 0, failed: 0, dropped: 0 };
	private readonly inflight = new Set<Promise<void>>();

	constructor(
		private readonly store: ToolReceiptStore,
		private readonly capacity = 500,
		private readonly observe: (result: ReceiptWriteResult, receipt: ToolCallReceipt) => void = () => {},
	) {}

	record(receipt: ToolCallReceipt): void {
		if (this.inflight.size >= this.capacity) {
			this.tally.dropped += 1;
			this.observe("dropped", receipt);
			return;
		}
		// Started from a resolved promise, so a store that throws synchronously is counted like a rejection.
		const write = Promise.resolve()
			.then(() => this.store.insert(receipt))
			.then(
				(added) => {
					this.tally.written += 1;
					this.observe(added ? "captured" : "duplicate", receipt);
				},
				(cause: unknown) => {
					// Said once: an unreachable or unmigrated store would otherwise log every call.
					if (this.tally.failed === 0) process.stderr.write(`[substrate] tool receipt not written: ${redact(String(cause))}\n`);
					this.tally.failed += 1;
					this.observe("dropped", receipt);
				},
			)
			.finally(() => this.inflight.delete(write));
		this.inflight.add(write);
	}

	counts(): ReceiptCounts {
		return { ...this.tally };
	}

	async idle(): Promise<void> {
		await Promise.all(this.inflight);
	}
}
