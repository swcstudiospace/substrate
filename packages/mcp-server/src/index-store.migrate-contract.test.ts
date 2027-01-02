/**
 * The migration contract (phase 55): what every `MIGRATION_STEPS` entry, present and future, must satisfy so the index
 * schema can evolve by expand-then-contract without a surprise on a database that already holds data. Offline: no
 * database, no network.
 *
 *   (a) every statement is idempotent (`… if not exists` / `drop … if exists`),
 *   (b) no destructive statement (DROP TABLE, DROP COLUMN, RENAME, ALTER COLUMN … TYPE, TRUNCATE, DELETE FROM),
 *   (c) the text of an applied step never changes: its digest is pinned in `index-store.migrations.digests.json`,
 *   (d) every table a step creates is archived (`ARCHIVE_TABLES`) or allowlisted with a reason,
 *   (e) a step from `FIRST_REVERSIBLE_VERSION` on declares `down` and `phase`, and its `down` only undoes what its own
 *       `up` creates.
 *
 * The rules are `checkMigrationSteps` and `digestViolations`, pure functions fed below with the real steps and with
 * synthetic good and bad lists, so each rule is shown to fire. A rule is never weakened to let a step pass: an exception
 * goes in an allowlist with its reason, and `checkMigrationSteps` rejects an allowlist entry that has none.
 *
 * Versions being 1..N contiguous and names being unique is `index-store.migrate.test.ts`'s check; it is not repeated here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
	createdObjects,
	isAdditiveStatement,
	migrationDigests,
	normalizedStatements,
	stripSqlComments,
	stepDigest,
} from "../../../scripts/migration-digests.ts";
import { ARCHIVE_TABLES } from "./index-archive-spec.ts";
import { FIRST_REVERSIBLE_VERSION, MIGRATION_STEPS, type MigrationStep } from "./index-migrations.ts";

/** Reasons an exception to a rule is allowed, keyed by what the exception is for. Every value must be a non-empty sentence. */
export interface ContractAllowlists {
	/** Version -> why a non-idempotent statement is acceptable in that step. */
	idempotence: Readonly<Record<number, string>>;
	/** Version -> why a destructive statement is acceptable in that step. */
	destructive: Readonly<Record<number, string>>;
	/** Table name -> why it is not in `ARCHIVE_TABLES`. */
	tables: Readonly<Record<string, string>>;
	/**
	 * Version -> why the step may replace a check constraint. In a listed step, a one-statement swap of a named constraint
	 * is accepted as idempotent, and `down` may swap back a constraint the `up` swaps.
	 */
	checkSwaps?: Readonly<Record<number, string>>;
}

/**
 * The exceptions for the real steps.
 *
 * - `idempotence`: steps 48 and 72 (see `REAL_ALLOWLISTS.idempotence`). Every other step's statements are `create … if not exists` or `add column if not exists`.
 * - `destructive`: step 73 (see `REAL_ALLOWLISTS.destructive`), the ADR 0031 contract step that drops step 52's F6/F7
 *   tables behind an emptiness guard. The other destructive statement in the migrator, `drop index if exists
 *   memory_reviews_hash_idx`, lives in `IndexStore.migrate()` itself and is deliberately not a ledgered step.
 * - `tables`: `schema_migrations` is the ledger `migrate()` creates for itself (it is not a step, listed so a step that
 *   ever creates it is not flagged), `skills_registry` (step 17) is not in the index archive's closed table list
 *   (`index-archive-spec.ts`); archiving it is a separate change, and `planning_steering_audit` (step 33) is an opt-in,
 *   append-only audit table that is likewise not in that closed list. `worktrees` (step 36) is the worktree registry, which each
 *   host's next report rebuilds, so an archive of it would only restore stale paths.
 */
export const REAL_ALLOWLISTS: ContractAllowlists = {
	idempotence: {
		48: "a non-transactional step whose do block only checks memory_forgotten_at_idx and raises when it is INVALID; the classifier does not read do blocks, and the build is create … if not exists, so a re-run is safe",
		73: "the do block only checks that causal_recall_items and retrieval_evals are empty (or absent) and raises otherwise; the classifier does not read do blocks, and the drops are drop table if exists, so a re-run is safe",
	},
	destructive: {
		73: "FR-06 / ADR 0031 retires step 52's F6 causal_recall_items and F7 retrieval_evals: a contract step whose up drops both (zero writers, zero readers, zero rows at the 2026-12-27 census) behind a do block that refuses the drop if either holds a row, and whose down recreates them exactly as step 52 defined them, so the drop is reversible and loses no data",
	},
	checkSwaps: {
		72: "widens step 63's trigger_kind check to a superset: every stored row and every write of an older release still satisfies it",
		78: "widens step 33's reason check to allow 'withdrawn': every stored row and every write of an older release still satisfies it; down narrows it not valid, so a rollback keeps the rows already written",
	},
	tables: {
		schema_migrations: "the migration ledger that IndexStore.migrate() creates itself; it is not archive data",
		recall_issued: "step 67 holds the recall ids the fan-out answered, to the writer each was answered to; the feedback write checks it. A recall is re-issued by the next query, not restored from an archive, and adding a table changes the schema hash every earlier archive was verified against",
		recall_feedback: "step 67 holds the readers' utility verdicts on recall items (SUBSTRATE_RECALL_FEEDBACK, off by default): advisory input to the source bandit, stored once per (recall_id, item_key). A lost row only costs learning it collects again, and adding a table changes the schema hash every earlier archive was verified against",
		recall_bandit_snapshot: "step 68 is the durable copy of the recall source bandit's counts; the live counts are in Dragonfly and the next outcomes rebuild any lost arm. It stays outside the archive's closed table list, since adding a table changes the schema hash every earlier archive was verified against",
		recall_decay_state: "step 69 is the utility-driven recall decay's per-kind aggregate (SUBSTRATE_RECALL_DECAY, off by default), rewritten from recall_feedback joined to memory_entries. It is derived state: the next refresh rebuilds any lost row, so it stays outside the archive's closed table list, since adding a table changes the schema hash every earlier archive was verified against",
		skills_registry: "step 17 predates the archive's closed table list and is not part of it; archiving it is a separate change",
		planning_steering_audit: "step 33 is an opt-in (steering-audit), append-only steering audit table; it is not part of the archive's closed table list and archiving it is a separate change",
		worktrees: "step 36 is the worktree registry, rebuilt by the next report from each host; archiving stale paths would only restore them, and the closed table list stays as it is",
		planning_page_hashes: "step 39 holds the planning refresh's page hashes, rebuilt by the next planning scan (a missing row only re-ingests that page); it is not part of the archive's closed table list and archiving it is a separate change",
		steering_sessions: "step 37 is a historical opt-in (steering-sessions) restart-cache table whose runtime consumers were removed; its immutable migration and rows remain for compatibility, never grant authority, and remain outside the archive's closed table list",
		corpus_retrievals: "step 38 is the retrieval telemetry, written only under SUBSTRATE_DOCS_TELEMETRY: a bounded, redacted log that the retention sweep ages out; it is not part of the archive's closed table list, and adding it would change the schema hash that every earlier archive was verified against",
		corpus_feedback: "step 38 holds the readers' verdicts on corpus documents; it is not part of the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against) and a lost verdict only costs the re-rank some evidence it collects again",
		live_session_bindings: "step 42 is durable security authority, including permanent terminal non-reuse records, not reconstructible cache; the legacy logical archive has a closed compatibility hash and excludes it, so complete PostgreSQL-native backup including tombstones is required (this exclusion provides no backup coverage)",
		cross_repo_operations: "step 43 is the cross-repository operation log (phase 74): one row per operation key, rebuilt by re-running the operation with its key, not restored from an archive; it is not part of the archive's closed table list and archiving it is a separate change",
		cross_repo_steps: "step 43 holds the per-repository steps of a cross-repository operation, written before each git effect; it is not part of the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against) and an operation is re-run, not restored",
		planning_steering_movements: "step 45 holds the committed session-state result of each steering acknowledgement, written once after the session port answers; it is an opt-in (steering-audit) append-only table outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against), and a lost row only drops a restart hint, which fails safe",
		graph_history: "step 50 is the append-only per-graph history log (F1); its rows are event order, replayed from the graph tables, and a lost row only costs history order, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		rollup_freshness: "step 51 is the hourly rollup freshness row (F2), recomputed by the refresh job; it is a derived count, not archive data, and stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		telemetry_buckets: "step 51 is the downsampled telemetry bucket (F3), recomputed from the ledger; it is a derived aggregate, not archive data, and stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		ledger_forecast_snapshots: "step 51 is an advisory burn-rate forecast snapshot (F4), recomputed on demand and never gating admission; it is not archive data",
		ordered_event_log: "step 52 is the ordered event hint log (F5); the ledger is the source of truth, so a lost hint only costs wake-up latency, and it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		causal_recall_items: "step 52 holds causal recall items (F6), each carrying its source and chain link; it is an operational log rebuilt by re-running recall, not archive data. Step 73 retires it (ADR 0031); the entry stays because step 52's immutable up and step 73's down still create it",
		retrieval_evals: "step 52 holds retrieval evaluation rows (F7), recomputed by the eval harness; it is an operational log, not archive data. Step 73 retires it (ADR 0031); the entry stays because step 52's immutable up and step 73's down still create it",
		contract_versions: "step 54 is the Loop Contract registry's version ledger (FSM Program SB-1, SPE-45202); versions are re-registered by the programs that own them (the seed is code) and every registration is mirrored as a note event in the ledger, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		contract_table_pins: "step 55 holds the per-project FSM table pins of the Loop Contract registry (SB-1); a pin is digest-verified against the artefact in the owning project's code and re-registered by re-running its registration, not restored from an archive, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		contract_guards: "step 56 holds the Loop Contract's shared guard catalogue (SB-1); the specs are declared in code (loop-guard-registry.ts) and re-put by the seed, so the table is a registry copy, not archive data, and stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		contract_mappings: "step 57 holds the Loop Contract's state mappings between project dialects (SB-1); mappings are declared by the projects' programs and re-registered under the contract major that owns them, not restored from an archive, so the table stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		htil_questions: "step 58 is the HTIL bus queue (FSM Program SB-4, SPE-45222): live operator-queue state whose lifecycle is mirrored as loop.htil.* events in the ledger; the queue is rebuilt by projects re-asking, not restored from an archive, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		contract_corpora: "step 59 holds the Loop Contract registry's versioned conformance corpora (FSM Program SB-3, SPE-45219); a corpus body is the publisher's artefact, digest-verified at registration and re-registered by the seed from the publisher's repo, and every registration is mirrored as a note event in the ledger, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		conformance_submissions: "step 60 holds conformance submissions (FSM Program SB-3, SPE-45219): FSM tables offered by the four projects, digest-verified at intake and re-submittable from the projects' own artefacts, so the table stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		conformance_verdicts: "step 60 holds conformance verdicts (FSM Program SB-3, SPE-45219): the hosted runner's evaluations, recomputed deterministically by re-running the corpus against a stored submission and mirrored as loop.conformance.* events in the ledger, so the table stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		train_closeouts: "step 61 holds the Stack Release Train's closeouts (FSM Program SB-6, SPE-45225): the four projects' milestone records in UT-8's declared format, digest-verified at intake (the closeout hash recomputes from the record) and re-fileable from the projects' own closeout artefacts, so the table stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		train_runs: "step 62 holds the Stack Release Train's runs (FSM Program SB-6, SPE-45225): deterministic constructions over stored closeouts plus a named hourly root — a run is recomputed from its leaves by the train construction and mirrored as a loop.train.run note event in the ledger, so the table stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		actions_work_orders: "step 63 is the Muse Code Actions work-order queue (programme design §7): live Session Lane queue state whose lifecycle is mirrored as actions.work_order.* events in the ledger; the queue is rebuilt by emitters re-opening orders, not restored from an archive, so it stays outside the archive's closed table list (adding a table changes the schema hash every earlier archive was verified against)",
		fabric_outbox: "step 65 is the transactional outbox (Phase 112 MF2): a row is enqueued in the same transaction as its writer's change and drained to NATS; unpublished rows exist nowhere else, so a restore needs the database's native backup, not the logical archive; adding it to the closed table list would change the schema hash every earlier archive was verified against",
		fabric_consumed: "step 65 is the idempotent consumer's dedupe ledger (Phase 112 MF3): one row per (consumer, dedupe key) so a redelivered message runs its handler once; losing it after a restore could run a handler twice, so it needs the database's native backup, not the logical archive; adding it to the closed table list would change the schema hash every earlier archive was verified against",
		fabric_dlq: "step 65 is the consumer dead-letter queue (Phase 112 MF3): one row per message that failed after its bounded retries, for operator inspection and replay; it is an operational queue, not archive data, and adding it to the closed table list would change the schema hash every earlier archive was verified against",
		memory_receipts: "step 66 is the MF21 memory receipt table (opt-in memory-receipts, SUBSTRATE_MEMORY_RECEIPTS): one row per accepted memory write, checked by the verifier against the chain and the anchors; it is a plain index table written only while the flag is on, and adding it to the closed archive list would change the schema hash every earlier archive was verified against",
		doc_index_documents: "step 70 is an opt-in (doc-index) document index (ADR 0029): every row is derived from the repositories' own files and rebuilt by re-ingest, so it is not archive data, and adding a table changes the schema hash every earlier archive was verified against",
		doc_index_chunks: "step 70 holds the document index's chunks and embeddings (opt-in doc-index), rebuilt with their documents by re-ingest; it stays outside the archive's closed table list for the same reason as doc_index_documents",
		tool_call_receipts: "step 74 is an opt-in (tool-receipts) table of tool-call receipts, each derived from a ledgered and anchored tool.call event, so it is not archive data, and adding a table changes the schema hash every earlier archive was verified against",
		dataplane_records: "step 75 is an opt-in (dataplane) table of data plane feature records; it is not part of the archive's closed table list, and adding a table changes the schema hash every earlier archive was verified against",
		dataplane_transitions: "step 75 is the opt-in (dataplane) append-only history of those records, one row per move; it stays outside the archive's closed table list for the same reason as dataplane_records",
		swarm_task_transitions: "step 77 is the opt-in (dataplane) export of each host's task transition history (CF-SWARM-03), whose source rows stay in the hosts' own task stores; it stays outside the archive's closed table list, and adding a table changes the schema hash every earlier archive was verified against",
		corpus_seen_versions: "step 79 is the opt-in (dataplane) history of replaced corpus document hashes (CF-CORPUS-13), rebuilt by later ingests; it stays outside the archive's closed table list for the same reason as dataplane_records",
		recall_probe_sentinels: "step 80 is the opt-in (dataplane) table of short-lived write and read probe sentinels (CF-RECALL-09), deleted by the probe that wrote them; there is nothing to archive",
		worktree_sessions: "step 81 is the opt-in (dataplane) per-session view of the worktree registry (CF-SESSIONS-05), rebuilt by the next report from each host like worktrees",
		live_facts: "step 82 is the opt-in (dataplane) durable copy of SpacetimeDB live-state facts (CDP-163-03), a derived export the module keeps and can replay; it stays outside the archive's closed table list for the same reason as dataplane_records",
		dataplane_sweep_cursors: "step 83 is the opt-in (dataplane) table of bounded sweep rotation cursors, derived state rebuilt by later sweeps; it stays outside the archive's closed table list because adding a table changes the schema hash every earlier archive was verified against",
	},
};

/** What `ARCHIVE_TABLES` holds, by name. */
const ARCHIVE_TABLE_NAMES: readonly string[] = ARCHIVE_TABLES.map((spec) => spec.name);

const DESTRUCTIVE: ReadonlyArray<{ label: string; pattern: RegExp }> = [
	{ label: "DROP TABLE", pattern: /\bdrop table\b/ },
	{ label: "DROP COLUMN", pattern: /\bdrop column\b/ },
	{ label: "RENAME", pattern: /\brename\b/ },
	{ label: "ALTER COLUMN TYPE", pattern: /\balter column [\w.]+ (?:set data )?type\b/ },
	{ label: "TRUNCATE", pattern: /\btruncate\b/ },
	{ label: "DELETE FROM", pattern: /\bdelete from\b/ },
];

const IDEMPOTENT_OTHER =
	/^(?:create (?:extension|schema|sequence) if not exists [\w.]+|drop (?:table|index|view|sequence) if exists [\w.]+|alter table [\w.]+ drop column if exists [\w.]+)$/;

/** `alter table T drop constraint if exists C, add constraint C check (…) [not valid]`: atomic, and running it twice leaves the same schema. */
const CHECK_SWAP = /^alter table ([\w.]+) drop constraint if exists (\w+), add constraint \2 check \(.*\)(?: not valid)?$/;

/** `table.constraint` for a check swap, else undefined. */
function swappedCheck(statement: string): string | undefined {
	const swap = CHECK_SWAP.exec(statement);
	return swap ? `${swap[1]}.${swap[2]}` : undefined;
}

const DROP_TABLE = /^drop table if exists ([\w.]+)$/;
const DROP_INDEX = /^drop index if exists ([\w.]+)$/;
const DROP_COLUMN = /^alter table ([\w.]+) drop column if exists ([\w.]+)$/;

function snippet(statement: string): string {
	return statement.length > 80 ? `${statement.slice(0, 80)}…` : statement;
}

/** `create … if not exists`, `add column if not exists`, or `drop … if exists`: running it twice leaves the schema as running it once. */
function isIdempotentStatement(statement: string): boolean {
	return isAdditiveStatement(statement) || IDEMPOTENT_OTHER.test(statement);
}

/**
 * Every rule violation in `steps`, each one line `step <n> (<name>): <what>`, in step order then rule order (a, b, d, e).
 * Pure: it reads nothing but its arguments, and the empty list means the steps satisfy the contract.
 */
export function checkMigrationSteps(
	steps: ReadonlyArray<MigrationStep>,
	allow: ContractAllowlists = REAL_ALLOWLISTS,
	archiveTables: readonly string[] = ARCHIVE_TABLE_NAMES,
): string[] {
	const violations: string[] = [];
	for (const [kind, entries] of Object.entries(allow) as Array<[string, Readonly<Record<string, string>>]>) {
		for (const [key, reason] of Object.entries(entries)) {
			if (reason.trim().length === 0) violations.push(`allowlist entry ${kind} ${key} has no reason`);
		}
	}
	for (const step of steps) {
		const at = `step ${step.version} (${step.name})`;
		const upStatements = normalizedStatements(step.sql);
		if (upStatements.length === 0) violations.push(`${at}: has no statements`);

		const swapsAllowed = allow.checkSwaps?.[step.version] !== undefined;
		const swapped = swapsAllowed ? upStatements.map(swappedCheck).filter((name) => name !== undefined) : [];

		// (a) idempotence
		if (allow.idempotence[step.version] === undefined) {
			for (const statement of upStatements) {
				if (!isIdempotentStatement(statement) && !(swapsAllowed && swappedCheck(statement) !== undefined)) violations.push(`${at}: statement is not idempotent: ${snippet(statement)}`);
			}
		}

		// (b) destructive statements
		if (allow.destructive[step.version] === undefined) {
			for (const { label, pattern } of DESTRUCTIVE) {
				if (upStatements.some((statement) => pattern.test(statement))) violations.push(`${at}: destructive ${label} is not allowlisted`);
			}
		}

		// (d) every created table is archived or allowlisted
		const created = { tables: [] as string[], indexes: [] as string[], columns: [] as string[] };
		for (const statement of upStatements) {
			const objects = createdObjects(statement);
			created.tables.push(...objects.tables);
			created.indexes.push(...objects.indexes);
			created.columns.push(...objects.columns);
		}
		for (const table of created.tables) {
			if (!archiveTables.includes(table) && allow.tables[table] === undefined) {
				violations.push(`${at}: creates table ${table}, which is neither in ARCHIVE_TABLES nor allowlisted`);
			}
		}

		// (e) reversible-step convention
		const reversible = step.version >= FIRST_REVERSIBLE_VERSION;
		if (reversible && step.down === undefined) violations.push(`${at}: version ${step.version} is at or above ${FIRST_REVERSIBLE_VERSION}, so it must declare down`);
		if (reversible && step.phase === undefined) violations.push(`${at}: version ${step.version} is at or above ${FIRST_REVERSIBLE_VERSION}, so it must declare phase`);
		if (step.phase !== undefined && step.phase !== "expand" && step.phase !== "contract") {
			violations.push(`${at}: phase must be "expand" or "contract", got ${JSON.stringify(step.phase)}`);
		}
		if (step.down !== undefined) {
			const downStatements = normalizedStatements(step.down);
			if (downStatements.length === 0) violations.push(`${at}: down has no statements`);
			for (const statement of downStatements) {
				if (step.phase === "contract") {
					// A contract step removes something its `up` drops, so its down can only put it back.
					if (!isAdditiveStatement(statement)) violations.push(`${at}: a contract step's down must only restore (create … if not exists): ${snippet(statement)}`);
					continue;
				}
				const swap = swappedCheck(statement);
				if (swap !== undefined && swapped.includes(swap)) continue;
				const table = DROP_TABLE.exec(statement);
				const index = DROP_INDEX.exec(statement);
				const column = DROP_COLUMN.exec(statement);
				if (table) {
					if (!created.tables.includes(table[1] ?? "")) violations.push(`${at}: down drops ${table[1]}, which this step's up does not create`);
				} else if (index) {
					if (!created.indexes.includes(index[1] ?? "")) violations.push(`${at}: down drops ${index[1]}, which this step's up does not create`);
				} else if (column) {
					const name = `${column[1]}.${column[2]}`;
					if (!created.columns.includes(name)) violations.push(`${at}: down drops ${name}, which this step's up does not create`);
				} else {
					violations.push(`${at}: down is not a drop of an object this step creates: ${snippet(statement)}`);
				}
			}
		}
	}
	return violations;
}

/**
 * Where `steps` and the committed `fixture` of digests disagree. A step with no digest is reported like an edited one: a
 * new step lands together with the regenerated fixture (`bun scripts/migration-digests.ts`), so an empty or stale fixture
 * fails here. A digest for a step that no longer exists is reported too, since removing an applied step is also an edit.
 */
export function digestViolations(steps: ReadonlyArray<Pick<MigrationStep, "version" | "sql">>, fixture: Readonly<Record<string, string>>): string[] {
	const violations: string[] = [];
	for (const step of steps) {
		if (fixture[String(step.version)] !== stepDigest(step)) violations.push(`an applied migration is immutable: add a new step instead of editing step ${step.version}`);
	}
	const versions = new Set(steps.map((step) => String(step.version)));
	for (const key of Object.keys(fixture)) {
		if (!versions.has(key)) violations.push(`the digest fixture lists step ${key}, which is not in MIGRATION_STEPS: an applied migration is immutable`);
	}
	return violations;
}

/** The committed fixture, parsed and shape-checked: an object of version -> 64 hex characters. */
function loadFixture(): Record<string, string> {
	const parsed: unknown = JSON.parse(readFileSync(join(import.meta.dir, "index-store.migrations.digests.json"), "utf8"));
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("index-store.migrations.digests.json must be a JSON object");
	const fixture: Record<string, string> = {};
	for (const [key, value] of Object.entries(parsed)) {
		if (!/^\d+$/.test(key) || typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
			throw new Error(`index-store.migrations.digests.json: step ${key} must map to a lowercase sha256 hex string`);
		}
		fixture[key] = value;
	}
	return fixture;
}

function step(version: number, sql: string, extra: Partial<MigrationStep> = {}): MigrationStep {
	return { version, name: `s${version}`, sql, ...extra };
}

/** Allowlists for the synthetic lists: the given tables are exempt from the archive rule, nothing else is. */
function allowTables(...tables: string[]): ContractAllowlists {
	return { idempotence: {}, destructive: {}, tables: Object.fromEntries(tables.map((table) => [table, "synthetic test table"])) };
}

describe("the real MIGRATION_STEPS satisfy the contract", () => {
	test("idempotent, non-destructive, archived tables, and the reversible convention", () => {
		expect(checkMigrationSteps(MIGRATION_STEPS).join("\n")).toBe("");
	});

	test("every real step at or above the first reversible version (33, 34) declares down and phase, and the convention is also enforced through the synthetic lists below", () => {
		expect(FIRST_REVERSIBLE_VERSION).toBe(33);
		expect(MIGRATION_STEPS.filter((candidate) => candidate.version >= FIRST_REVERSIBLE_VERSION).every((candidate) => candidate.down !== undefined && candidate.phase !== undefined)).toBe(true);
	});

	test("step 40 (worktree changed files) adds columns only, and its down drops exactly the columns its up adds, with no table allowlist entry", () => {
		const step40 = MIGRATION_STEPS.filter((candidate) => candidate.version === 40);
		expect(step40.map((candidate) => candidate.name)).toEqual(["worktrees_changed_files"]);
		expect(checkMigrationSteps(step40)).toEqual([]);
		expect(step40[0]?.down).toContain("drop column if exists changed_files");
		expect(step40[0]?.down).toContain("drop column if exists files_truncated");
	});

	test("step 41 (worktree repo lookup) creates only the lower(repo) index, and its down drops that index", () => {
		const step41 = MIGRATION_STEPS.filter((candidate) => candidate.version === 41);
		expect(step41.map((candidate) => candidate.name)).toEqual(["worktrees_repo_lower_seen_idx"]);
		expect(checkMigrationSteps(step41)).toEqual([]);
		expect(step41[0]?.sql).toContain("create index if not exists worktrees_repo_lower_seen_idx on worktrees (lower(repo), last_seen_at desc)");
		expect(step41[0]?.down).toBe("drop index if exists worktrees_repo_lower_seen_idx");
		expect(step41[0]?.sql).not.toContain("add column");
	});

	test("step 48 (forgotten-at index, concurrent) is non-transactional and expand; its up drops nothing and refuses an INVALID index, and its down drops the index it creates", () => {
		const step48 = MIGRATION_STEPS.filter((candidate) => candidate.version === 48);
		expect(step48.map((candidate) => candidate.name)).toEqual(["memory_entries_forgotten_at_index_concurrent"]);
		expect(normalizedStatements(step48[0]?.sql ?? "").filter((statement) => statement.startsWith("drop "))).toEqual([]);
		expect(step48[0]?.sql).toContain("raise exception 'memory_forgotten_at_idx is INVALID");
		expect(step48[0]?.transactional).toBe(false);
		expect(step48[0]?.phase).toBe("expand");
		expect(step48[0]?.down).toBe("drop index if exists memory_forgotten_at_idx");
		expect(step48[0]?.sql).toContain("create index concurrently if not exists memory_forgotten_at_idx on memory_entries (forgotten_at) where forgotten_at is not null");
		expect(checkMigrationSteps(step48)).toEqual([]);
	});

	test("step 73 (retire F6/F7) refuses to drop a table that holds rows, drops both tables, and its down restores exactly step 52's DDL for them, so a rollback rebuilds the schema the archive hash was verified against", () => {
		// Raw statements, whitespace collapsed: normalizedStatements blanks literals, which would hide a drifted check list.
		const raw = (sql: string) => sql.split(";").map((statement) => statement.trim().replace(/\s+/g, " ")).filter((statement) => statement !== "");
		const step52 = MIGRATION_STEPS.find((candidate) => candidate.version === 52);
		const step73 = MIGRATION_STEPS.find((candidate) => candidate.version === 73);
		expect(step73?.name).toBe("retire_f6_f7_tables");
		expect(step73?.phase).toBe("contract");
		const up = normalizedStatements(step73?.sql ?? "");
		expect(up.findIndex((statement) => statement.startsWith("do $$"))).toBe(0);
		expect(up.slice(1)).toEqual(["drop table if exists causal_recall_items", "drop table if exists retrieval_evals"]);
		expect(step73?.sql).toContain("if exists (select 1 from causal_recall_items) then");
		expect(step73?.sql).toContain("if exists (select 1 from retrieval_evals) then");
		// The lock precedes each check and is held to commit, so no row can land between the check and the drop. That needs
		// the do block and the drops in one transaction: migrate() wraps only steps whose `transactional` is not false, and
		// index-store.migrate-harness.test.ts asserts migrate() sends step 73 as one unit inside one BEGIN..COMMIT.
		expect(step73?.transactional).toBeUndefined();
		expect(step73?.sql).toMatch(/lock table causal_recall_items in access exclusive mode;\s*if exists \(select 1 from causal_recall_items\) then/);
		expect(step73?.sql).toMatch(/lock table retrieval_evals in access exclusive mode;\s*if exists \(select 1 from retrieval_evals\) then/);
		expect(raw(step73?.down ?? "")).toEqual(raw(step52?.sql ?? "").filter((statement) => /\b(?:causal_recall_items|retrieval_evals)\b/.test(statement)));
	});

	test("the applied text of every step matches the committed digest fixture", () => {
		expect(digestViolations(MIGRATION_STEPS, loadFixture()).join("\n")).toBe("");
	});

	test("scripts/migration-digests.ts prints exactly the in-process digests, deterministically", () => {
		const script = join(import.meta.dir, "../../../scripts/migration-digests.ts");
		const first = Bun.spawnSync([process.execPath, script]);
		const second = Bun.spawnSync([process.execPath, script]);
		expect(first.exitCode).toBe(0);
		expect(first.stdout.toString()).toBe(second.stdout.toString());
		expect(JSON.parse(first.stdout.toString())).toEqual(migrationDigests(MIGRATION_STEPS));
	});
});

describe("digest rule", () => {
	const steps = [step(1, "create table if not exists a (id int)"), step(2, "create index if not exists a_idx on a (id)")];
	const fixture = migrationDigests(steps);

	test("a digest is sha256 of the statements joined by one newline, whitespace around a statement ignored", () => {
		expect(stepDigest(step(1, "  create table if not exists a (id int);  create index if not exists a_idx on a (id) ;"))).toBe(
			new Bun.CryptoHasher("sha256").update("create table if not exists a (id int)\ncreate index if not exists a_idx on a (id)").digest("hex"),
		);
	});

	test("matching fixture: no violation", () => {
		expect(digestViolations(steps, fixture)).toEqual([]);
	});

	test("an empty fixture fails for every step with the immutable-migration message", () => {
		expect(digestViolations(steps, {})).toEqual([
			"an applied migration is immutable: add a new step instead of editing step 1",
			"an applied migration is immutable: add a new step instead of editing step 2",
		]);
	});

	test("a fixture that lacks one version fails for that version only", () => {
		const { "2": _dropped, ...partial } = fixture;
		expect(digestViolations(steps, partial)).toEqual(["an applied migration is immutable: add a new step instead of editing step 2"]);
	});

	test("an edited applied step fails", () => {
		const edited = [step(1, "create table if not exists a (id bigint)"), steps[1] as MigrationStep];
		expect(digestViolations(edited, fixture)).toEqual(["an applied migration is immutable: add a new step instead of editing step 1"]);
	});

	test("a removed step still has a digest in the fixture and fails", () => {
		expect(digestViolations([steps[0] as MigrationStep], fixture)).toEqual([
			"the digest fixture lists step 2, which is not in MIGRATION_STEPS: an applied migration is immutable",
		]);
	});
});

describe("rule (a): idempotence", () => {
	test("the idempotent forms pass", () => {
		const good = [
			step(1, "create table if not exists a (id int)"),
			step(2, "create unique index if not exists a_idx on a (id)"),
			step(3, "alter table a add column if not exists b int not null default 0, add column if not exists c text"),
		];
		expect(checkMigrationSteps(good, allowTables("a"))).toEqual([]);
	});

	test("create index concurrently if not exists is idempotent; without if not exists it is reported", () => {
		expect(checkMigrationSteps([step(1, "create index concurrently if not exists a_idx on a (id)")], allowTables("a"))).toEqual([]);
		expect(checkMigrationSteps([step(1, "create index concurrently a_idx on a (id)")], allowTables("a"))).toEqual([
			"step 1 (s1): statement is not idempotent: create index concurrently a_idx on a (id)",
		]);
	});

	test("create table without if not exists is reported with its text", () => {
		expect(checkMigrationSteps([step(1, "create table a (id int)")], allowTables("a"))).toEqual(["step 1 (s1): statement is not idempotent: create table a (id int)"]);
	});

	test("add column without if not exists, and a NOT NULL column without a default, are reported", () => {
		expect(checkMigrationSteps([step(1, "alter table a add column b int")], allowTables("a"))).toEqual(["step 1 (s1): statement is not idempotent: alter table a add column b int"]);
		expect(checkMigrationSteps([step(2, "alter table a add column if not exists b int not null")], allowTables("a"))).toEqual([
			"step 2 (s2): statement is not idempotent: alter table a add column if not exists b int not null",
		]);
	});

	test("a comment's words do not count, a second non-idempotent statement does", () => {
		const sql = "-- create table a (id int);\ncreate table if not exists a (id int);\ncreate index a_idx on a (id)";
		expect(checkMigrationSteps([step(1, sql)], allowTables("a"))).toEqual(["step 1 (s1): statement is not idempotent: create index a_idx on a (id)"]);
	});

	test("an allowlisted version is exempt from this rule only", () => {
		const allow: ContractAllowlists = { idempotence: { 1: "one-off, reviewed" }, destructive: {}, tables: { a: "synthetic" } };
		expect(checkMigrationSteps([step(1, "create table a (id int)")], allow)).toEqual([]);
	});

	test("a check swap is idempotent only in a listed step, and its down may swap back only that constraint", () => {
		const swap = "alter table a drop constraint if exists c, add constraint c check (k in (1, 2))";
		const listed: ContractAllowlists = { ...allowTables("a"), checkSwaps: { 40: "widens a check" } };
		const widen = step(40, swap, { phase: "expand", down: "alter table a drop constraint if exists c, add constraint c check (k in (1))" });
		expect(checkMigrationSteps([widen], listed)).toEqual([]);
		expect(checkMigrationSteps([widen], allowTables("a"))).not.toEqual([]);

		const otherDown = step(40, swap, { phase: "expand", down: "alter table a drop constraint if exists d, add constraint d check (k > 0)" });
		expect(checkMigrationSteps([otherDown], listed)).toEqual([expect.stringContaining("down is not a drop of an object this step creates")]);

		// Dropping one constraint and adding another is not a swap.
		const crossed = step(1, "alter table a drop constraint if exists c, add constraint d check (k > 0)");
		expect(checkMigrationSteps([crossed], { ...allowTables("a"), checkSwaps: { 1: "not a swap" } })).toEqual([expect.stringContaining("statement is not idempotent")]);
	});

	test("an allowlist entry without a reason is itself a violation", () => {
		const allow: ContractAllowlists = { idempotence: { 1: "  " }, destructive: {}, tables: {} };
		expect(checkMigrationSteps([], allow)).toEqual(["allowlist entry idempotence 1 has no reason"]);
	});
});

describe("rule (b): no destructive statement", () => {
	const cases: Array<[string, string, string[]]> = [
		["DROP TABLE", "drop table if exists a", ["step 1 (s1): destructive DROP TABLE is not allowlisted"]],
		["DROP COLUMN", "alter table a drop column if exists b", ["step 1 (s1): destructive DROP COLUMN is not allowlisted"]],
		["RENAME", "alter table a rename to b", ["step 1 (s1): statement is not idempotent: alter table a rename to b", "step 1 (s1): destructive RENAME is not allowlisted"]],
		[
			"ALTER COLUMN TYPE",
			"alter table a alter column b type text",
			["step 1 (s1): statement is not idempotent: alter table a alter column b type text", "step 1 (s1): destructive ALTER COLUMN TYPE is not allowlisted"],
		],
		["TRUNCATE", "truncate a", ["step 1 (s1): statement is not idempotent: truncate a", "step 1 (s1): destructive TRUNCATE is not allowlisted"]],
		["DELETE FROM", "delete from a", ["step 1 (s1): statement is not idempotent: delete from a", "step 1 (s1): destructive DELETE FROM is not allowlisted"]],
	];
	for (const [label, sql, expected] of cases) {
		test(`${label} is reported`, () => {
			expect(checkMigrationSteps([step(1, sql)], allowTables("a"))).toEqual(expected);
		});
	}

	test("a foreign key's ON DELETE CASCADE is not a DELETE FROM", () => {
		expect(checkMigrationSteps([step(1, "create table if not exists b (a_id int references a(id) on delete cascade)")], allowTables("b"))).toEqual([]);
	});

	test("an allowlisted version is exempt from this rule only", () => {
		const allow: ContractAllowlists = { idempotence: {}, destructive: { 1: "contract step reviewed in phase 99" }, tables: {} };
		expect(checkMigrationSteps([step(1, "drop table if exists a")], allow)).toEqual([]);
	});
});

describe("stripSqlComments is quote-aware", () => {
	test("comments are replaced by a space", () => {
		expect(stripSqlComments("a -- c\nb /* d */ e")).toBe("a  \nb   e");
	});

	test("a marker inside a single-quoted string is text", () => {
		expect(stripSqlComments("default '--' x")).toBe("default '--' x");
		expect(stripSqlComments("default '/* y */' x")).toBe("default '/* y */' x");
	});

	test("a doubled quote does not end the string", () => {
		expect(stripSqlComments("'it''s -- here' -- gone")).toBe("'it''s -- here'  ");
	});

	test("a backslash escapes only in an E string", () => {
		expect(stripSqlComments("E'a\\'--b' -- gone")).toBe("E'a\\'--b'  ");
		expect(stripSqlComments("'a\\' -- gone")).toBe("'a\\'  ");
	});

	test("a marker inside a double-quoted identifier is text", () => {
		expect(stripSqlComments('select "a--b", "c/*d" -- gone')).toBe('select "a--b", "c/*d"  ');
	});

	test("a marker inside a dollar-quoted body is text, for $$ and $tag$", () => {
		expect(stripSqlComments("do $$ -- keep\n$$ -- gone")).toBe("do $$ -- keep\n$$  ");
		expect(stripSqlComments("do $fn$ /* keep */ $$ $fn$ /* gone */")).toBe("do $fn$ /* keep */ $$ $fn$  ");
	});

	test("a positional parameter is not a dollar quote", () => {
		expect(stripSqlComments("select $1 -- gone\n, 'x'")).toBe("select $1  \n, 'x'");
	});

	test("a quote inside a comment opens no string", () => {
		expect(stripSqlComments("-- don't\nselect 1 /* it's */ ; select 2")).toBe(" \nselect 1   ; select 2");
	});

	test("an unterminated string or block comment is kept to the end", () => {
		expect(stripSqlComments("select 'a -- b")).toBe("select 'a -- b");
		expect(stripSqlComments("select 1 /* open ; delete from a")).toBe("select 1 /* open ; delete from a");
	});

	test("a quoted '--' no longer hides a following destructive statement (the real-world bypass)", () => {
		const sql = "alter table graph_index add column if not exists label text default '--'; delete from memory_entries";
		expect(normalizedStatements(sql)).toEqual([
			"alter table graph_index add column if not exists label text default ' '",
			"delete from memory_entries",
		]);
		const problems = checkMigrationSteps([step(1, sql)], allowTables("graph_index"));
		expect(problems).toContain("step 1 (s1): destructive DELETE FROM is not allowlisted");
	});

	test("a ';' inside a string default is not a statement boundary, and the statement stays additive", () => {
		const sql = "alter table graph_index add column if not exists label text default '--; pending'";
		expect(normalizedStatements(sql)).toEqual(["alter table graph_index add column if not exists label text default ' '"]);
		expect(checkMigrationSteps([step(1, sql)], allowTables("graph_index"))).toEqual([]);
	});

	test("a destructive word inside a string default is not a destructive statement", () => {
		const sql = "alter table graph_index add column if not exists label text default '-- rename', add column if not exists note text default 'drop table x; truncate y; delete from z'";
		expect(normalizedStatements(sql)).toHaveLength(1);
		expect(checkMigrationSteps([step(1, sql)], allowTables("graph_index"))).toEqual([]);
	});

	test("a ';' inside a dollar-quoted body does not split, and the body is still checked as code", () => {
		const sql = "do $$ begin delete from a; raise notice 'x'; end $$";
		expect(normalizedStatements(sql)).toEqual(["do $$ begin delete from a; raise notice 'x'; end $$"]);
		expect(checkMigrationSteps([step(1, sql)], allowTables("a"))).toContain("step 1 (s1): destructive DELETE FROM is not allowlisted");
	});

	test("a doubled quote and an E-string escape stay inside the literal when splitting", () => {
		expect(normalizedStatements("select 'it''s; fine'; select 2")).toEqual(["select ' '", "select 2"]);
		expect(normalizedStatements("select E'a\\';b'; select 2")).toEqual(["select e' '", "select 2"]);
	});

	test("an unterminated string is not masked, so the analysis sees the rest", () => {
		expect(normalizedStatements("select 'a; delete from t")).toEqual(["select 'a", "delete from t"]);
	});

	test("the digest still splits on every ';' and is unaffected by the analysis reader", () => {
		expect(stepDigest(step(1, "select '--; pending'"))).toBe(new Bun.CryptoHasher("sha256").update("select '--\npending'").digest("hex"));
	});
});

describe("rule (d): created tables are archived or allowlisted", () => {
	test("an unarchived, unlisted table is reported", () => {
		expect(checkMigrationSteps([step(1, "create table if not exists rogue (id int)")])).toEqual([
			"step 1 (s1): creates table rogue, which is neither in ARCHIVE_TABLES nor allowlisted",
		]);
	});

	test("an ARCHIVE_TABLES table and an allowlisted table pass", () => {
		expect(checkMigrationSteps([step(1, "create table if not exists graph_index (id int)"), step(2, "create table if not exists skills_registry (id int)")])).toEqual([]);
	});

	test("the real allowlist names no table that the archive already covers", () => {
		for (const table of Object.keys(REAL_ALLOWLISTS.tables)) expect(ARCHIVE_TABLE_NAMES).not.toContain(table);
	});
});

describe("rule (e): the reversible-step convention", () => {
	const good = step(33, "create table if not exists t (id int); create index if not exists t_idx on t (id); alter table graph_index add column if not exists x int", {
		phase: "expand",
		down: "alter table graph_index drop column if exists x; drop index if exists t_idx; drop table if exists t",
	});

	test("a step at the first reversible version with both fields and a matching down passes", () => {
		expect(checkMigrationSteps([good], allowTables("t"))).toEqual([]);
	});

	test("a step below the first reversible version needs neither field", () => {
		expect(checkMigrationSteps([step(32, "create index if not exists i on graph_index (repo)")])).toEqual([]);
	});

	test("a step at the first reversible version without down and phase is reported for both", () => {
		expect(checkMigrationSteps([step(33, "create index if not exists i on graph_index (repo)")])).toEqual([
			"step 33 (s33): version 33 is at or above 33, so it must declare down",
			"step 33 (s33): version 33 is at or above 33, so it must declare phase",
		]);
	});

	test("an unknown phase is reported", () => {
		const bad = { ...good, phase: "later" } as unknown as MigrationStep;
		expect(checkMigrationSteps([bad], allowTables("t"))).toEqual(['step 33 (s33): phase must be "expand" or "contract", got "later"']);
	});

	test("a down that drops an object the up does not create is reported, for a table, an index and a column", () => {
		const down = "drop table if exists other; drop index if exists other_idx; alter table graph_index drop column if exists y";
		expect(checkMigrationSteps([{ ...good, down }], allowTables("t"))).toEqual([
			"step 33 (s33): down drops other, which this step's up does not create",
			"step 33 (s33): down drops other_idx, which this step's up does not create",
			"step 33 (s33): down drops graph_index.y, which this step's up does not create",
		]);
	});

	test("a down that is not a drop is reported, and cascade is not accepted", () => {
		expect(checkMigrationSteps([{ ...good, down: "delete from t" }], allowTables("t"))).toEqual(["step 33 (s33): down is not a drop of an object this step creates: delete from t"]);
		expect(checkMigrationSteps([{ ...good, down: "drop table if exists t cascade" }], allowTables("t"))).toEqual([
			"step 33 (s33): down is not a drop of an object this step creates: drop table if exists t cascade",
		]);
	});

	test("a down on a step below the first reversible version is checked too", () => {
		expect(checkMigrationSteps([step(5, "create index if not exists i on graph_index (repo)", { down: "drop index if exists j" })])).toEqual([
			"step 5 (s5): down drops j, which this step's up does not create",
		]);
	});

	test("a contract step is allowed destructive statements only when allowlisted, and its down must only restore", () => {
		const contract = step(34, "drop table if exists t", { phase: "contract", down: "create table if not exists t (id int)" });
		expect(checkMigrationSteps([contract], allowTables("t"))).toEqual(["step 34 (s34): destructive DROP TABLE is not allowlisted"]);
		const allow: ContractAllowlists = { idempotence: {}, destructive: { 34: "t is unused since the previous release" }, tables: { t: "synthetic" } };
		expect(checkMigrationSteps([contract], allow)).toEqual([]);
		expect(checkMigrationSteps([{ ...contract, down: "drop table if exists t" }], allow)).toEqual([
			"step 34 (s34): a contract step's down must only restore (create … if not exists): drop table if exists t",
		]);
	});
});
