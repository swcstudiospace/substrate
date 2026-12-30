/**
 * CF-SWARM-03's fleet-wide task transition history (ADR 0033): migration step 77, opt-in `dataplane`. One row per
 * transition of a host's task store; the primary key makes an export that is retried store nothing twice.
 */
export const SWARM_TRANSITIONS_TABLE_SQL = `
	create table if not exists swarm_task_transitions (
		host         text not null,
		store        text not null,
		seq          bigint not null,
		task_id      text not null,
		from_state   text not null,
		to_state     text not null,
		event        text not null,
		actor        text not null,
		moved_at     timestamptz not null,
		exported_at  timestamptz not null,
		primary key (host, store, seq)
	);
	create index if not exists swarm_task_transitions_task_idx on swarm_task_transitions (task_id, moved_at)`;

export const SWARM_TRANSITIONS_TABLE_DOWN_SQL = `drop table if exists swarm_task_transitions`;
