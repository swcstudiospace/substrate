import { DATAPLANE_TABLES_DOWN_SQL, DATAPLANE_TABLES_SQL, SWEEP_CURSORS_TABLE_DOWN_SQL, SWEEP_CURSORS_TABLE_SQL } from "./dataplane/engine/migration.ts";
import { TOOL_RECEIPTS_TABLE_SQL } from "./dataplane/receipts-migration.ts";
import { LIVE_FACTS_TABLE_SQL } from "./dataplane/live-facts-migration.ts";
import { SWARM_TRANSITIONS_TABLE_DOWN_SQL, SWARM_TRANSITIONS_TABLE_SQL } from "./dataplane/features/swarm/migration.ts";

/**
 * The index's boot DDL: the ordered migration steps, their opt-ins, the statement splitter and the unledgered repair.
 * `IndexStore.migrate()` (`index-store.ts`) runs them.
 */

/**
 * One boot DDL step. `down` and `phase` are the expand-then-contract convention:
 * `down` is operator-run documentation only (the statements that undo what `sql`
 * created) and is NEVER executed at boot; `phase` says whether the step expands
 * the schema (additive, safe under the previous release) or contracts it (removes
 * what a release ago stopped using). Every step from {@link FIRST_REVERSIBLE_VERSION}
 * on declares both; `index-store.migrate-contract.test.ts` enforces it.
 * `optIn` names the opt-in a step is gated behind (see {@link MigrationOptIn}); absent is always run.
 */
export interface MigrationStep {
	version: number;
	name: string;
	sql: string;
	down?: string;
	phase?: "expand" | "contract";
	optIn?: MigrationOptIn;
	/**
	 * `false`: `migrate()` runs the step outside any transaction, one statement at a time, and ledgers it after the last one. For
	 * DDL Postgres refuses inside a transaction block, such as `create index concurrently`. Absent is transactional.
	 */
	transactional?: false;
	/**
	 * The index a non-transactional step builds concurrently. Before the step runs, `migrate()` drops that index only when it is
	 * INVALID (the leftover of a failed concurrent build), so the step's own guard passes and the build runs again. A valid index is
	 * never dropped. Absent: no recovery. The step SQL is unchanged, so its digest is unchanged.
	 */
	recoverInvalidIndex?: string;
}

/** The first version that must declare `down` and `phase`. Steps 1..32 predate the convention and are frozen as they are. */
export const FIRST_REVERSIBLE_VERSION = 33;

/**
 * A migration that runs only when its named opt-in is on. While the opt-in is off, `migrate()` neither runs
 * nor ledgers the step, so turning the opt-in on later applies it on the next boot.
 */
export type MigrationOptIn = "steering-audit" | "steering-sessions" | "memory-receipts" | "doc-index" | "tool-receipts" | "dataplane";

/** Which opt-in migrations run. A missing key is off. */
export type MigrationOptIns = Readonly<Partial<Record<MigrationOptIn, boolean>>>;

/**
 * Boot DDL in application order. Versions are contiguous and never renumbered:
 * a database stamps a version only after that statement commits. `tuneGraphNodes`
 * is not a step — it stays opt-in inside `migrate` and is not ledgered.
 */
export const MIGRATION_STEPS: ReadonlyArray<MigrationStep> = [
	{
		version: 1,
		name: "graph_index",
		sql: `
			create table if not exists graph_index (
				graph_id          text primary key,
				notion_task_page  text,
				repo              text,
				branch            text,
				surface           text,
				status            text,
				pr_url            text,
				created           timestamptz default now(),
				updated           timestamptz default now()
			)`,
	},
	{
		version: 2,
		name: "graph_nodes",
		sql: `
			create table if not exists graph_nodes (
				graph_id          text not null references graph_index(graph_id) on delete cascade,
				node_id           text not null,
				linear_issue_id   text,
				linear_identifier text,
				notion_page       text,
				state             text,
				claimed_by        text,
				claimed_at        timestamptz,
				claim_session     text,
				primary key (graph_id, node_id)
			)`,
	},
	// Leases were added after the table shipped, so the columns are added rather
	// than declared: `create table if not exists` is a no-op against the Phase 0
	// table and would leave a live index without them.
	{ version: 3, name: "graph_nodes_lease_id", sql: `alter table graph_nodes add column if not exists lease_id text` },
	{ version: 4, name: "graph_nodes_lease_expires_at", sql: `alter table graph_nodes add column if not exists lease_expires_at timestamptz` },
	{ version: 5, name: "graph_nodes_lease_heartbeat_at", sql: `alter table graph_nodes add column if not exists lease_heartbeat_at timestamptz` },
	{ version: 6, name: "graph_nodes_lease_epoch", sql: `alter table graph_nodes add column if not exists lease_epoch bigint not null default 0` },
	{
		version: 7,
		name: "graph_edges",
		sql: `
			create table if not exists graph_edges (
				graph_id  text not null,
				from_node text not null,
				to_node   text not null,
				kind      text not null,
				primary key (graph_id, from_node, to_node, kind)
			)`,
	},
	{
		version: 8,
		name: "graph_steps",
		sql: `
			create table if not exists graph_steps (
				graph_id            text not null,
				node_id             text not null,
				step                int  not null,
				linear_sub_issue_id text,
				notion_page         text,
				state               text,
				primary key (graph_id, node_id, step)
			)`,
	},
	// A swarm run's correlation_id bound to exactly one Graph ID. The primary key is
	// what makes two runs racing one correlation_id resolve to a winner and a reader;
	// no foreign key to graph_index, because a run binds before it registers its nodes.
	{
		version: 9,
		name: "graph_bindings",
		sql: `
			create table if not exists graph_bindings (
				correlation_id text primary key,
				graph_id       text not null,
				bound_by       text,
				created        timestamptz not null default now()
			)`,
	},
	{
		version: 10,
		name: "memory_entries",
		sql: `
			create table if not exists memory_entries (
				id           text primary key,
				scope        text not null,
				kind         text not null,
				body         text not null,
				source_event text,
				writer       text not null,
				trust        text not null default 'agent-claimed',
				ttl          text not null default 'permanent',
				created      timestamptz not null default now()
			)`,
	},
	// Governance columns, added rather than declared: `memory_entries` predates the
	// gate and is live, so every one of these has to be safe on a table that
	// already holds rows. The defaults are what an ungoverned Phase 0 entry
	// honestly was — one version, written by an agent, superseding nothing.
	{
		version: 11,
		name: "memory_entries_governance_columns",
		sql: `
			alter table memory_entries
				add column if not exists subject         text,
				add column if not exists actor           text not null default 'agent',
				add column if not exists session_id      text,
				add column if not exists graph_id        text,
				add column if not exists repo            text,
				add column if not exists conflict_key    text,
				add column if not exists version         int not null default 1,
				add column if not exists supersedes      text,
				add column if not exists superseded_by   text,
				add column if not exists entry_hash      text,
				add column if not exists reverify_after  timestamptz,
				add column if not exists idempotency_key text`,
	},
	// The idempotency ledger. One row per key ever spent; `claimed` is what makes
	// an abandoned in-flight claim recoverable and a derived key expire.
	{
		version: 12,
		name: "memory_writes",
		sql: `
			create table if not exists memory_writes (
				idempotency_key text primary key,
				explicit        boolean not null default false,
				outcome         text not null,
				entry_id        text,
				entry_hash      text not null,
				request_hash    text,
				holder          text,
				claimed         timestamptz not null default now()
			)`,
	},
	// Insurance for anyone who ran an earlier build of this migration, where the claim
	// had no fencing token.
	{ version: 13, name: "memory_writes_holder", sql: `alter table memory_writes add column if not exists holder text` },
	{ version: 14, name: "memory_writes_request_hash", sql: `alter table memory_writes add column if not exists request_hash text` },
	// Parked writes. Both tables hold the *redacted* body: a quarantined secret is
	// quarantined so a reviewer can see what was attempted, never so the substrate
	// can keep the credential.
	{
		version: 15,
		name: "memory_quarantine",
		sql: `
			create table if not exists memory_quarantine (
				id           text primary key,
				scope        text not null,
				kind         text not null,
				body         text not null,
				subject      text,
				writer       text not null,
				source_event text,
				session_id   text,
				graph_id     text,
				repo         text,
				entry_hash   text not null,
				reason       text not null,
				detail       text not null,
				created      timestamptz not null default now()
			)`,
	},
	{
		version: 16,
		name: "memory_reviews",
		sql: `
			create table if not exists memory_reviews (
				id              text primary key,
				scope           text not null,
				kind            text not null,
				body            text not null,
				subject         text,
				writer          text not null,
				source_event    text,
				session_id      text,
				graph_id        text,
				repo            text,
				ttl             text not null default 'permanent',
				entry_hash      text not null,
				reason          text not null,
				state           text not null default 'pending',
				entry_id        text,
				decided         timestamptz,
				decided_by      text,
				created         timestamptz not null default now()
			)`,
	},
	// Skills governance (uplift-5 S5a). The registry of which merged skill pull request an
	// operator approved, declined or retired. A row is never deleted; see skills/registry.ts.
	{
		version: 17,
		name: "skills_registry",
		sql: `
			create table if not exists skills_registry (
				repo            text not null,
				name            text not null,
				pr_number       integer not null,
				content_sha256  text not null default '',
				state           text not null check (state in ('proposed', 'approved', 'declined', 'retired')),
				proposed_by     text,
				pr_url          text,
				branch          text,
				merge_sha       text,
				decided_by      text,
				decided_at      timestamptz,
				reason          text,
				created         timestamptz not null default now(),
				updated         timestamptz not null default now(),
				primary key (repo, name, pr_number)
			)`,
	},
	{ version: 18, name: "skills_registry_state_idx", sql: `create index if not exists skills_registry_state_idx on skills_registry (repo, state, name)` },
	{ version: 19, name: "graph_index_repo_idx", sql: `create index if not exists graph_index_repo_idx on graph_index (repo)` },
	{ version: 20, name: "graph_nodes_claimed_idx", sql: `create index if not exists graph_nodes_claimed_idx on graph_nodes (claimed_by)` },
	{ version: 21, name: "graph_nodes_lease_idx", sql: `create index if not exists graph_nodes_lease_idx on graph_nodes (lease_expires_at)` },
	{ version: 22, name: "graph_edges_graph_idx", sql: `create index if not exists graph_edges_graph_idx on graph_edges (graph_id)` },
	{ version: 23, name: "graph_bindings_graph_idx", sql: `create index if not exists graph_bindings_graph_idx on graph_bindings (graph_id)` },
	{ version: 24, name: "memory_scope_idx", sql: `create index if not exists memory_scope_idx on memory_entries (scope)` },
	// Seek directly to a scoped page boundary in its output order, including history.
	{
		version: 25,
		name: "memory_scope_created_id_idx",
		sql: `
			create index if not exists memory_scope_created_id_idx
			on memory_entries (scope, created desc, id desc)`,
	},
	{ version: 26, name: "memory_fts_idx", sql: `create index if not exists memory_fts_idx on memory_entries using gin (to_tsvector('english', body))` },
	// The identity the lww and versioned strategies resolve against: one standing
	// entry per conflict key, enforced rather than merely selected for.
	{
		version: 27,
		name: "memory_standing_idx",
		sql: `
			create unique index if not exists memory_standing_idx on memory_entries (conflict_key)
			where conflict_key is not null and superseded_by is null`,
	},
	{ version: 28, name: "memory_reverify_idx", sql: `create index if not exists memory_reverify_idx on memory_entries (reverify_after)` },
	// What makes parking idempotent: a retried write finds its own parked row
	// instead of adding another for a reviewer to wade through.
	{ version: 29, name: "memory_quarantine_hash_idx", sql: `create unique index if not exists memory_quarantine_hash_idx on memory_quarantine (entry_hash)` },
	// One *pending* proposal per content, and nothing said about the decided ones.
	//
	// It used to be unique on `(entry_hash, state)`, which also forbade a second
	// approved row — and that is a rule nobody wanted. Content approved once can be
	// proposed again (the derived key for an unreviewed write is spent on a refusal,
	// so re-asking is allowed by design), and approving that second proposal moves it
	// to `approved` beside the first. Under the old index that UPDATE raised a
	// duplicate key *after* the entry had already committed: the gate's catch held
	// the claim, the caller was told the write failed, and the entry was sitting in
	// the index all along. Uniqueness over the pending rows is what parking actually
	// needs; the decided rows are an audit trail and may repeat.
	{
		version: 30,
		name: "memory_reviews_pending_idx",
		sql: `
			create unique index if not exists memory_reviews_pending_idx on memory_reviews (entry_hash)
			where state = 'pending'`,
	},
	// The index behind the agent-scope read rule, which matches `repo` on every `agent:` row. The column is
	// migration 11's and legacy rows keep NULL, so they match no caller. Nothing is backfilled.
	{ version: 31, name: "memory_entries_repo_idx", sql: `create index if not exists memory_entries_repo_idx on memory_entries (repo)` },
	// The skill's version, monotonic per (repo, name): the proposal that created the row took max + 1
	// (`upsertProposedSkill`). Legacy rows read as 0 — "recorded before versions existed".
	{
		version: 32,
		name: "skills_registry_version",
		sql: `alter table skills_registry add column if not exists version integer not null default 0`,
	},
	// Steering audit (phase 53, SOTA-09): the append-only record of every queued and acknowledged directive.
	// Created only under the opt-in SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE: while it is off, migrate() skips this
	// step and does not ledger it. The unique key makes a same-payload repeat a no-op and a different payload under
	// a saved key a conflict. Rows are never updated or deleted by the application.
	// Append-only is enforced by the application only; a DB-level REVOKE or trigger is an operator decision, and this
	// step adds neither.
	// OPERATORS: rehearse this step on a restored dump before applying it to production. It is additive and
	// idempotent; it creates one new table and touches no existing row.
	{
		version: 33,
		name: "planning_steering_audit",
		optIn: "steering-audit",
		phase: "expand",
		down: `drop table if exists planning_steering_audit`,
		sql: `
			create table if not exists planning_steering_audit (
				id                         bigint generated by default as identity primary key,
				directive_id               text not null,
				transition                 text not null check (transition in ('queued', 'acknowledged')),
				outcome                    text check (outcome in ('applied', 'declined')),
				confirmed                  boolean,
				author_principal           text,
				author_kind                text check (author_kind in ('human', 'agent')),
				target_session_id          text not null,
				body_redacted              text,
				action                     text check (action in ('pause', 'redirect', 'annotate')),
				priority                   text check (priority in ('low', 'normal', 'high')),
				plan_phase                 text,
				plan_plan                  text,
				conflicts_with_active_plan boolean,
				directive_created_at_ms    bigint,
				payload_sha256             text not null,
				recorded_at                timestamptz not null,
				constraint planning_steering_audit_directive_transition_key unique (directive_id, transition),
				constraint planning_steering_audit_shape check (
					(transition = 'queued' and outcome is null and confirmed is null
						and author_principal is not null and author_kind is not null and body_redacted is not null
						and action is not null and priority is not null and conflicts_with_active_plan is not null
						and directive_created_at_ms is not null and ((plan_phase is null) = (plan_plan is null)))
					or (transition = 'acknowledged' and outcome is not null and confirmed is not null
						and author_principal is null and author_kind is null and body_redacted is null
						and action is null and priority is null and plan_phase is null and plan_plan is null
						and conflicts_with_active_plan is null and directive_created_at_ms is null)
				)
			)`,
	},
	// Steering audit reason (phase 58, live steering): why a system closed a directive. A queued directive nobody
	// acknowledged in time is closed by an acknowledged row with outcome 'declined' and reason 'timeout'; a human
	// acknowledgement leaves it NULL. Same opt-in as step 33: with SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE off this
	// step is skipped and not ledgered, and the table it alters does not exist.
	// Additive and idempotent: one nullable column added `if not exists`, with its check inline so it is added only with
	// the column. No existing row is touched, and existing rows keep their payload hash because a NULL reason is left
	// out of the hash. The shape check of step 33 is left as it is: it does not mention the column.
	// OPERATORS: rehearse on a restored dump before production, like step 33.
	{
		version: 34,
		name: "planning_steering_audit_reason",
		optIn: "steering-audit",
		phase: "expand",
		down: `alter table planning_steering_audit drop column if exists reason`,
		sql: `
			alter table planning_steering_audit
				add column if not exists reason text
				constraint planning_steering_audit_reason_check check (
					reason is null or (transition = 'acknowledged' and outcome = 'declined' and reason = 'timeout')
				)`,
	},
	// Corpus manifest (v1.7 phase 63): one row per documentation file the bulk ingest has seen, keyed by (repo, path).
	// `manifest_seq` is an identity column, so the table owns its sequence and `down` drops both; a write that changes a
	// row takes the next value (`nextval(pg_get_serial_sequence(...))`), which makes the maximum a version that only grows.
	// `signals` is reserved for phase 66 (ranking); nothing writes it yet. Always run (no opt-in): the ingest routes stay
	// closed while SUBSTRATE_CORPUS is off, so an empty table costs nothing.
	// Additive and idempotent: one new table and three indexes, no existing row touched. An older release never names
	// the table. OPERATORS: rehearse on a restored dump before production, like steps 33 and 34.
	{
		version: 35,
		name: "corpus_documents",
		phase: "expand",
		down: `drop table if exists corpus_documents`,
		sql: `
			create table if not exists corpus_documents (
				repo              text not null,
				path              text not null,
				kind              text not null,
				tier              smallint not null check (tier between 1 and 3),
				sha256            text not null,
				bytes             integer not null,
				source            text not null,
				commit_sha        text,
				state             text not null default 'active' check (state in ('active', 'tombstoned')),
				docs_document_id  text,
				signals           jsonb not null default '{}',
				manifest_seq      bigint generated by default as identity,
				ingested_at       timestamptz,
				tombstoned_at     timestamptz,
				created_at        timestamptz not null default now(),
				updated_at        timestamptz not null default now(),
				primary key (repo, path)
			);
			create index if not exists corpus_documents_repo_state_idx on corpus_documents (repo, state);
			create index if not exists corpus_documents_sha256_idx on corpus_documents (sha256);
			create index if not exists corpus_documents_docs_document_id_idx on corpus_documents (docs_document_id)`,
	},
	// Phase 68 (FLEET-02): the worktree registry, one row per (host, path) as the latest report left it. Additive: a new table and
	// its index, nothing existing is touched, and an older release never names either. The table holds what reporters sent
	// (paths, branches, heads, counts), not content. `is_primary` is the report's `primary`, which is a reserved word in SQL.
	// It is not in the index archive's closed table list: the registry is rebuilt by the next report from each host, so an
	// archive of it would only restore stale paths.
	{
		version: 36,
		name: "worktrees",
		phase: "expand",
		down: `drop table if exists worktrees`,
		sql: `
			create table if not exists worktrees (
				host text not null,
				path text not null,
				repo text not null,
				branch text,
				head text not null,
				base text,
				dirty boolean not null default false,
				ahead integer,
				behind integer,
				last_commit_at timestamptz,
				size_bytes bigint,
				locked boolean not null default false,
				is_primary boolean not null default false,
				pr_state text not null default 'unknown',
				session_id text,
				graph_id text,
				first_seen_at timestamptz not null,
				last_seen_at timestamptz not null,
				reported_at timestamptz not null,
				primary key (host, path)
			);
			create index if not exists worktrees_repo_seen_idx on worktrees (repo, last_seen_at)`,
	},
	// Steering sessions (phase 67, live steering GA): the durable copy of the live steering session registry, so a
	// session's state, steering text and planning hash survive a restart. Created only under the opt-in
	// SUBSTRATE_STEERING_SESSIONS_TABLE: while it is off, migrate() skips this step and does not ledger it.
	// The application upserts one row per (surface, session_id) and drops rows past the TTL when it loads them at boot.
	// Additive and idempotent: one new table and its index, nothing existing is touched.
	// OPERATORS: rehearse this step on a restored dump before applying it to production.
	{
		version: 37,
		name: "steering_sessions",
		optIn: "steering-sessions",
		phase: "expand",
		down: `drop table if exists steering_sessions`,
		sql: `
			create table if not exists steering_sessions (
				surface        text not null,
				session_id     text not null,
				repo_id        text not null,
				state          text not null check (state in ('ACTIVE', 'CONTEXT_REFRESH', 'PAUSED', 'RESUMED')),
				steering       text,
				planning_hash  text,
				updated_at     timestamptz not null,
				primary key (surface, session_id)
			);
			create index if not exists steering_sessions_repo_updated_idx on steering_sessions (repo_id, updated_at)`,
	},
	// Corpus reflect (v1.7 phase 66): what the docs RAG learns from use. `superseded_by` is the explicit marker of a document
	// that a newer one replaces (a repo-relative path of the same repository, null when there is none). `corpus_retrievals`
	// is one bounded, redacted row per `docs_search` while SUBSTRATE_DOCS_TELEMETRY is on (a query hash, a capped redacted
	// text, at most ten returned document keys with scores, no snippet); a bounded sweep deletes rows past the retention.
	// `corpus_feedback` is one verdict per (document, session), an upsert. Always run (no opt-in): both tables stay empty
	// while the flags and the corpus are off, and an older release never names them.
	// `degraded` marks a search the plane could not answer: it is not a gap in the corpus, so the gap report leaves it out.
	// `rerank` is set only while SUBSTRATE_DOCS_RERANK=shadow: the order the re-rank would have answered and how many positions moved.
	// Additive and idempotent: one nullable column, two tables and three indexes, no existing row touched.
	// Numbered 38: step 37 is steering_sessions (live steering), so this branch's step follows it.
	// OPERATORS: rehearse on a restored dump before production, like steps 33 to 36.
	{
		version: 38,
		name: "corpus_reflect",
		phase: "expand",
		down: `drop table if exists corpus_feedback; drop table if exists corpus_retrievals; alter table corpus_documents drop column if exists superseded_by`,
		sql: `
			alter table corpus_documents add column if not exists superseded_by text;
			create table if not exists corpus_retrievals (
				id              bigint generated by default as identity primary key,
				at              timestamptz not null default now(),
				surface         text not null,
				query_hash      text not null,
				query_text      text,
				backend         text not null,
				returned        jsonb not null,
				top_score       real,
				returned_count  integer not null,
				degraded        boolean not null default false,
				rerank          jsonb
			);
			create index if not exists corpus_retrievals_at_idx on corpus_retrievals (at);
			create index if not exists corpus_retrievals_query_hash_idx on corpus_retrievals (query_hash);
			create table if not exists corpus_feedback (
				document_key  text not null,
				session_id    text not null,
				verdict       text not null check (verdict in ('helpful', 'unhelpful', 'stale', 'wrong', 'duplicate')),
				surface       text not null,
				at            timestamptz not null default now(),
				primary key (document_key, session_id)
			);
			create index if not exists corpus_feedback_document_idx on corpus_feedback (document_key)`,
	},
	// v1.7 phase 65 (doc watch): the planning refresh's per-page content hashes, so a restart ingests only the pages that
	// changed. One row per docs-plane destination and `.planning/` path. `destination` is a hash of the configured docs URL,
	// never the URL. A cutover to another plane misses the old rows and ingests. Written while
	// `SUBSTRATE_PLANNING_HASH_STORE` is on (the default; `off` skips the writes). An empty table costs nothing, so the step always runs, like
	// step 35). It takes version 39, after step 38 `corpus_reflect`.
	// Additive and idempotent: one new table, no existing row touched. An older release never names it. OPERATORS: rehearse on a
	// restored dump before production, like steps 33 to 35.
	{
		version: 39,
		name: "planning_page_hashes",
		phase: "expand",
		down: `drop table if exists planning_page_hashes`,
		sql: `
			create table if not exists planning_page_hashes (
				destination text not null,
				path        text not null,
				sha256      text not null,
				updated_at  timestamptz not null default now(),
				primary key (destination, path)
			)`,
	},
	// Worktree overlap in the brief (phase 68, FLEET-06): the paths each worktree last reported touching, so `memory_brief`
	// can name another session's worktree that edits the same files. Additive: two nullable-or-defaulted columns on the
	// registry table (step 36), runs with the registry and is not opt-in. NULL means the last report carried no list (an
	// older reporter, or a listing that failed), never "touches nothing".
	// OPERATORS: rehearse this step on a restored dump before applying it to production. It rewrites no row.
	{
		version: 40,
		name: "worktrees_changed_files",
		phase: "expand",
		down: `alter table worktrees drop column if exists changed_files; alter table worktrees drop column if exists files_truncated`,
		sql: `
			alter table worktrees add column if not exists changed_files jsonb;
			alter table worktrees add column if not exists files_truncated boolean not null default false`,
	},
	// candidates() filters lower(repo) and orders by last_seen_at. worktrees_repo_seen_idx is (repo, last_seen_at) and cannot
	// serve lower(repo). This index is its own step: step 40's contract is the two columns only.
	// OPERATORS: rehearse this step on a restored dump before applying it to production.
	{
		version: 41,
		name: "worktrees_repo_lower_seen_idx",
		phase: "expand",
		down: `drop index if exists worktrees_repo_lower_seen_idx`,
		sql: `
			create index if not exists worktrees_repo_lower_seen_idx on worktrees (lower(repo), last_seen_at desc)`,
	},
	// Security authority, not restart cache: retain terminal identities permanently. Native PostgreSQL backups must
	// include this table. Documentary down destroys non-reuse evidence and is never an automatic rollback action.
	{
		version: 42,
		name: "live_session_bindings",
		phase: "expand",
		down: `drop table if exists live_session_bindings`,
		sql: `
			create table if not exists live_session_bindings (
				session_id text primary key,
				owner_surface text not null,
				repo_id text not null,
				binding_proof_hash text not null,
				issued_at timestamptz not null,
				last_seen_at timestamptz not null,
				expires_at timestamptz not null,
				updated_at timestamptz not null,
				closed_at timestamptz,
				close_reason text,
				state text not null,
				steering text,
				planning_hash text
			);
			create index if not exists live_session_bindings_owner_repo_id_idx
				on live_session_bindings (owner_surface, repo_id, session_id) where closed_at is null;
			create index if not exists live_session_bindings_repo_id_idx
				on live_session_bindings (repo_id, session_id) where closed_at is null`,
	},
	// Cross-repository operations (phase 74): one row per operation key, and one row per repository step of it. The steps are
	// written before each git effect (`applying`, `compensating`) and after its outcome, so a crash leaves the state the retry
	// reads. Additive: two new tables; nothing existing is touched and an older release never names them. Always on, like step
	// 36: an empty table costs nothing. Not in the archive's closed table list: an operation is re-run, not restored.
	// OPERATORS: rehearse on a restored dump before production, like step 36.
	{
		version: 43,
		name: "cross_repo_operations",
		phase: "expand",
		down: `drop table if exists cross_repo_steps; drop table if exists cross_repo_operations`,
		sql: `
			create table if not exists cross_repo_operations (
				op_key       text primary key,
				fingerprint  text not null,
				branch       text not null,
				status       text not null check (status in ('running', 'done', 'rolled-back', 'needs-attention')),
				created_at   timestamptz not null,
				updated_at   timestamptz not null
			);
			create table if not exists cross_repo_steps (
				op_key      text not null references cross_repo_operations (op_key),
				idx         integer not null check (idx >= 0),
				repo        text not null,
				base_ref    text not null,
				planned_sha text not null,
				state       text not null check (state in ('pending', 'applying', 'applied', 'compensating', 'compensated', 'failed', 'parked')),
				detail      text,
				updated_at  timestamptz not null,
				primary key (op_key, idx)
			)`,
	},
	// Steering delivery order and durable command keys (phase 77, L77-01 to L77-04). Every queued row takes the directive's
	// delivery sequence, so the order a restart restores is the order the inbox gave, and the sequence never ties across a
	// restart. A keyed command stores its caller surface, key and request fingerprint on its row, so the unique key
	// `(transition, surface, key)` is the durable index a replay is answered from after a restart. Null on every unkeyed row.
	// Additive and idempotent: nullable columns and a partial unique index, no existing row touched. Rows written before this
	// step keep a null sequence and no key. OPERATORS: rehearse on a restored dump before production, like steps 33 to 34.
	{
		version: 44,
		name: "planning_steering_audit_delivery",
		optIn: "steering-audit",
		phase: "expand",
		down: `drop index if exists planning_steering_audit_idempotency_key; alter table planning_steering_audit drop column if exists idempotency_fingerprint; alter table planning_steering_audit drop column if exists idempotency_key; alter table planning_steering_audit drop column if exists idempotency_surface; alter table planning_steering_audit drop column if exists delivery_sequence`,
		sql: `
			alter table planning_steering_audit
				add column if not exists delivery_sequence bigint
				constraint planning_steering_audit_delivery_sequence_check check (
					delivery_sequence is null or (transition = 'queued' and delivery_sequence >= 1)
				);
			alter table planning_steering_audit add column if not exists idempotency_surface text;
			alter table planning_steering_audit add column if not exists idempotency_key text;
			alter table planning_steering_audit
				add column if not exists idempotency_fingerprint text
				constraint planning_steering_audit_idempotency_check check (
					(idempotency_key is null) = (idempotency_surface is null)
					and (idempotency_key is null) = (idempotency_fingerprint is null)
				);
			create unique index if not exists planning_steering_audit_idempotency_key
				on planning_steering_audit (transition, idempotency_surface, idempotency_key)
				where idempotency_key is not null`,
	},
	// Steering session movements (phase 77 replays, phase 67 restart hint): the committed result of the session-state step of
	// each acknowledgement. One row per acknowledged directive, written once after the session port answers, and never updated.
	// `session_status` is the reply's `session_state` status: `applied` is a movement the session committed (the one fact a
	// `checkpoint_hint` rests on), `unchanged` and `refused` moved nothing. `checkpoint_hint` records whether the reply named a
	// hint, so a restored listing and a replayed reply say what the first one said. Keyed on the directive, not the key, so it
	// serves restart listings too. Opt-in with step 33: it is written only while the audit table is on.
	// Additive and idempotent: one new table and its checks. An acknowledgement with no row (a crash between the audit row and
	// this write) carries no session state and no hint after a restart, which fails safe. OPERATORS: rehearse on a restored dump
	// before production, like steps 33 to 34.
	{
		version: 45,
		name: "planning_steering_movements",
		optIn: "steering-audit",
		phase: "expand",
		down: `drop table if exists planning_steering_movements`,
		sql: `
			create table if not exists planning_steering_movements (
				directive_id     text primary key,
				session_status   text not null check (session_status in ('unchanged', 'applied', 'refused')),
				session_state    text check (session_state in ('ACTIVE', 'CONTEXT_REFRESH', 'PAUSED', 'RESUMED')),
				refusal_reason   text,
				checkpoint_hint  boolean not null,
				recorded_at      timestamptz not null,
				constraint planning_steering_movements_shape check (
					(session_status = 'unchanged' and session_state is null and refusal_reason is null and not checkpoint_hint)
					or (session_status = 'applied' and session_state is not null and refusal_reason is null)
					or (session_status = 'refused' and session_state is not null and refusal_reason is not null and not checkpoint_hint)
				)
			)`,
	},
	// Corpus marker path (phase 66 closure): the explicit supersession marker of a document, a repo-relative path. It takes its
	// own column because `superseded_by` (step 38) is also the citation field's name for a document key. The rename is an
	// expand: a rename is not additive and the rollback contract forbids it, so the old column stays, unread and unwritten,
	// until a later contract step drops it. No backfill: the manifest is rebuilt by the corpus scan, and a row whose marker
	// differs from its stored value is rewritten on the next ingest. Always run (no opt-in), like step 35.
	// OPERATORS: rehearse on a restored dump before production, like steps 35 to 38.
	{
		version: 46,
		name: "corpus_documents_superseded_by_path",
		phase: "expand",
		down: `alter table corpus_documents drop column if exists superseded_by_path`,
		sql: `alter table corpus_documents add column if not exists superseded_by_path text`,
	},
	// Forget time (v1.8 phase 78, the index-to-ledger direction of the cross-layer reconcile). A forget sets `superseded_by` to its
	// marker and nothing else records when it happened, so an index forget could not be windowed against the ledger's `memory.forget`
	// notes. `markMemoryForgotten` sets the column. A row forgotten before this step has no time, so it is in no window and the
	// reconcile does not judge it. OPERATORS: rehearse this step on a restored dump before applying it to production.
	{
		version: 47,
		name: "memory_entries_forgotten_at",
		phase: "expand",
		down: `alter table memory_entries drop column if exists forgotten_at`,
		sql: `
			alter table memory_entries add column if not exists forgotten_at timestamptz;
			create index if not exists memory_forgotten_at_idx on memory_entries (forgotten_at) where forgotten_at is not null`,
	},
	// Forgotten-at index built without a table lock (v1.8 phase 78, after step 47). Step 47 builds the same index non-concurrently
	// inside its transaction, which holds ACCESS EXCLUSIVE on `memory_entries` for the build. This step builds it CONCURRENTLY, outside
	// any transaction (`transactional: false`), and is a no-op where a valid index already exists. A failed concurrent build leaves an
	// INVALID index that `if not exists` would skip. `recoverInvalidIndex` names this index: `migrate()` drops an INVALID copy before the step
	// runs, so the guard below passes in the normal case. The guard still raises if an INVALID index survives the drop, so nothing is skipped
	// silently. A valid index is never dropped. The ledger row is written after the build succeeds, so a failure is retried on the next boot.
	// Step 47 is unchanged: its text is digest-pinned.
	// OPERATORS: a build that outlasts migrate's statement_timeout on a large table leaves an invalid index; the next boot drops it and builds
	// again. Rehearse on a restored dump before production.
	{
		version: 48,
		name: "memory_entries_forgotten_at_index_concurrent",
		transactional: false,
		recoverInvalidIndex: "memory_forgotten_at_idx",
		phase: "expand",
		down: `drop index if exists memory_forgotten_at_idx`,
		sql: `
			do $$
			begin
				if exists (
					select 1
					from pg_index
					join pg_class on pg_class.oid = pg_index.indexrelid
					where pg_class.relname = 'memory_forgotten_at_idx' and not pg_index.indisvalid
				) then
					raise exception 'memory_forgotten_at_idx is INVALID after a failed concurrent build; the migration is refused until an operator drops it: drop index concurrently if exists memory_forgotten_at_idx (see docs/runbooks/rollback-compat.md, forget time)';
				end if;
			end
			$$;
			create index concurrently if not exists memory_forgotten_at_idx on memory_entries (forgotten_at) where forgotten_at is not null`,
	},
	// Context matrix entries: one row per candidate decision, fact, warning or todo extracted from a planning source document.
	// A row is written as `candidate` and moves to `accepted` or `superseded`; `superseded_by` names the entry that replaced it.
	// `source_sha256` is the digest of the source file the row was extracted from. Additive: one new table and two indexes.
	// Writes no rows and changes no existing row. Rollback (additive table, no data migration): DROP TABLE IF EXISTS context_matrix_entries.
	// OPERATORS: rehearse on a restored dump before production, like the other expand steps.
	{
		version: 49,
		name: "context_matrix_entries",
		phase: "expand",
		down: `drop table if exists context_matrix_entries`,
		sql: `
			create table if not exists context_matrix_entries (
				entry_id         text primary key,
				realm            text not null default 'default',
				milestone        text not null,
				phase            text not null,
				source_path      text not null,
				source_sha256    text not null,
				entry_kind       text not null check (entry_kind in ('decision', 'fact', 'warning', 'todo')),
				body_redacted    text not null,
				status           text not null default 'candidate' check (status in ('candidate', 'accepted', 'superseded')),
				superseded_by    text null,
				created_at       timestamptz not null default now()
			);
			create index if not exists context_matrix_entries_realm_milestone_phase_idx
				on context_matrix_entries (realm, milestone, phase);
			create index if not exists context_matrix_entries_source_sha256_idx
				on context_matrix_entries (source_sha256)`,
	},
	// F1 graph history: append-only per-graph event log, partitioned by occurred_at. The table is created plain here
	// (the boot migrator only holds additive CREATE statements); converting it to a Timescale hypertable with a 30-day
	// compression policy is an operator step once the plane confirms the TimescaleDB extension (see
	// docs/data/f1-f7-model.md), so a plain Postgres rehearsal DB applies this step unchanged. No payload text is
	// stored: only structural ids and the event kind. OPERATORS: rehearse on a restored dump before production, like
	// the other expand steps.
	{
		version: 50,
		name: "graph_history",
		phase: "expand",
		down: `drop table if exists graph_history`,
		sql: `
			create table if not exists graph_history (
				graph_id    text not null,
				node_id     text not null,
				occurred_at timestamptz not null,
				event_kind  text not null check (event_kind in ('register', 'claim', 'release', 'complete', 'heartbeat')),
				seq         bigint not null default 0,
				primary key (graph_id, occurred_at, node_id)
			);
			create index if not exists graph_history_occurred_at_idx on graph_history (occurred_at desc)`,
	},
	// F2 rollups, F3 downsampled buckets and F4 burn forecasts: small summary tables fed by refresh jobs. They never
	// hold event payloads, only counts and aggregates, so nothing here is PII. Additive: three new tables and three
	// indexes. OPERATORS: rehearse on a restored dump before production, like the other expand steps.
	{
		version: 51,
		name: "rollup_telemetry_forecast",
		phase: "expand",
		down: `drop table if exists ledger_forecast_snapshots; drop table if exists telemetry_buckets; drop table if exists rollup_freshness`,
		sql: `
			create table if not exists rollup_freshness (
				layer         text not null check (layer in ('ledger', 'index', 'cache')),
				bucket_start  timestamptz not null,
				row_count     bigint not null,
				refreshed_at  timestamptz not null,
				primary key (layer, bucket_start)
			);
			create table if not exists telemetry_buckets (
				bucket_start  timestamptz not null,
				metric        text not null,
				sample_count  bigint not null,
				sum_value     double precision not null,
				min_value     double precision not null,
				max_value     double precision not null,
				avg_value     double precision not null,
				primary key (bucket_start, metric)
			);
			create table if not exists ledger_forecast_snapshots (
				id           text primary key,
				window_days  integer not null check (window_days between 1 and 90),
				computed_at  timestamptz not null,
				burn_rate    double precision not null,
				error_bound  double precision not null,
				p95_ms       integer not null,
				advisory     boolean not null default true
			);
			create index if not exists rollup_freshness_refreshed_at_idx on rollup_freshness (refreshed_at desc);
			create index if not exists telemetry_buckets_metric_idx on telemetry_buckets (metric, bucket_start desc);
			create index if not exists ledger_forecast_snapshots_computed_at_idx on ledger_forecast_snapshots (computed_at desc)`,
	},
	// F5 ordered event log, F6 causal recall items and F7 retrieval evaluations: append-only logs that the new read
	// operations answer from. Structural ids, hashes and counters only; no transcripts or payload text. Additive: three
	// new tables and three indexes. OPERATORS: rehearse on a restored dump before production, like the other expand
	// steps.
	{
		version: 52,
		name: "eventlog_causal_retrieval",
		phase: "expand",
		down: `drop table if exists retrieval_evals; drop table if exists causal_recall_items; drop table if exists ordered_event_log`,
		sql: `
			create table if not exists ordered_event_log (
				event_id    text primary key,
				kind        text not null,
				surface     text not null,
				graph_id    text not null,
				seq         bigint not null default 0,
				occurred_at timestamptz not null
			);
			create table if not exists causal_recall_items (
				item_id     text primary key,
				source      text not null,
				chain_link  text not null,
				bank        text not null,
				graph_id    text not null,
				created_at  timestamptz not null
			);
			create table if not exists retrieval_evals (
				query_id     text primary key,
				mode         text not null check (mode in ('naive', 'hybrid')),
				recall_at_5  double precision not null,
				cited        boolean not null,
				latency_ms   integer not null,
				evaluated_at timestamptz not null
			);
			create index if not exists ordered_event_log_graph_occurred_idx on ordered_event_log (graph_id, occurred_at);
			create index if not exists causal_recall_items_graph_created_idx on causal_recall_items (graph_id, created_at);
			create index if not exists retrieval_evals_mode_eval_idx on retrieval_evals (mode, evaluated_at desc)`,
	},
	// Phase 92 file provenance sidecar (v1.11 phase 92, U2): the two columns the
	// (repo, path) row does not already carry. `sha256`, `manifest_seq` and
	// `ingested_at` already store the checksum, the sequence and the ingested-at,
	// so only `generated-at` (the header instant, as written) and the recall-inline
	// `class` are new. Both are nullable: a row written before this step reads as
	// legacy, never as verified. Writers: ingest stores verified/legacy at write;
	// only a drift transition stores drifted. Additive and idempotent: two nullable
	// columns, no existing row touched; an older release never names them.
	// OPERATORS: rehearse on a restored dump before production, like steps 33 to 35.
	{
		version: 53,
		name: "corpus_documents_provenance_sidecar",
		phase: "expand",
		down: `alter table corpus_documents drop column if exists prov_generated_at; alter table corpus_documents drop column if exists prov_class`,
		sql: `
			alter table corpus_documents add column if not exists prov_generated_at timestamptz;
			alter table corpus_documents add column if not exists prov_class text constraint corpus_documents_prov_class_check check (prov_class is null or prov_class in ('verified', 'legacy', 'drifted'))`,
	},
	// FSM Program SB-1 (SPE-45202): the Loop Contract registry (F1). Four
	// plain-Postgres tables in the index (ADR 0004: no hypertables, no
	// Timescale policies) holding the contract artefacts every project pins
	// against: versions, per-project FSM table pins, the guard catalogue and
	// the state-mapping registry. The registry module is
	// `loop-contract-registry.ts`; artefacts are immutable once written (a
	// pin is replaced only by a re-pin of the same table, which is itself a
	// registration). Additive and idempotent, like every expand step.
	{
		version: 54,
		name: "contract_versions",
		phase: "expand",
		down: `drop table if exists contract_versions`,
		sql: `
			create table if not exists contract_versions (
				contract_id text not null,
				major       integer not null,
				minor       integer not null,
				status      text not null constraint contract_versions_status_check check (status in ('admitted', 'superseded')),
				admitted_by text,
				created_at  timestamptz not null default now(),
				primary key (contract_id, major, minor)
			);
			create index if not exists contract_versions_contract_idx on contract_versions (contract_id, major desc, minor desc)`,
	},
	{
		version: 55,
		name: "contract_table_pins",
		phase: "expand",
		down: `drop table if exists contract_table_pins`,
		sql: `
			create table if not exists contract_table_pins (
				project        text not null,
				table_name     text not null,
				contract_id    text not null,
				table_version  text not null,
				contract_major integer not null,
				contract_minor integer not null,
				digest         text not null,
				pinned_at      timestamptz not null default now(),
				primary key (project, table_name)
			);
			create index if not exists contract_table_pins_contract_idx on contract_table_pins (contract_id, contract_major)`,
	},
	{
		version: 56,
		name: "contract_guards",
		phase: "expand",
		down: `drop table if exists contract_guards`,
		sql: `
			create table if not exists contract_guards (
				contract_id    text not null,
				contract_major integer not null,
				guard_name     text not null,
				spec           jsonb not null,
				digest         text not null,
				created_at     timestamptz not null default now(),
				primary key (contract_id, contract_major, guard_name)
			)`,
	},
	{
		version: 57,
		name: "contract_mappings",
		phase: "expand",
		down: `drop table if exists contract_mappings`,
		sql: `
			create table if not exists contract_mappings (
				contract_id    text not null,
				contract_major integer not null,
				from_project   text not null,
				from_state     text not null,
				to_project     text not null,
				to_state       text not null,
				notes          text,
				created_at     timestamptz not null default now(),
				primary key (contract_id, contract_major, from_project, from_state, to_project)
			)`,
	},
	// FSM Program SB-4 (SPE-45222): the HTIL bus (F6). One plain-Postgres
	// table in the index (ADR 0004: no hypertables, no Timescale policies)
	// holding the shared question queue: one row per operator item, its
	// askers as a jsonb array on the row, its lifecycle
	// (open/answered/expired) and its SLA due instant. The bus module is
	// `loop-htil-bus.ts`; the table is the queue's truth and the
	// ask/answer/expire events are its routing mirror. Additive and
	// idempotent, like every expand step.
	{
		version: 58,
		name: "htil_questions",
		phase: "expand",
		down: `drop table if exists htil_questions`,
		sql: `
			create table if not exists htil_questions (
				question_id    text not null,
				fingerprint    text not null,
				project        text not null,
				graph_id       text not null,
				node_id        text,
				correlation_id text,
				header         text not null,
				question       text not null,
				why            text,
				options        jsonb not null default '[]',
				default_answer text,
				blocking       boolean not null default true,
				severity       text not null constraint htil_questions_severity_check check (severity in ('critical', 'high', 'normal')),
				status         text not null constraint htil_questions_status_check check (status in ('open', 'answered', 'expired')),
				asked_at       timestamptz not null,
				due_at         timestamptz not null,
				askers         jsonb not null default '[]',
				answer         text,
				answered_by    text,
				answered_at    timestamptz,
				expired_at     timestamptz,
				created_at     timestamptz not null default now(),
				updated_at     timestamptz not null default now(),
				primary key (question_id)
			);
			create index if not exists htil_questions_open_fingerprint_idx on htil_questions (fingerprint) where status = 'open';
			create index if not exists htil_questions_status_due_idx on htil_questions (status, due_at)`,
	},
	// FSM Program SB-3 (SPE-45219): federated conformance, hosted (F3).
	// The SB-1 registry gains corpus storage: one row per (contract,
	// corpus version) holding the publisher's fixture artefact verbatim
	// (its digest verified at registration under the publisher's rule).
	// Plain Postgres (ADR 0004), additive and idempotent.
	{
		version: 59,
		name: "contract_corpora",
		phase: "expand",
		down: `drop table if exists contract_corpora`,
		sql: `
			create table if not exists contract_corpora (
				contract_id        text not null,
				corpus_version     integer not null,
				fsm_schema_version integer not null,
				digest             text not null,
				body               jsonb not null,
				source             jsonb not null,
				created_at         timestamptz not null default now(),
				primary key (contract_id, corpus_version)
			)`,
	},
	// FSM Program SB-3 (SPE-45219): the conformance module's own tables.
	// Submissions are FSM tables offered by the four projects (in the
	// contract dialect, digest-verified at intake); verdicts are the
	// hosted runner's answers — one row per evaluation, the failing
	// walks named in jsonb, mirrored as loop.conformance.* events in
	// the ledger. Plain Postgres (ADR 0004), additive and idempotent.
	{
		version: 60,
		name: "conformance_submissions_verdicts",
		phase: "expand",
		down: `drop table if exists conformance_verdicts; drop table if exists conformance_submissions`,
		sql: `
			create table if not exists conformance_submissions (
				submission_id text not null,
				project       text not null,
				table_name    text not null,
				contract_id   text not null,
				table_version text not null,
				table_digest  text not null,
				table_body    jsonb not null,
				notes         jsonb not null default '[]',
				submitted_by  text,
				created_at    timestamptz not null default now(),
				primary key (submission_id)
			);
			create index if not exists conformance_submissions_project_idx on conformance_submissions (project, created_at);
			create table if not exists conformance_verdicts (
				verdict_id        text not null,
				submission_id     text not null,
				corpus_contract_id text not null,
				corpus_version    integer not null,
				corpus_digest     text not null,
				outcome           text not null constraint conformance_verdicts_outcome_check check (outcome in ('pass', 'fail')),
				walks_total       integer not null,
				walks_passed      integer not null,
				failing_walks     jsonb not null default '[]',
				evaluated_at      timestamptz not null,
				created_at        timestamptz not null default now(),
				primary key (verdict_id)
			);
			create index if not exists conformance_verdicts_submission_idx on conformance_verdicts (submission_id, created_at);
			create index if not exists conformance_verdicts_outcome_idx on conformance_verdicts (outcome, created_at)`,
	},
	// FSM Program SB-6 (SPE-45225): the Stack Release Train's tables.
	// Closeouts are the four projects' milestone records in UT-8's
	// declared format, taken in once and immutable (a re-shipped
	// milestone is a new milestone name, never a rewritten closeout);
	// runs are constructions over named closeout sets plus the hourly
	// root, each carrying the joint root and the anchor record that
	// would be submitted. Plain Postgres (ADR 0004), additive and
	// idempotent.
	{
		version: 61,
		name: "train_closeouts",
		phase: "expand",
		down: `drop table if exists train_closeouts`,
		sql: `
			create table if not exists train_closeouts (
				project         text not null,
				milestone       text not null,
				tree_hash       text not null,
				ci_verdict_hash text not null,
				closeout_hash   text not null,
				record          jsonb not null,
				created_at      timestamptz not null default now(),
				primary key (project, milestone)
			);
			create index if not exists train_closeouts_hash_idx on train_closeouts (closeout_hash)`,
	},
	{
		version: 62,
		name: "train_runs",
		phase: "expand",
		down: `drop table if exists train_runs`,
		sql: `
			create table if not exists train_runs (
				run_id        text not null,
				hourly_root   text not null,
				joint_root    text not null,
				leaves        jsonb not null,
				anchor_record jsonb not null,
				created_at    timestamptz not null default now(),
				primary key (run_id)
			);
			create index if not exists train_runs_joint_root_idx on train_runs (joint_root, created_at)`,
	},
	// Muse Code Actions (programme design §7): the Session Lane's work-order
	// queue. One plain-Postgres table in the index (ADR 0004: no
	// hypertables, no Timescale policies) holding one row per work
	// order: the order (engine, repo, ref, head, task, trigger,
	// requester), its lifecycle (open/claimed/done/failed) and its
	// claim and result. The queue module is `loop-actions-queue.ts`;
	// the table is the queue's truth and the
	// actions.work_order.* events are its routing mirror. Additive
	// and idempotent, like every expand step.
	{
		version: 63,
		name: "actions_work_orders",
		phase: "expand",
		down: `drop table if exists actions_work_orders`,
		sql: `
			create table if not exists actions_work_orders (
				order_id         text not null,
				engine           text not null constraint actions_work_orders_engine_check check (engine in ('spark', 'wonder', 'auto')),
				repo             text not null,
				ref_kind         text not null constraint actions_work_orders_ref_kind_check check (ref_kind in ('pull_request', 'issue')),
				ref_number       integer not null,
				head_sha         text,
				task             text not null,
				trigger_kind     text not null constraint actions_work_orders_trigger_kind_check check (trigger_kind in ('converge_stop', 'cycling', 'workflow_files', 'summons')),
				trigger_evidence jsonb not null default '{}',
				requester        text not null,
				status           text not null constraint actions_work_orders_status_check check (status in ('open', 'claimed', 'done', 'failed')),
				claimed_by       text,
				claimed_at       timestamptz,
				result           jsonb,
				opened_at        timestamptz not null,
				closed_at        timestamptz,
				created_at       timestamptz not null default now(),
				updated_at       timestamptz not null default now(),
				primary key (order_id)
			);
			create index if not exists actions_work_orders_status_opened_idx on actions_work_orders (status, opened_at);
			create index if not exists actions_work_orders_repo_ref_idx on actions_work_orders (repo, ref_kind, ref_number)`,
	},
	// KB Module Programme Wave 2 (extraction contract): the yield sidecar on
	// the corpus manifest. A document the plane reports as processed can still
	// carry an empty or degraded extraction (the LightRAG LLM bridge serves an
	// empty extraction, sentinel-marked, when its own breaker is open, and the
	// plane graphs it without complaint). These columns record the extraction
	// audit's verdict per row: `yield_state` is null until audited, then
	// 'verified' or 'quarantined'; `yield_reason` names why a quarantined row
	// was held ('empty-extraction' or 'degraded-extraction'); `yield_audited_at`
	// is when the audit last looked. Quarantine is a label, never a delete: the
	// row and its plane document stay, visible in corpus status, and a later
	// audit that finds real extraction clears the row back to 'verified'.
	// Additive and idempotent: three nullable columns, no existing row touched;
	// an older release never names them.
	// OPERATORS: rehearse on a restored dump before production, like steps 33 to 35.
	{
		version: 64,
		name: "corpus_documents_extraction_yield_sidecar",
		phase: "expand",
		down: `alter table corpus_documents drop column if exists yield_audited_at; alter table corpus_documents drop column if exists yield_reason; alter table corpus_documents drop column if exists yield_state`,
		sql: `
			alter table corpus_documents add column if not exists yield_state text constraint corpus_documents_yield_state_check check (yield_state is null or yield_state in ('verified', 'quarantined'));
			alter table corpus_documents add column if not exists yield_reason text;
			alter table corpus_documents add column if not exists yield_audited_at timestamptz`,
	},
	// Dataplane foundations (v117 phase 112, MF2 and MF3): the transactional
	// outbox and the idempotent consumer kit. `fabric_outbox` holds an event
	// enqueued inside its producer's transaction (`fabric-outbox.ts`) until a
	// relay publishes it under its dedupe key and marks it published; rows are
	// never deleted. `fabric_consumed` records which consumer has applied which
	// dedupe key, and `fabric_dlq` holds one dead-letter row per message a
	// consumer gave up on (`fabric-consumer.ts`). Additive and idempotent: three
	// new tables and one partial index, no existing table or column touched.
	// Nothing writes them until a producer is wired behind its own flag.
	{
		version: 65,
		name: "fabric_outbox_consumer_kit",
		phase: "expand",
		down: `drop table if exists fabric_dlq; drop table if exists fabric_consumed; drop table if exists fabric_outbox`,
		sql: `
			create table if not exists fabric_outbox (
				id           bigint generated always as identity primary key,
				dedupe_key   text not null unique,
				subject      text not null,
				payload      jsonb not null,
				created_at   timestamptz not null default now(),
				published_at timestamptz,
				attempts     integer not null default 0,
				last_error   text
			);
			create index if not exists fabric_outbox_pending_idx on fabric_outbox (id) where published_at is null;
			create table if not exists fabric_consumed (
				consumer    text not null,
				dedupe_key  text not null,
				consumed_at timestamptz not null,
				primary key (consumer, dedupe_key)
			);
			create table if not exists fabric_dlq (
				consumer   text not null,
				dedupe_key text not null,
				attempts   integer not null,
				error      text not null,
				failed_at  timestamptz not null,
				primary key (consumer, dedupe_key)
			)`,
	},
	// MF21 memory receipts (v1.17 phase 115, SUBSTRATE_MEMORY_RECEIPTS): one row per accepted memory write, keyed by
	// (bank, dedupe_key). The writer (`memory-receipts.ts`, `recordAcceptedReceipt`) inserts with ON CONFLICT DO NOTHING, so
	// a repeated write under one key records one receipt. No row is ever updated or deleted here; `anchor_period` is filled by
	// the anchor writer once the covering hour is published. Opt-in (`memory-receipts`): the table exists only where the flag
	// is on, and a receipt store failure is fail-closed: `governMemoryWrite` answers denied (receipt.failed) and removes the
	// entry the write inserted, so a denied write never leaves a receipt-less entry standing. Additive and idempotent: one new
	// table, no existing row touched.
	// OPERATORS: rehearse on a restored dump before production, like the other expand steps.
	{
		version: 66,
		name: "memory_receipts",
		optIn: "memory-receipts",
		phase: "expand",
		down: `drop table if exists memory_receipts`,
		sql: `
			create table if not exists memory_receipts (
				bank           text not null,
				dedupe_key     text not null,
				event_hash     text not null check (event_hash ~ '^[0-9a-f]{64}$'),
				anchor_period  text,
				recorded_at    timestamptz not null default now(),
				primary key (bank, dedupe_key)
			)`,
	},
	// phase-113a:begin
	// v117 phase 113 (MF6): recall utility feedback. `recall_issued` holds one row per recall id the fan-out answered, with the writer it
	// answered; `recall_feedback` holds one verdict per (recall_id, item_key). Both are additive: two new tables with primary keys, and no
	// existing table or column is touched. Nothing writes them until SUBSTRATE_RECALL_FEEDBACK is on.
	{
		version: 67,
		name: "recall_feedback_and_issued",
		phase: "expand",
		down: `drop table if exists recall_feedback; drop table if exists recall_issued`,
		sql: `
			create table if not exists recall_issued (
				recall_id    text primary key,
				created_at   timestamptz not null,
				caller_scope text not null
			);
			create table if not exists recall_feedback (
				recall_id  text not null,
				item_key   text not null,
				source     text not null,
				intent     text not null,
				outcome    text not null constraint recall_feedback_outcome_check check (outcome in ('used', 'ignored', 'helpful', 'contradicted')),
				created_at timestamptz not null,
				primary key (recall_id, item_key)
			)`,
	},
	// v117 phase 113 (MF8): the durable copy of the recall source bandit's arms. The live masses are in Dragonfly; each reward upserts its
	// arm here, never lowering it, and a cold start restores from it. Additive: one new table with a primary key. Nothing writes it until
	// SUBSTRATE_RECALL_BANDIT is shadow or enforce. Alpha and beta are fractional (a graded F20 reward adds a fraction), hence double precision.
	{
		version: 68,
		name: "recall_bandit_snapshot",
		phase: "expand",
		down: `drop table if exists recall_bandit_snapshot`,
		sql: `
			create table if not exists recall_bandit_snapshot (
				intent     text not null,
				source     text not null,
				alpha      double precision not null check (alpha >= 1),
				beta       double precision not null check (beta >= 1),
				updated_at timestamptz not null,
				primary key (intent, source)
			)`,
	},
	// phase-113a:end
	// phase-116c:begin
	// v117 phase 116 (MF26): the utility-driven recall decay's per-kind state. One row per memory kind (`memory_entries.kind`), rewritten from
	// `recall_feedback` joined to `memory_entries` on the entry id. Additive: one new table with a primary key, and no existing table or column
	// is touched. Nothing reads or writes it until SUBSTRATE_RECALL_DECAY is on. The index is plain Postgres (ADR 0004), so the aggregate is a
	// table, not a continuous aggregate.
	{
		version: 69,
		name: "recall_decay_state",
		phase: "expand",
		down: `drop table if exists recall_decay_state`,
		sql: `
			create table if not exists recall_decay_state (
				memory_class text primary key,
				half_life_s  double precision not null check (half_life_s > 0),
				utility_sum  double precision not null check (utility_sum >= 0),
				sample_count double precision not null check (sample_count >= 0),
				refreshed_at timestamptz not null
			)`,
	},
	// phase-116c:end
	// ADR 0029: the document index, the docs plane kept in this database (SUBSTRATE_DOCS_BACKEND=index). Opt-in, so a deployment on
	// another docs backend never needs the pgvector extension. Both tables are derived from the repositories and rebuilt by re-ingest.
	{
		version: 70,
		name: "doc_index",
		phase: "expand",
		optIn: "doc-index",
		down: `drop table if exists doc_index_chunks; drop table if exists doc_index_documents`,
		sql: `
			create extension if not exists vector;
			create table if not exists doc_index_documents (
				dataset     text not null,
				source_url  text not null,
				document_id text not null unique,
				title       text not null,
				commit_sha  text,
				sha256      text not null,
				version     int not null check (version > 0),
				model       text not null,
				chunk_count int not null check (chunk_count >= 0),
				updated_at  timestamptz not null default now(),
				primary key (dataset, source_url)
			);
			create table if not exists doc_index_chunks (
				document_id  text not null references doc_index_documents (document_id) on delete cascade,
				ordinal      int not null,
				dataset      text not null,
				title        text not null,
				heading_path text not null,
				content      text not null,
				embedding    vector(384) not null,
				tsv          tsvector generated always as (to_tsvector('english', title || ' ' || heading_path || ' ' || content)) stored,
				primary key (document_id, ordinal)
			);
			create index if not exists doc_index_chunks_tsv_idx on doc_index_chunks using gin (tsv);
			create index if not exists doc_index_chunks_dataset_idx on doc_index_chunks (dataset);
			create index if not exists doc_index_chunks_embedding_idx on doc_index_chunks using hnsw (embedding vector_cosine_ops)`,
	},
	// Distributed memory banks and the directed edges between them (HINDSIGHT_BANK_TOPOLOGY). Additive and unconditional.
	{
		version: 71,
		name: "memory_banks",
		phase: "expand",
		down: `drop table if exists memory_bank_edges; drop table if exists memory_banks`,
		sql: `
			create table if not exists memory_banks (
				bank       text primary key,
				kind       text not null check (kind in ('surface', 'repo', 'topic')),
				repo       text,
				mission    text,
				readers    text[] not null default '{}',
				created_by text not null,
				created_at timestamptz not null default now()
			);
			create table if not exists memory_bank_edges (
				from_bank    text not null,
				to_bank      text not null,
				kind         text not null check (kind in ('derives_from', 'depends_on', 'same_repo', 'same_topic', 'supersedes', 'informs')),
				weight       double precision not null default 1 check (weight >= 0 and weight <= 1),
				evidence_ref text,
				created_by   text not null,
				by_operator  boolean not null default false,
				created_at   timestamptz not null default now(),
				primary key (from_bank, to_bank, kind)
			)`,
	},
	// The review host's two escalation kinds: `silent_round` (no review verdict arrived) and `non_converge` (two or more
	// rounds below 5/5). Widens step 63's check constraint in one statement, so no write ever sees the column unchecked;
	// every stored row already satisfies the wider set, and an older release writes only values inside it.
	// `down` restores the narrow set and is refused while a row holds either new kind.
	{
		version: 72,
		name: "actions_work_orders_trigger_kinds_widened",
		phase: "expand",
		down: `alter table actions_work_orders drop constraint if exists actions_work_orders_trigger_kind_check, add constraint actions_work_orders_trigger_kind_check check (trigger_kind in ('converge_stop', 'cycling', 'workflow_files', 'summons'))`,
		sql: `alter table actions_work_orders drop constraint if exists actions_work_orders_trigger_kind_check, add constraint actions_work_orders_trigger_kind_check check (trigger_kind in ('converge_stop', 'cycling', 'workflow_files', 'summons', 'silent_round', 'non_converge'))`,
	},
	// FR-06 / ADR 0031: step 52's F6 causal recall items and F7 retrieval evaluations never gained a writer or a
	// reader (zero insert paths in the tree, zero rows in production at the 2026-12-27 census) and are retired so
	// the DDL stops looking alive. F5's ordered_event_log is NOT retired: the planning steering store writes it
	// in the same transaction as planning_steering_audit. The down recreates both tables exactly as step 52
	// defined them. The census is a point-in-time fact, so the up fails closed like step 48: its do block takes an
	// ACCESS EXCLUSIVE lock on each table before checking it, so no insert can land between the check and the drop
	// (the lock is held until the step's transaction commits: the step leaves `transactional` unset, so migrate() sends
	// begin, the do block, both drops and the ledger insert, then commit, on one reserved connection), and raises before
	// either drop when either table holds a row, so the drop never destroys data the down cannot restore.
	{
		version: 73,
		name: "retire_f6_f7_tables",
		phase: "contract",
		down: `
			create table if not exists causal_recall_items (
				item_id     text primary key,
				source      text not null,
				chain_link  text not null,
				bank        text not null,
				graph_id    text not null,
				created_at  timestamptz not null
			);
			create table if not exists retrieval_evals (
				query_id     text primary key,
				mode         text not null check (mode in ('naive', 'hybrid')),
				recall_at_5  double precision not null,
				cited        boolean not null,
				latency_ms   integer not null,
				evaluated_at timestamptz not null
			);
			create index if not exists causal_recall_items_graph_created_idx on causal_recall_items (graph_id, created_at);
			create index if not exists retrieval_evals_mode_eval_idx on retrieval_evals (mode, evaluated_at desc)`,
		sql: `
			do $$
			begin
				if to_regclass('causal_recall_items') is not null then
					lock table causal_recall_items in access exclusive mode;
					if exists (select 1 from causal_recall_items) then
						raise exception 'causal_recall_items holds rows; step 73 (retire_f6_f7_tables) is refused because its drop would destroy them (see docs/adr/0031-f6-f7-retirement.md)';
					end if;
				end if;
				if to_regclass('retrieval_evals') is not null then
					lock table retrieval_evals in access exclusive mode;
					if exists (select 1 from retrieval_evals) then
						raise exception 'retrieval_evals holds rows; step 73 (retire_f6_f7_tables) is refused because its drop would destroy them (see docs/adr/0031-f6-f7-retirement.md)';
					end if;
				end if;
			end
			$$;
			drop table if exists causal_recall_items;
			drop table if exists retrieval_evals`,
	},
	// ADR 0033 tool-call receipts (SUBSTRATE_TOOL_RECEIPTS): one new table, opt-in (`tool-receipts`), no existing row touched.
	{ version: 74, name: "tool_call_receipts", optIn: "tool-receipts", phase: "expand", down: `drop table if exists tool_call_receipts`, sql: TOOL_RECEIPTS_TABLE_SQL },
	// ADR 0033 data plane feature engine (SUBSTRATE_DATAPLANE): two new tables, opt-in (`dataplane`), no existing row touched.
	{ version: 75, name: "dataplane_feature_engine", optIn: "dataplane", phase: "expand", down: DATAPLANE_TABLES_DOWN_SQL, sql: DATAPLANE_TABLES_SQL },
	// ADR 0033 CF-EVENTS-04: a consumer's dead letter keeps the message's subject and payload. Two nullable columns; rows without them stay.
	{ version: 76, name: "fabric_dlq_message", phase: "expand", down: `alter table fabric_dlq drop column if exists subject; alter table fabric_dlq drop column if exists payload`, sql: `alter table fabric_dlq add column if not exists subject text; alter table fabric_dlq add column if not exists payload jsonb` },
	// ADR 0033 CF-SWARM-03: the fleet-wide task transition history. One new table, opt-in (`dataplane`), no existing row touched.
	{ version: 77, name: "swarm_task_transitions", optIn: "dataplane", phase: "expand", down: SWARM_TRANSITIONS_TABLE_DOWN_SQL, sql: SWARM_TRANSITIONS_TABLE_SQL },
	// ADR 0033: the plane also closes a directive it withdraws (revoked, retargeted or lost a contention). Same opt-in as step 33;
	// the check is only widened, so every existing row still passes.
	{ version: 78, name: "planning_steering_audit_withdrawn", optIn: "steering-audit", phase: "expand", down: `alter table planning_steering_audit drop constraint if exists planning_steering_audit_reason_check, add constraint planning_steering_audit_reason_check check (reason is null or (transition = 'acknowledged' and outcome = 'declined' and reason = 'timeout')) not valid`, sql: `alter table planning_steering_audit drop constraint if exists planning_steering_audit_reason_check, add constraint planning_steering_audit_reason_check check (reason is null or (transition = 'acknowledged' and outcome = 'declined' and reason in ('timeout', 'withdrawn')))` },
	// ADR 0033 CF-CORPUS-13: every replaced corpus document version, so an older one offered again is recognised. One new table.
	{ version: 79, name: "corpus_seen_versions", optIn: "dataplane", phase: "expand", down: `drop table if exists corpus_seen_versions`, sql: `create table if not exists corpus_seen_versions (repo text not null, path text not null, content_sha256 text not null, commit_sha text, replaced_at timestamptz not null, primary key (repo, path, content_sha256))` },
	// ADR 0033 CF-RECALL-09: sentinels of the index write and read probe, in a table no recall reads.
	{ version: 80, name: "recall_probe_sentinels", optIn: "dataplane", phase: "expand", down: `drop table if exists recall_probe_sentinels`, sql: `create table if not exists recall_probe_sentinels (sentinel_id text primary key)` },
	// ADR 0033 CF-SESSIONS-05: one row per session in a checkout, so two sessions sharing one are both seen. The worktrees row keeps the newest report only.
	{ version: 81, name: "worktree_sessions", optIn: "dataplane", phase: "expand", down: `drop table if exists worktree_sessions`, sql: `create table if not exists worktree_sessions (host text not null, path text not null, session_id text not null, graph_id text, changed_files jsonb, files_truncated boolean not null default false, last_seen_at timestamptz not null, primary key (host, path, session_id))` },
	// CDP-163-03: the durable copy of live-state facts the CF-STEERING-05 outbox writes. One new table, opt-in (`dataplane`).
	{ version: 82, name: "live_facts", optIn: "dataplane", phase: "expand", down: `drop table if exists live_facts`, sql: LIVE_FACTS_TABLE_SQL },
	// ADR 0033: durable rotation cursors for bounded sweeps. One new table, opt-in (`dataplane`), no existing row touched.
	{ version: 83, name: "dataplane_sweep_cursors", optIn: "dataplane", phase: "expand", down: SWEEP_CURSORS_TABLE_DOWN_SQL, sql: SWEEP_CURSORS_TABLE_SQL },
 ];

/** The steps `migrate()` runs for these opt-ins, in version order. A step whose opt-in is off is left out and not ledgered. */
export function applicableMigrationSteps(optIns: MigrationOptIns): ReadonlyArray<(typeof MIGRATION_STEPS)[number]> {
	return MIGRATION_STEPS.filter((step) => step.optIn === undefined || optIns[step.optIn]);
}

/**
 * The statements of a step's `sql`, split on `;` outside `'…'` literals and `$tag$…$tag$` bodies, so a `do $$ … $$` block stays
 * whole. Each is trimmed and empty ones are dropped. A non-transactional step is sent one statement at a time with this: a
 * multi-statement simple query runs as one implicit transaction, and `create index concurrently` refuses to run inside one.
 */
export function migrationStatements(sql: string): string[] {
	const statements: string[] = [];
	let current = "";
	for (const token of sql.match(/\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|[\s\S]/g) ?? []) {
		if (token === ";") {
			statements.push(current);
			current = "";
		} else current += token;
	}
	statements.push(current);
	return statements.map((statement) => statement.trim()).filter((statement) => statement.length > 0);
}
