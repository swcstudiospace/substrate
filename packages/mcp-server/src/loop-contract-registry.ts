/**
 * Loop Contract registry (FSM Program SB-1, SPE-45202): the F1 contract
 * artefacts as first-class citizens of the index — contract versions,
 * per-project FSM table pins, the shared guard catalogue and the
 * state-mapping registry — on the workbook-registry pattern
 * (`loop-workbook-registry.ts`, SPE-43456).
 *
 * Plain Postgres (ADR 0004): no hypertable, no Timescale policy; the four
 * tables are created by `index-migrations.ts` migration steps 54–57, not by this
 * module. Artefacts are immutable once written: a version is never edited,
 * a guard's spec under one contract major never changes (a changed guard is
 * a new major's business), a mapping's target under one major never moves.
 * The one mutable citizen is the table pin — a project's *current* pin —
 * and it changes only by a re-pin, which is itself a registration.
 *
 * Admission: a contract minor is additive and auto-admitted; a new major
 * is refused unless the caller declares an admission (who or what gate
 * admitted it), mirroring the SURFACES/EVENT_KINDS admission discipline.
 * The gate is a function here, not a convention.
 *
 * Governance (memory-governance): every write runs the single redactor
 * from `redact.ts` over the text it would store (via the workbook scan);
 * content the scan would alter is refused typed, before anything is
 * stored, with the firing rule names in the message — never the values.
 *
 * Registration events: every successful write reports a registration
 * record through the injected emitter. The record's payload maps onto the
 * existing `note` event kind with `payload.action:
 * "loop.contract.register"` — a new concept is a new `payload.action`
 * value, never a new kind (`docs/event-vocabulary.md`). This module stays
 * store-pure like the workbook registry: the service layer owns the
 * emitter wiring, tests capture the records directly.
 *
 * Testability: the registry depends on the small {@link
 * ContractRegistryDriver} interface, not on a live database.
 * `PostgresContractRegistryDriver` is the production driver over Bun SQL;
 * `InMemoryContractRegistryDriver` covers tests and dry runs with the
 * same contract.
 */
import { SQL } from "bun";
import { sha256Digest } from "./blob-store.ts";
import { scanWorkbook } from "./loop-workbook-registry.ts";

/** The one contract this registry hosts artefacts for: the GSPL Loop Contract. */
export const LOOP_CONTRACT_ID = "gspl-loop-contract";

/** The `payload.action` a contract registration maps onto (kind `note`). No new event kind is added. */
export const LOOP_CONTRACT_REGISTER_ACTION = "loop.contract.register";

/** The closed vocabulary of contract artefact kinds. A new kind is a code change here, never data. */
export const CONTRACT_ARTEFACT_KINDS = ["version", "table-pin", "guard", "mapping", "corpus"] as const;
export type ContractArtefactKind = (typeof CONTRACT_ARTEFACT_KINDS)[number];

/** The typed refusals a contract registry operation can produce. Callers branch on `rule`, not prose. */
export type ContractRegistryRule =
	| "bad_request"
	| "unknown_contract"
	| "major_not_admitted"
	| "digest_mismatch"
	| "not_found"
	| "redaction_refused"
	| "io";

/** A contract registry refusal. `rule` names what happened; the message says what to do. Never carries stored content. */
export class ContractRegistryError extends Error {
	readonly rule: ContractRegistryRule;
	constructor(rule: ContractRegistryRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "ContractRegistryError";
		this.rule = rule;
	}
}

/** A registered contract version. `admitted_by` is the gate record for a major; minors record `auto:minor`. */
export interface ContractVersionRow {
	contract_id: string;
	major: number;
	minor: number;
	status: "admitted" | "superseded";
	admitted_by: string | null;
	created_at: string;
}

/** A project's current pin of one FSM table against one contract version. `digest` is the SHA-256 of the table artefact. */
export interface ContractTablePinRow {
	project: string;
	table_name: string;
	contract_id: string;
	table_version: string;
	contract_major: number;
	contract_minor: number;
	digest: string;
	pinned_at: string;
}

/** One guard in the shared catalogue, under one contract major. `digest` is the SHA-256 of the canonical spec. */
export interface ContractGuardRow {
	contract_id: string;
	contract_major: number;
	guard_name: string;
	spec: Record<string, unknown>;
	digest: string;
	created_at: string;
}

/** One state mapping between two projects' FSM dialects, under one contract major. */
export interface ContractMappingRow {
	contract_id: string;
	contract_major: number;
	from_project: string;
	from_state: string;
	to_project: string;
	to_state: string;
	notes: string | null;
	created_at: string;
}

/**
 * One versioned conformance corpus under a contract (FSM Program SB-3,
 * SPE-45219): the shared fixture walks every project's FSM table is
 * evaluated against. `body` is the publisher's artefact verbatim
 * (including its `digest` field); `digest` is that digest, verified at
 * registration under the publisher's rule ({@link publisherDigest}) —
 * NOT the canonical-JSON digest, which the publisher does not use.
 * `source` records where the artefact came from (repo, ref, the
 * companion artefacts' digests).
 */
export interface ContractCorpusRow {
	contract_id: string;
	corpus_version: number;
	fsm_schema_version: number;
	digest: string;
	body: Record<string, unknown>;
	source: Record<string, unknown>;
	created_at: string;
}

/**
 * What a registry persists through. Inserts report whether they inserted
 * (`false` = the artefact already exists, byte-identical by key); the pin
 * upsert reports `"inserted"` or `"replaced"`. Drivers copy rows on the
 * way in and out so stored state cannot mutate underneath the registry.
 */
export interface ContractRegistryDriver {
	insertVersion(row: ContractVersionRow): Promise<boolean>;
	getVersion(contractId: string, major: number, minor: number): Promise<ContractVersionRow | null>;
	listVersions(contractId: string): Promise<ContractVersionRow[]>;
	upsertPin(row: ContractTablePinRow): Promise<"inserted" | "replaced">;
	getPin(project: string, tableName: string): Promise<ContractTablePinRow | null>;
	listPins(contractId: string): Promise<ContractTablePinRow[]>;
	insertGuard(row: ContractGuardRow): Promise<boolean>;
	getGuard(contractId: string, major: number, guardName: string): Promise<ContractGuardRow | null>;
	listGuards(contractId: string, major: number): Promise<ContractGuardRow[]>;
	insertMapping(row: ContractMappingRow): Promise<boolean>;
	getMapping(
		contractId: string,
		major: number,
		fromProject: string,
		fromState: string,
		toProject: string,
	): Promise<ContractMappingRow | null>;
	listMappings(contractId: string, major: number): Promise<ContractMappingRow[]>;
	insertCorpus(row: ContractCorpusRow): Promise<boolean>;
	getCorpus(contractId: string, corpusVersion: number): Promise<ContractCorpusRow | null>;
	listCorpora(contractId: string): Promise<ContractCorpusRow[]>;
}

const cloneVersion = (row: ContractVersionRow): ContractVersionRow => ({ ...row });
const clonePin = (row: ContractTablePinRow): ContractTablePinRow => ({ ...row });
const cloneGuard = (row: ContractGuardRow): ContractGuardRow => ({ ...row, spec: structuredClone(row.spec) });
const cloneMapping = (row: ContractMappingRow): ContractMappingRow => ({ ...row });
const cloneCorpus = (row: ContractCorpusRow): ContractCorpusRow => ({ ...row, body: structuredClone(row.body), source: structuredClone(row.source) });

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryContractRegistryDriver implements ContractRegistryDriver {
	readonly #versions = new Map<string, ContractVersionRow>();
	readonly #pins = new Map<string, ContractTablePinRow>();
	readonly #guards = new Map<string, ContractGuardRow>();
	readonly #mappings = new Map<string, ContractMappingRow>();
	readonly #corpora = new Map<string, ContractCorpusRow>();

	async insertVersion(row: ContractVersionRow): Promise<boolean> {
		const key = `${row.contract_id}@${row.major}.${row.minor}`;
		if (this.#versions.has(key)) return false;
		this.#versions.set(key, cloneVersion(row));
		return true;
	}

	async getVersion(contractId: string, major: number, minor: number): Promise<ContractVersionRow | null> {
		const row = this.#versions.get(`${contractId}@${major}.${minor}`);
		return row === undefined ? null : cloneVersion(row);
	}

	async listVersions(contractId: string): Promise<ContractVersionRow[]> {
		return [...this.#versions.values()]
			.filter((row) => row.contract_id === contractId)
			.sort((a, b) => a.major - b.major || a.minor - b.minor)
			.map(cloneVersion);
	}

	async upsertPin(row: ContractTablePinRow): Promise<"inserted" | "replaced"> {
		const key = `${row.project}/${row.table_name}`;
		const outcome = this.#pins.has(key) ? "replaced" : "inserted";
		this.#pins.set(key, clonePin(row));
		return outcome;
	}

	async getPin(project: string, tableName: string): Promise<ContractTablePinRow | null> {
		const row = this.#pins.get(`${project}/${tableName}`);
		return row === undefined ? null : clonePin(row);
	}

	async listPins(contractId: string): Promise<ContractTablePinRow[]> {
		return [...this.#pins.values()]
			.filter((row) => row.contract_id === contractId)
			.sort((a, b) => a.project.localeCompare(b.project) || a.table_name.localeCompare(b.table_name))
			.map(clonePin);
	}

	async insertGuard(row: ContractGuardRow): Promise<boolean> {
		const key = `${row.contract_id}@${row.contract_major}/${row.guard_name}`;
		if (this.#guards.has(key)) return false;
		this.#guards.set(key, cloneGuard(row));
		return true;
	}

	async getGuard(contractId: string, major: number, guardName: string): Promise<ContractGuardRow | null> {
		const row = this.#guards.get(`${contractId}@${major}/${guardName}`);
		return row === undefined ? null : cloneGuard(row);
	}

	async listGuards(contractId: string, major: number): Promise<ContractGuardRow[]> {
		return [...this.#guards.values()]
			.filter((row) => row.contract_id === contractId && row.contract_major === major)
			.sort((a, b) => a.guard_name.localeCompare(b.guard_name))
			.map(cloneGuard);
	}

	async insertMapping(row: ContractMappingRow): Promise<boolean> {
		const key = `${row.contract_id}@${row.contract_major}/${row.from_project}:${row.from_state}->${row.to_project}`;
		if (this.#mappings.has(key)) return false;
		this.#mappings.set(key, cloneMapping(row));
		return true;
	}

	async getMapping(
		contractId: string,
		major: number,
		fromProject: string,
		fromState: string,
		toProject: string,
	): Promise<ContractMappingRow | null> {
		const row = this.#mappings.get(`${contractId}@${major}/${fromProject}:${fromState}->${toProject}`);
		return row === undefined ? null : cloneMapping(row);
	}

	async listMappings(contractId: string, major: number): Promise<ContractMappingRow[]> {
		return [...this.#mappings.values()]
			.filter((row) => row.contract_id === contractId && row.contract_major === major)
			.sort(
				(a, b) =>
					a.from_project.localeCompare(b.from_project) || a.from_state.localeCompare(b.from_state) || a.to_project.localeCompare(b.to_project),
			)
			.map(cloneMapping);
	}

	async insertCorpus(row: ContractCorpusRow): Promise<boolean> {
		const key = `${row.contract_id}@corpus-${row.corpus_version}`;
		if (this.#corpora.has(key)) return false;
		this.#corpora.set(key, cloneCorpus(row));
		return true;
	}

	async getCorpus(contractId: string, corpusVersion: number): Promise<ContractCorpusRow | null> {
		const row = this.#corpora.get(`${contractId}@corpus-${corpusVersion}`);
		return row === undefined ? null : cloneCorpus(row);
	}

	async listCorpora(contractId: string): Promise<ContractCorpusRow[]> {
		return [...this.#corpora.values()]
			.filter((row) => row.contract_id === contractId)
			.sort((a, b) => a.corpus_version - b.corpus_version)
			.map(cloneCorpus);
	}
}

type SqlRow = Record<string, unknown>;

const versionFromSql = (row: SqlRow): ContractVersionRow => ({
	contract_id: row["contract_id"] as string,
	major: row["major"] as number,
	minor: row["minor"] as number,
	status: row["status"] as ContractVersionRow["status"],
	admitted_by: (row["admitted_by"] as string | null) ?? null,
	created_at: row["created_at"] as string,
});

const pinFromSql = (row: SqlRow): ContractTablePinRow => ({
	project: row["project"] as string,
	table_name: row["table_name"] as string,
	contract_id: row["contract_id"] as string,
	table_version: row["table_version"] as string,
	contract_major: row["contract_major"] as number,
	contract_minor: row["contract_minor"] as number,
	digest: row["digest"] as string,
	pinned_at: row["pinned_at"] as string,
});

const guardFromSql = (row: SqlRow): ContractGuardRow => ({
	contract_id: row["contract_id"] as string,
	contract_major: row["contract_major"] as number,
	guard_name: row["guard_name"] as string,
	spec: row["spec"] as Record<string, unknown>,
	digest: row["digest"] as string,
	created_at: row["created_at"] as string,
});

const mappingFromSql = (row: SqlRow): ContractMappingRow => ({
	contract_id: row["contract_id"] as string,
	contract_major: row["contract_major"] as number,
	from_project: row["from_project"] as string,
	from_state: row["from_state"] as string,
	to_project: row["to_project"] as string,
	to_state: row["to_state"] as string,
	notes: (row["notes"] as string | null) ?? null,
	created_at: row["created_at"] as string,
});

/** Bun's SQL returns jsonb as strings over unsafe queries; parse defensively (the SB-4 lesson). */
function jsonbRecord(value: unknown): Record<string, unknown> {
	if (typeof value === "string") {
		try {
			const parsed: unknown = JSON.parse(value);
			return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
		} catch {
			return {};
		}
	}
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const corpusFromSql = (row: SqlRow): ContractCorpusRow => ({
	contract_id: row["contract_id"] as string,
	corpus_version: row["corpus_version"] as number,
	fsm_schema_version: row["fsm_schema_version"] as number,
	digest: row["digest"] as string,
	body: jsonbRecord(row["body"]),
	source: jsonbRecord(row["source"]),
	created_at: row["created_at"] as string,
});

/**
 * The production driver over the `contract_*` tables created by
 * `index-migrations.ts` migration steps 54–57 (plain Postgres, no hypertable).
 * Accepts a Bun `SQL` handle — borrowed from the index store's pool in
 * production (`IndexStore.contractRegistry()`), or one built from a URL
 * by {@link PostgresContractRegistryDriver.fromUrl}. A borrowed handle is
 * never closed by this driver.
 */
export class PostgresContractRegistryDriver implements ContractRegistryDriver {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	/** A driver over its own connection to `url` (scripts and one-off tooling). */
	static fromUrl(url: string): PostgresContractRegistryDriver {
		return new PostgresContractRegistryDriver(new SQL(url));
	}

	async #query<T>(label: string, run: () => Promise<SqlRow[]>): Promise<T[]> {
		try {
			return (await run()) as T[];
		} catch (error) {
			throw new ContractRegistryError("io", `contract registry: could not ${label}`, { cause: error });
		}
	}

	async insertVersion(row: ContractVersionRow): Promise<boolean> {
		const rows = await this.#query<{ contract_id: string }>("insert a contract version", () =>
			this.#sql.unsafe(
				`INSERT INTO contract_versions (contract_id, major, minor, status, admitted_by, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (contract_id, major, minor) DO NOTHING RETURNING contract_id`,
				[row.contract_id, row.major, row.minor, row.status, row.admitted_by, row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getVersion(contractId: string, major: number, minor: number): Promise<ContractVersionRow | null> {
		const rows = await this.#query<SqlRow>("read a contract version", () =>
			this.#sql.unsafe(
				`SELECT contract_id, major, minor, status, admitted_by, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_versions WHERE contract_id = $1 AND major = $2 AND minor = $3`,
				[contractId, major, minor],
			),
		);
		return rows.length === 0 ? null : versionFromSql(rows[0] as SqlRow);
	}

	async listVersions(contractId: string): Promise<ContractVersionRow[]> {
		const rows = await this.#query<SqlRow>("list contract versions", () =>
			this.#sql.unsafe(
				`SELECT contract_id, major, minor, status, admitted_by, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_versions WHERE contract_id = $1 ORDER BY major, minor`,
				[contractId],
			),
		);
		return rows.map(versionFromSql);
	}

	async upsertPin(row: ContractTablePinRow): Promise<"inserted" | "replaced"> {
		const rows = await this.#query<{ inserted: boolean }>("pin a table version", () =>
			this.#sql.unsafe(
				`INSERT INTO contract_table_pins (project, table_name, contract_id, table_version, contract_major, contract_minor, digest, pinned_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
				 ON CONFLICT (project, table_name) DO UPDATE SET
					contract_id = EXCLUDED.contract_id, table_version = EXCLUDED.table_version,
					contract_major = EXCLUDED.contract_major, contract_minor = EXCLUDED.contract_minor,
					digest = EXCLUDED.digest, pinned_at = EXCLUDED.pinned_at
				 RETURNING (xmax = 0) AS inserted`,
				[row.project, row.table_name, row.contract_id, row.table_version, row.contract_major, row.contract_minor, row.digest, row.pinned_at],
			),
		);
		return rows[0]?.inserted ? "inserted" : "replaced";
	}

	async getPin(project: string, tableName: string): Promise<ContractTablePinRow | null> {
		const rows = await this.#query<SqlRow>("read a table pin", () =>
			this.#sql.unsafe(
				`SELECT project, table_name, contract_id, table_version, contract_major, contract_minor, digest, to_char(pinned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS pinned_at
				 FROM contract_table_pins WHERE project = $1 AND table_name = $2`,
				[project, tableName],
			),
		);
		return rows.length === 0 ? null : pinFromSql(rows[0] as SqlRow);
	}

	async listPins(contractId: string): Promise<ContractTablePinRow[]> {
		const rows = await this.#query<SqlRow>("list table pins", () =>
			this.#sql.unsafe(
				`SELECT project, table_name, contract_id, table_version, contract_major, contract_minor, digest, to_char(pinned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS pinned_at
				 FROM contract_table_pins WHERE contract_id = $1 ORDER BY project, table_name`,
				[contractId],
			),
		);
		return rows.map(pinFromSql);
	}

	async insertGuard(row: ContractGuardRow): Promise<boolean> {
		const rows = await this.#query<{ guard_name: string }>("insert a contract guard", () =>
			this.#sql.unsafe(
				`INSERT INTO contract_guards (contract_id, contract_major, guard_name, spec, digest, created_at)
				 VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT (contract_id, contract_major, guard_name) DO NOTHING RETURNING guard_name`,
				[row.contract_id, row.contract_major, row.guard_name, JSON.stringify(row.spec), row.digest, row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getGuard(contractId: string, major: number, guardName: string): Promise<ContractGuardRow | null> {
		const rows = await this.#query<SqlRow>("read a contract guard", () =>
			this.#sql.unsafe(
				`SELECT contract_id, contract_major, guard_name, spec, digest, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_guards WHERE contract_id = $1 AND contract_major = $2 AND guard_name = $3`,
				[contractId, major, guardName],
			),
		);
		return rows.length === 0 ? null : guardFromSql(rows[0] as SqlRow);
	}

	async listGuards(contractId: string, major: number): Promise<ContractGuardRow[]> {
		const rows = await this.#query<SqlRow>("list contract guards", () =>
			this.#sql.unsafe(
				`SELECT contract_id, contract_major, guard_name, spec, digest, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_guards WHERE contract_id = $1 AND contract_major = $2 ORDER BY guard_name`,
				[contractId, major],
			),
		);
		return rows.map(guardFromSql);
	}

	async insertMapping(row: ContractMappingRow): Promise<boolean> {
		const rows = await this.#query<{ from_state: string }>("insert a contract mapping", () =>
			this.#sql.unsafe(
				`INSERT INTO contract_mappings (contract_id, contract_major, from_project, from_state, to_project, to_state, notes, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
				 ON CONFLICT (contract_id, contract_major, from_project, from_state, to_project) DO NOTHING RETURNING from_state`,
				[row.contract_id, row.contract_major, row.from_project, row.from_state, row.to_project, row.to_state, row.notes, row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getMapping(
		contractId: string,
		major: number,
		fromProject: string,
		fromState: string,
		toProject: string,
	): Promise<ContractMappingRow | null> {
		const rows = await this.#query<SqlRow>("read a contract mapping", () =>
			this.#sql.unsafe(
				`SELECT contract_id, contract_major, from_project, from_state, to_project, to_state, notes, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_mappings
				 WHERE contract_id = $1 AND contract_major = $2 AND from_project = $3 AND from_state = $4 AND to_project = $5`,
				[contractId, major, fromProject, fromState, toProject],
			),
		);
		return rows.length === 0 ? null : mappingFromSql(rows[0] as SqlRow);
	}

	async listMappings(contractId: string, major: number): Promise<ContractMappingRow[]> {
		const rows = await this.#query<SqlRow>("list contract mappings", () =>
			this.#sql.unsafe(
				`SELECT contract_id, contract_major, from_project, from_state, to_project, to_state, notes, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_mappings
				 WHERE contract_id = $1 AND contract_major = $2 ORDER BY from_project, from_state, to_project`,
				[contractId, major],
			),
		);
		return rows.map(mappingFromSql);
	}

	async insertCorpus(row: ContractCorpusRow): Promise<boolean> {
		const rows = await this.#query<{ contract_id: string }>("insert a contract corpus", () =>
			this.#sql.unsafe(
				`INSERT INTO contract_corpora (contract_id, corpus_version, fsm_schema_version, digest, body, source, created_at)
				 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7) ON CONFLICT (contract_id, corpus_version) DO NOTHING RETURNING contract_id`,
				[row.contract_id, row.corpus_version, row.fsm_schema_version, row.digest, JSON.stringify(row.body), JSON.stringify(row.source), row.created_at],
			),
		);
		return rows.length > 0;
	}

	async getCorpus(contractId: string, corpusVersion: number): Promise<ContractCorpusRow | null> {
		const rows = await this.#query<SqlRow>("read a contract corpus", () =>
			this.#sql.unsafe(
				`SELECT contract_id, corpus_version, fsm_schema_version, digest, body, source, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_corpora WHERE contract_id = $1 AND corpus_version = $2`,
				[contractId, corpusVersion],
			),
		);
		return rows.length === 0 ? null : corpusFromSql(rows[0] as SqlRow);
	}

	async listCorpora(contractId: string): Promise<ContractCorpusRow[]> {
		const rows = await this.#query<SqlRow>("list contract corpora", () =>
			this.#sql.unsafe(
				`SELECT contract_id, corpus_version, fsm_schema_version, digest, body, source, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
				 FROM contract_corpora WHERE contract_id = $1 ORDER BY corpus_version`,
				[contractId],
			),
		);
		return rows.map(corpusFromSql);
	}
}

const TEXT_ENCODER = new TextEncoder();

/** The SHA-256 hex digest of a text artefact — the digest a pin or guard is registered under. */
export function contractArtefactDigest(text: string): string {
	return sha256Digest(TEXT_ENCODER.encode(text));
}

/**
 * The publisher's digest rule for the UT-3 artefacts (claude-ultrathink
 * `contracts/loop-contract/`): SHA-256 of the compact `JSON.stringify` of
 * the artefact minus its `digest` field, keys in published order. This is
 * deliberately NOT {@link canonicalContractJson}: the publisher does not
 * sort keys, and a corpus or table is verified under the rule its
 * publisher used — substituting the canonical rule computes a different
 * digest and would refuse genuine artefacts (verified in SB-3's recon).
 */
export function publisherDigest(body: Record<string, unknown>): string {
	const rest: Record<string, unknown> = {};
	for (const key of Object.keys(body)) {
		if (key !== "digest") rest[key] = body[key];
	}
	return contractArtefactDigest(JSON.stringify(rest));
}

/**
 * Canonical JSON: object keys sorted at every depth, so two structurally
 * equal values digest identically regardless of key order. The artefact
 * text a consumer pins is canonical JSON built with this function.
 */
export function canonicalContractJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map((entry) => canonicalContractJson(entry)).join(",")}]`;
	const record = value as Record<string, unknown>;
	const keys = Object.keys(record).sort();
	return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalContractJson(record[key])}`).join(",")}}`;
}

const DIGEST_RE = /^[0-9a-f]{64}$/;

/**
 * One registration, as reported to the emitter. `payload` is the note
 * payload the service layer stores: `action` plus the artefact's identity
 * and digest — ids, names and digests only, never artefact content.
 */
export interface ContractRegistrationRecord {
	artefact_kind: ContractArtefactKind;
	contract_id: string;
	/** A human reference for the artefact, e.g. `gspl-loop-contract@1.0` or `agent-substrate/loop-phase-states@1`. */
	ref: string;
	digest?: string;
	actor?: string;
	payload: Record<string, unknown>;
}

/** The sink registration records are reported to. The service layer wires it to the event ingest; tests capture records. */
export type ContractRegistrationEmitter = (record: ContractRegistrationRecord) => Promise<void> | void;

/** Options for {@link ContractRegistry}. */
export interface ContractRegistryOptions {
	/** Registration sink; absent means registrations are not reported (dry runs). */
	emit?: ContractRegistrationEmitter;
	/** Clock for row timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/** The declared admission of a new contract major: who or what gate admitted it. */
export interface ContractAdmission {
	admitted_by: string;
}

/** Input for {@link ContractRegistry.registerContractVersion}. */
export interface RegisterContractVersionInput {
	contract_id: string;
	major: number;
	minor: number;
	/** Required when `major` is a new major for the contract; ignored (recorded as `auto:minor`) for a minor. */
	admission?: ContractAdmission;
}

/** Input for {@link ContractRegistry.pinTableVersion}. `artefact` is the table's canonical text; `digest` must be its SHA-256. */
export interface PinTableVersionInput {
	project: string;
	table_name: string;
	table_version: string;
	contract_id: string;
	contract_major: number;
	contract_minor: number;
	artefact: string;
	digest: string;
}

/** Input for {@link ContractRegistry.putGuard}. The digest is computed from the canonical spec; callers never supply it. */
export interface PutGuardInput {
	contract_id: string;
	contract_major: number;
	guard_name: string;
	spec: Record<string, unknown>;
}

/** Input for {@link ContractRegistry.registerCorpus}. `body` is the publisher's corpus artefact verbatim, including its `digest` field; `source` records where it came from. */
export interface RegisterCorpusInput {
	contract_id: string;
	corpus_version: number;
	fsm_schema_version: number;
	body: Record<string, unknown>;
	source: Record<string, unknown>;
}

/** Input for {@link ContractRegistry.putMapping}. */
export interface PutMappingInput {
	contract_id: string;
	contract_major: number;
	from_project: string;
	from_state: string;
	to_project: string;
	to_state: string;
	notes?: string;
}

/** One stale pin in a snapshot's drift section: the pin, the current major it lags, and the pin's age. */
export interface ContractDriftPin {
	project: string;
	table_name: string;
	table_version: string;
	pinned_contract_major: number;
	current_contract_major: number;
	pinned_at: string;
	age_ms: number;
}

/**
 * The registry read surface's answer for one contract: the current
 * version, every version, every pin, the current major's guards and
 * mappings, and the `drift` section — pins still on an older contract
 * major, with their age, so a stale consumer is visible in the same
 * answer that serves the current one.
 */
export interface ContractRegistrySnapshot {
	contract_id: string;
	current_version: { major: number; minor: number } | null;
	versions: ContractVersionRow[];
	pins: ContractTablePinRow[];
	guards: ContractGuardRow[];
	mappings: ContractMappingRow[];
	drift: { stale_pins: ContractDriftPin[] };
}

function badRequest(message: string): ContractRegistryError {
	return new ContractRegistryError("bad_request", message);
}

function requireName(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() === "") throw badRequest(`contract registry: ${field} must be a non-empty string`);
	return value;
}

function requireVersionPart(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		throw badRequest(`contract registry: ${field} must be a non-negative integer`);
	}
	return value;
}

/** Refuse text the memory-governance redaction scan would alter, naming the firing rules — never the values. */
function assertCleanText(text: string, what: string): void {
	const scan = scanWorkbook(TEXT_ENCODER.encode(text));
	if (!scan.ok) {
		throw new ContractRegistryError(
			"redaction_refused",
			`contract registry: ${what} refused by the memory-governance redaction scan (${scan.rules.join(", ")}); register already-clean content`,
		);
	}
}

/**
 * The Loop Contract registry facade: version registration with the major
 * admission gate, digest-verified table pins, the guard catalogue and the
 * mapping registry, plus the snapshot read surface. Every refusal is a
 * typed {@link ContractRegistryError}; every successful write reports a
 * registration record to the emitter (when one is wired).
 */
export class ContractRegistry {
	readonly #driver: ContractRegistryDriver;
	readonly #emit: ContractRegistrationEmitter | undefined;
	readonly #now: () => Date;

	constructor(driver: ContractRegistryDriver, options: ContractRegistryOptions = {}) {
		this.#driver = driver;
		this.#emit = options.emit;
		this.#now = options.now ?? (() => new Date());
	}

	async #report(record: {
		artefact_kind: ContractArtefactKind;
		contract_id: string;
		ref: string;
		digest?: string | undefined;
		actor?: string | undefined;
	}): Promise<void> {
		if (this.#emit === undefined) return;
		const payload: Record<string, unknown> = {
			action: LOOP_CONTRACT_REGISTER_ACTION,
			artefact_kind: record.artefact_kind,
			contract_id: record.contract_id,
			ref: record.ref,
		};
		if (record.digest !== undefined) payload["digest"] = record.digest;
		if (record.actor !== undefined) payload["actor"] = record.actor;
		const full: ContractRegistrationRecord = {
			artefact_kind: record.artefact_kind,
			contract_id: record.contract_id,
			ref: record.ref,
			payload,
		};
		if (record.digest !== undefined) full.digest = record.digest;
		if (record.actor !== undefined) full.actor = record.actor;
		await this.#emit(full);
	}

	/**
	 * Register a contract version. A minor under the current major is
	 * additive and auto-admitted. A new major is refused
	 * (`major_not_admitted`) unless `admission.admitted_by` declares the
	 * gate that admitted it. Versions only move forward: a (major, minor)
	 * at or behind the current latest that is not already registered is
	 * refused (`bad_request`). Re-registering the same version is
	 * idempotent and reports no second registration.
	 */
	async registerContractVersion(input: RegisterContractVersionInput, actor?: string): Promise<ContractVersionRow> {
		const contractId = requireName(input?.contract_id, "contract_id");
		const major = requireVersionPart(input?.major, "major");
		const minor = requireVersionPart(input?.minor, "minor");
		assertCleanText(contractId, "the contract id");
		const existing = await this.#driver.getVersion(contractId, major, minor);
		if (existing !== null) return existing;
		const versions = await this.#driver.listVersions(contractId);
		const latest = versions.length === 0 ? null : (versions[versions.length - 1] as ContractVersionRow);
		const isNewMajor = latest === null || major > latest.major;
		if (latest !== null && !isNewMajor && (major < latest.major || minor <= latest.minor)) {
			throw badRequest(
				`contract registry: ${contractId}@${major}.${minor} does not move the version line forward (current ${latest.major}.${latest.minor}); register a later version`,
			);
		}
		let admittedBy: string;
		if (isNewMajor) {
			const declared = input?.admission?.admitted_by;
			if (typeof declared !== "string" || declared.trim() === "") {
				throw new ContractRegistryError(
					"major_not_admitted",
					`contract registry: contract major ${major} of ${contractId} is not admitted: declare the admission (the gate that admitted it) to register it`,
				);
			}
			assertCleanText(declared, "the admission record");
			admittedBy = declared;
		} else {
			admittedBy = "auto:minor";
		}
		const row: ContractVersionRow = {
			contract_id: contractId,
			major,
			minor,
			status: "admitted",
			admitted_by: admittedBy,
			created_at: this.#now().toISOString(),
		};
		await this.#driver.insertVersion(row);
		await this.#report({ artefact_kind: "version", contract_id: contractId, ref: `${contractId}@${major}.${minor}`, actor });
		return row;
	}

	/**
	 * Pin a project's FSM table version against a registered contract
	 * version. The artefact's SHA-256 must equal `digest`
	 * (`digest_mismatch`, nothing stored) and the contract version must
	 * exist (`unknown_contract`). Re-pinning the same table replaces the
	 * current pin — the re-pin is itself a registration, reported like
	 * the first.
	 */
	async pinTableVersion(input: PinTableVersionInput, actor?: string): Promise<ContractTablePinRow> {
		const project = requireName(input?.project, "project");
		const tableName = requireName(input?.table_name, "table_name");
		const tableVersion = requireName(input?.table_version, "table_version");
		const contractId = requireName(input?.contract_id, "contract_id");
		const major = requireVersionPart(input?.contract_major, "contract_major");
		const minor = requireVersionPart(input?.contract_minor, "contract_minor");
		if (typeof input?.digest !== "string" || !DIGEST_RE.test(input.digest)) {
			throw badRequest("contract registry: a pin digest is 64 lowercase hex characters (the SHA-256 of the table artefact)");
		}
		if (typeof input?.artefact !== "string" || input.artefact === "") {
			throw badRequest("contract registry: pinTableVersion takes the table artefact text the digest names");
		}
		const version = await this.#driver.getVersion(contractId, major, minor);
		if (version === null) {
			throw new ContractRegistryError(
				"unknown_contract",
				`contract registry: no contract version ${contractId}@${major}.${minor} is registered; register the version before pinning against it`,
			);
		}
		if (contractArtefactDigest(input.artefact) !== input.digest) {
			throw new ContractRegistryError(
				"digest_mismatch",
				`contract registry: pin digest ${input.digest} is not the SHA-256 of the artefact offered for ${project}/${tableName}; refused and nothing stored`,
			);
		}
		assertCleanText(input.artefact, `the artefact for ${project}/${tableName}`);
		assertCleanText(`${project} ${tableName} ${tableVersion}`, "the pin fields");
		const row: ContractTablePinRow = {
			project,
			table_name: tableName,
			contract_id: contractId,
			table_version: tableVersion,
			contract_major: major,
			contract_minor: minor,
			digest: input.digest,
			pinned_at: this.#now().toISOString(),
		};
		await this.#driver.upsertPin(row);
		await this.#report({
			artefact_kind: "table-pin",
			contract_id: contractId,
			ref: `${project}/${tableName}@${tableVersion}`,
			digest: input.digest,
			actor,
		});
		return row;
	}

	/**
	 * Register one versioned conformance corpus under a contract (SB-3).
	 * The contract must already have a registered version
	 * (`unknown_contract`). The body's declared digest is recomputed
	 * under the publisher's rule ({@link publisherDigest}) and refused
	 * on mismatch (`digest_mismatch`) — a corpus is only ever stored
	 * as the artefact its digest names. Re-registering the same
	 * corpus version with the same digest is idempotent and reports
	 * no second registration; the same version with a different
	 * digest is refused — a registered corpus never changes in place.
	 */
	async registerCorpus(input: RegisterCorpusInput, actor?: string): Promise<ContractCorpusRow> {
		const contractId = requireName(input?.contract_id, "contract_id");
		const corpusVersion = requireVersionPart(input?.corpus_version, "corpus_version");
		const fsmSchemaVersion = requireVersionPart(input?.fsm_schema_version, "fsm_schema_version");
		if (input?.body === null || typeof input?.body !== "object" || Array.isArray(input.body)) {
			throw badRequest("contract registry: a corpus body must be the publisher's artefact object");
		}
		if (input?.source === null || typeof input?.source !== "object" || Array.isArray(input.source)) {
			throw badRequest("contract registry: a corpus source must be a JSON object");
		}
		if (input.body["contract"] !== contractId) {
			throw badRequest(`contract registry: the corpus artefact names contract ${String(input.body["contract"])}; it cannot register under ${contractId}`);
		}
		if (input.body["version"] !== corpusVersion) {
			throw badRequest(`contract registry: the corpus artefact is version ${String(input.body["version"])}; it cannot register as corpus version ${corpusVersion}`);
		}
		if (input.body["fsmSchemaVersion"] !== fsmSchemaVersion) {
			throw badRequest(`contract registry: the corpus artefact declares FSM schema version ${String(input.body["fsmSchemaVersion"])}; it cannot register under ${fsmSchemaVersion}`);
		}
		const declared = input.body["digest"];
		if (typeof declared !== "string" || !DIGEST_RE.test(declared)) {
			throw badRequest("contract registry: a corpus body carries its publisher digest (64 lowercase hex characters) in its digest field");
		}
		const versions = await this.#driver.listVersions(contractId);
		if (versions.length === 0) {
			throw new ContractRegistryError(
				"unknown_contract",
				`contract registry: no version of ${contractId} is registered; register the contract version before registering its corpus`,
			);
		}
		if (publisherDigest(input.body) !== declared) {
			throw new ContractRegistryError(
				"digest_mismatch",
				`contract registry: corpus digest ${declared} is not the publisher digest of the body offered for ${contractId} corpus ${corpusVersion}; refused and nothing stored`,
			);
		}
		assertCleanText(JSON.stringify(input.body), `the corpus body for ${contractId}`);
		assertCleanText(JSON.stringify(input.source), `the corpus source for ${contractId}`);
		const existing = await this.#driver.getCorpus(contractId, corpusVersion);
		if (existing !== null) {
			if (existing.digest !== declared) {
				throw new ContractRegistryError(
					"digest_mismatch",
					`contract registry: ${contractId} corpus ${corpusVersion} is already registered under digest ${existing.digest}; a registered corpus never changes in place`,
				);
			}
			return existing;
		}
		const row: ContractCorpusRow = {
			contract_id: contractId,
			corpus_version: corpusVersion,
			fsm_schema_version: fsmSchemaVersion,
			digest: declared,
			body: structuredClone(input.body),
			source: structuredClone(input.source),
			created_at: this.#now().toISOString(),
		};
		await this.#driver.insertCorpus(row);
		await this.#report({
			artefact_kind: "corpus",
			contract_id: contractId,
			ref: `${contractId}/corpus@${corpusVersion}`,
			digest: declared,
			actor,
		});
		return row;
	}

	/** One registered corpus, or null. */
	async corpus(contractId: string, corpusVersion: number): Promise<ContractCorpusRow | null> {
		return this.#driver.getCorpus(contractId, corpusVersion);
	}

	/** Every corpus registered under a contract, oldest first. */
	async corpora(contractId: string): Promise<ContractCorpusRow[]> {
		return this.#driver.listCorpora(contractId);
	}

	/**
	 * Put one guard in the shared catalogue under a contract major. The
	 * digest is computed from the canonical spec. Putting the same guard
	 * with the same spec is idempotent; the same name with a different
	 * spec under the same major is refused (`digest_mismatch`) — a
	 * guard's meaning under a major never changes in place.
	 */
	async putGuard(input: PutGuardInput, actor?: string): Promise<ContractGuardRow> {
		const contractId = requireName(input?.contract_id, "contract_id");
		const major = requireVersionPart(input?.contract_major, "contract_major");
		const guardName = requireName(input?.guard_name, "guard_name");
		if (input?.spec === null || typeof input?.spec !== "object" || Array.isArray(input.spec)) {
			throw badRequest("contract registry: a guard spec must be a JSON object");
		}
		const versions = await this.#driver.listVersions(contractId);
		if (!versions.some((version) => version.major === major)) {
			throw new ContractRegistryError(
				"unknown_contract",
				`contract registry: no contract major ${major} of ${contractId} is registered; register the version before putting its guards`,
			);
		}
		const specText = canonicalContractJson(input.spec);
		assertCleanText(specText, `the spec of guard ${guardName}`);
		const digest = contractArtefactDigest(specText);
		const existing = await this.#driver.getGuard(contractId, major, guardName);
		if (existing !== null) {
			if (existing.digest !== digest) {
				throw new ContractRegistryError(
					"digest_mismatch",
					`contract registry: guard ${guardName} under ${contractId}@${major} already has a different spec; a guard's meaning under a major never changes — register a new major`,
				);
			}
			return existing;
		}
		const row: ContractGuardRow = {
			contract_id: contractId,
			contract_major: major,
			guard_name: guardName,
			spec: structuredClone(input.spec),
			digest,
			created_at: this.#now().toISOString(),
		};
		await this.#driver.insertGuard(row);
		await this.#report({ artefact_kind: "guard", contract_id: contractId, ref: `${contractId}@${major}/${guardName}`, digest, actor });
		return row;
	}

	/**
	 * Put one state mapping between two projects' dialects under a
	 * contract major. Identical re-puts are idempotent; the same source
	 * state mapped to a different target under the same major is refused
	 * (`bad_request`) — mappings are immutable under a major.
	 */
	async putMapping(input: PutMappingInput, actor?: string): Promise<ContractMappingRow> {
		const contractId = requireName(input?.contract_id, "contract_id");
		const major = requireVersionPart(input?.contract_major, "contract_major");
		const fromProject = requireName(input?.from_project, "from_project");
		const fromState = requireName(input?.from_state, "from_state");
		const toProject = requireName(input?.to_project, "to_project");
		const toState = requireName(input?.to_state, "to_state");
		const versions = await this.#driver.listVersions(contractId);
		if (!versions.some((version) => version.major === major)) {
			throw new ContractRegistryError(
				"unknown_contract",
				`contract registry: no contract major ${major} of ${contractId} is registered; register the version before putting its mappings`,
			);
		}
		assertCleanText(`${fromProject} ${fromState} ${toProject} ${toState} ${input?.notes ?? ""}`, "the mapping fields");
		const existing = await this.#driver.getMapping(contractId, major, fromProject, fromState, toProject);
		if (existing !== null) {
			if (existing.to_state !== toState) {
				throw badRequest(
					`contract registry: ${fromProject}:${fromState} already maps to ${existing.to_state} for ${toProject} under ${contractId}@${major}; mappings are immutable under a major — register a new major`,
				);
			}
			return existing;
		}
		const row: ContractMappingRow = {
			contract_id: contractId,
			contract_major: major,
			from_project: fromProject,
			from_state: fromState,
			to_project: toProject,
			to_state: toState,
			notes: input?.notes ?? null,
			created_at: this.#now().toISOString(),
		};
		await this.#driver.insertMapping(row);
		await this.#report({
			artefact_kind: "mapping",
			contract_id: contractId,
			ref: `${fromProject}:${fromState}->${toProject}:${toState}`,
			actor,
		});
		return row;
	}

	/** The registered versions of one contract, oldest first. */
	async listVersions(contractId: string): Promise<ContractVersionRow[]> {
		return this.#driver.listVersions(requireName(contractId, "contract_id"));
	}

	/** One project's current pin of one table, or a typed `not_found`. */
	async getPin(project: string, tableName: string): Promise<ContractTablePinRow> {
		const row = await this.#driver.getPin(requireName(project, "project"), requireName(tableName, "table_name"));
		if (row === null) {
			throw new ContractRegistryError("not_found", `contract registry: no pin is registered for ${project}/${tableName}`);
		}
		return row;
	}

	/**
	 * The read surface's answer for one contract (see {@link
	 * ContractRegistrySnapshot}). Drift is computed against the newest
	 * admitted major: every pin still on an older major is listed with
	 * its age at `nowMs` (defaults to the registry clock).
	 */
	async snapshot(contractId: string = LOOP_CONTRACT_ID, nowMs?: number): Promise<ContractRegistrySnapshot> {
		const id = requireName(contractId, "contract_id");
		const versions = await this.#driver.listVersions(id);
		const latest = versions.length === 0 ? null : (versions[versions.length - 1] as ContractVersionRow);
		const pins = await this.#driver.listPins(id);
		const guards = latest === null ? [] : await this.#driver.listGuards(id, latest.major);
		const mappings = latest === null ? [] : await this.#driver.listMappings(id, latest.major);
		const now = nowMs ?? this.#now().getTime();
		const stalePins: ContractDriftPin[] =
			latest === null
				? []
				: pins
						.filter((pin) => pin.contract_major < latest.major)
						.map((pin) => ({
							project: pin.project,
							table_name: pin.table_name,
							table_version: pin.table_version,
							pinned_contract_major: pin.contract_major,
							current_contract_major: latest.major,
							pinned_at: pin.pinned_at,
							age_ms: Math.max(0, now - Date.parse(pin.pinned_at)),
						}));
		return {
			contract_id: id,
			current_version: latest === null ? null : { major: latest.major, minor: latest.minor },
			versions,
			pins,
			guards,
			mappings,
			drift: { stale_pins: stalePins },
		};
	}
}
