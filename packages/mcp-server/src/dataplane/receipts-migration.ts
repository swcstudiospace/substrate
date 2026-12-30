/**
 * `tool_call_receipts` (ADR 0033). The table is migration step 74: plain additive DDL, so an older release survives it.
 * Partitioning it is not a migration: the writer does it at run time, and a database without TimescaleDB keeps a plain
 * table. A hypertable's unique index must hold the time column, which is why the primary key includes `started_at`.
 */

export const TOOL_RECEIPTS_TABLE_SQL = `
	create table if not exists tool_call_receipts (
		receipt_id     text not null,
		call_id        text not null,
		tool           text not null,
		member         text,
		outcome        text not null check (outcome in ('ok', 'error', 'denied', 'cancelled')),
		started_at     timestamptz not null,
		duration_ms    double precision not null,
		args_digest    text not null,
		args_keys      text[] not null,
		result_digest  text,
		summary        text,
		surface        text not null,
		session_id     text not null,
		repo           text,
		graph_id       text,
		node_id        text,
		event_id       text not null,
		event_hash     text not null,
		recorded_at    timestamptz not null default now(),
		primary key (receipt_id, started_at)
	);
	create index if not exists tool_call_receipts_session_idx on tool_call_receipts (surface, session_id, started_at desc)`;

/** One row when the extension is installed. */
export const TIMESCALE_INSTALLED_SQL = "select 1 from pg_extension where extname = 'timescaledb'";

/** Idempotent, and a no-op without the extension. */
export const TOOL_RECEIPTS_HYPERTABLE_SQL = `
do $$
begin
	if exists (select 1 from pg_extension where extname = 'timescaledb') then
		perform create_hypertable('tool_call_receipts', 'started_at', if_not_exists => true, migrate_data => true);
	end if;
end
$$`;
