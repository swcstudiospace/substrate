/**
 * `tool_call_receipts` (migration step 74, `SUBSTRATE_TOOL_RECEIPTS`): append-only, one row per captured call. The
 * write is derived from the ledger, so it is fail-open and bounded.
 */
import type { SQL } from "bun";
import { redact } from "../redact.ts";
import type { ToolCallReceipt } from "./contracts.ts";
import { TOOL_RECEIPTS_HYPERTABLE_SQL } from "./receipts-migration.ts";

export interface ToolReceiptStore {
	insert(receipt: ToolCallReceipt): Promise<void>;
}

export class PostgresToolReceiptStore implements ToolReceiptStore {
	private partitioned: Promise<unknown> | undefined;

	constructor(private readonly sql: SQL) {}

	/** Turns the table into a hypertable once per store where TimescaleDB is installed; on failure it stays a plain table. */
	private partition(): Promise<unknown> {
		this.partitioned ??= this.sql.unsafe(TOOL_RECEIPTS_HYPERTABLE_SQL).catch((cause: unknown) => {
			process.stderr.write(`[substrate] tool_call_receipts stays a plain table: ${redact(String(cause))}\n`);
		});
		return this.partitioned;
	}

	/** Idempotent by receipt id: the primary key must hold the time column, so a replay with another time is excluded here. */
	async insert(r: ToolCallReceipt): Promise<void> {
		await this.partition();
		await this.sql`
			insert into tool_call_receipts (receipt_id, call_id, tool, member, outcome, started_at, duration_ms, args_digest, args_keys,
				result_digest, summary, surface, session_id, repo, graph_id, node_id, event_id, event_hash)
			select ${r.receipt_id}::text, ${r.call_id}::text, ${r.tool}::text, ${r.member}::text, ${r.outcome}::text, ${r.started_at}::timestamptz,
				${r.duration_ms}::double precision, ${r.args_digest}::text, array(select jsonb_array_elements_text(${JSON.stringify(r.args_keys)}::text::jsonb)),
				${r.result_digest ?? null}::text, ${r.summary ?? null}::text, ${r.surface}::text, ${r.session_id}::text, ${r.repo}::text,
				${r.graph_id}::text, ${r.node_id}::text, ${r.event_id}::text, ${r.event_hash}::text
			where not exists (select 1 from tool_call_receipts where receipt_id = ${r.receipt_id}::text)
			on conflict do nothing`;
	}
}

export interface ReceiptCounts {
	written: number;
	failed: number;
	dropped: number;
}

/** Writes receipts in the background, at most `capacity` at once; what does not fit is dropped and counted. */
export class ReceiptWriter {
	private readonly tally: ReceiptCounts = { written: 0, failed: 0, dropped: 0 };
	private readonly inflight = new Set<Promise<void>>();

	constructor(
		private readonly store: ToolReceiptStore,
		private readonly capacity = 500,
	) {}

	record(receipt: ToolCallReceipt): void {
		if (this.inflight.size >= this.capacity) {
			this.tally.dropped += 1;
			return;
		}
		const write = this.store
			.insert(receipt)
			.then(
				() => {
					this.tally.written += 1;
				},
				(cause: unknown) => {
					// Said once: an unreachable or unmigrated store would otherwise log every call.
					if (this.tally.failed === 0) process.stderr.write(`[substrate] tool receipt not written: ${redact(String(cause))}\n`);
					this.tally.failed += 1;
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
