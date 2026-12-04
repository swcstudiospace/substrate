-- 0042-workbooks.sql — S4 4.2 workbook registry (SPE-43456)
--
-- Plain Postgres table + index on the skills-registry index pattern
-- (ADR 0004): no hypertable, no Timescale policy. Additive (expand) only:
-- nothing is dropped, renamed or narrowed, so this shapes as
-- kind=additive, destructive=false, approval_required=none.
--
-- Immutability is enforced by the store, not by this DDL: the registry
-- (`loop-workbook-registry.ts`) issues no UPDATE or DELETE, and duplicate
-- puts use INSERT ... ON CONFLICT DO NOTHING. Physical enforcement
-- (revoke/trigger) is deferred hardening, not part of this minimal step.
--
-- Minimal scope (q2 default): a workbook is its digest. Versions and
-- supersession (E1) are deferred by design: replacing content means
-- putting a new digest, never updating an old one.
--
-- Rollback (controller-only; the server refuses lane rollback). The DROP
-- path is documented here and runs only with operator approval after an
-- export of the listing, because it destroys stored workbooks:
--   drop table if exists workbooks;
-- The index workbooks_created_at_idx drops with the table. Re-applying
-- this forward file recreates both, so rollback is: `drop table if exists
-- workbooks;` then re-apply this file when the store is wanted again.

create table if not exists workbooks (
	digest text not null check (digest ~ '^[0-9a-f]{64}$'),
	bytes bytea not null,
	created_at timestamptz not null default now(),
	primary key (digest)
);

create index if not exists workbooks_created_at_idx on workbooks (created_at);
