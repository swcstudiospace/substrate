/**
 * `live_facts` (CDP-163-03): the durable copy of live-state facts, written by CF-STEERING-05. The table is migration step
 * 82, opt-in `dataplane`; it becomes a hypertable at run time with the feature history
 * ({@link ./engine/migration.ts}). A hypertable's unique index must hold the time column, which is why the primary key is
 * `(request_id, at)`; the writer gives one request id one `at`.
 */
export const LIVE_FACTS_TABLE_SQL = `
	create table if not exists live_facts (
		request_id  bigint not null,
		kind        text not null,
		at          timestamptz not null,
		payload     jsonb not null,
		primary key (request_id, at)
	)`;
