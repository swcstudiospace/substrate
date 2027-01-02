/**
 * Durable sweep rotation cursors (ADR 0033): migration step 83, opt-in `dataplane`. Each row remembers the last
 * record a bounded sweep visited so the next sweep resumes after it; derived state rebuilt by later sweeps.
 * `record_updated_at` is the record's exact ISO timestamp stored as text, so microseconds survive the round trip.
 */
export const SWEEP_CURSORS_TABLE_SQL = `
	create table if not exists dataplane_sweep_cursors (
		cursor_name       text primary key,
		record_key        text not null,
		record_updated_at text not null,
		updated_at        timestamptz not null default now()
	)`;

export const SWEEP_CURSORS_TABLE_DOWN_SQL = `drop table if exists dataplane_sweep_cursors`;

/**
 * The feature engine's tables (ADR 0033): migration step 75, opt-in `dataplane`. Additive DDL, so an older release
 * survives it. The history is append-only and becomes a hypertable at run time where TimescaleDB is installed, which
 * is why its primary key holds the time column; current state stays a plain table for its compare-and-swap.
 */
export const DATAPLANE_TABLES_SQL = `
	create table if not exists dataplane_records (
		feature      text not null,
		record_key   text not null,
		dataset      text not null,
		state        text not null,
		version      integer not null,
		owner        text not null,
		repo         text,
		data         jsonb not null,
		created_at   timestamptz not null,
		updated_at   timestamptz not null,
		primary key (feature, record_key)
	);
	create index if not exists dataplane_records_updated_idx on dataplane_records (feature, updated_at desc);
	create index if not exists dataplane_records_state_idx on dataplane_records (feature, state, updated_at desc);
	create table if not exists dataplane_transitions (
		feature       text not null,
		record_key    text not null,
		version       integer not null,
		action        text not null,
		from_state    text,
		to_state      text not null,
		actor         text not null,
		input_digest  text,
		event         text,
		moved_at      timestamptz not null,
		primary key (feature, record_key, version, moved_at)
	)`;

export const DATAPLANE_TABLES_DOWN_SQL = `drop table if exists dataplane_transitions; drop table if exists dataplane_records`;

/** Idempotent, and a no-op without the extension. */
export const DATAPLANE_HYPERTABLE_SQL = `
do $$
begin
	if exists (select 1 from pg_extension where extname = 'timescaledb') then
		perform create_hypertable('dataplane_transitions', 'moved_at', if_not_exists => true, migrate_data => true);
		if to_regclass('live_facts') is not null then
			perform create_hypertable('live_facts', 'at', if_not_exists => true, migrate_data => true);
		end if;
	end if;
end
$$`;
