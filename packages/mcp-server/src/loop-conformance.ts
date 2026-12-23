/**
 * Federated conformance, hosted (FSM Program SB-3, SPE-45219): the
 * shared FSM fixture corpus — published by Ultrathink's UT-3 and
 * versioned in the SB-1 contract registry — executed as a hosted
 * evaluation against the FSM tables the four projects submit.
 *
 * A submission is a table in the contract dialect (the
 * `loop-contract` artefact shape: lifecycles + transitions), offered
 * with its publisher digest, which intake recomputes and refuses on
 * mismatch. Dialect mapping is the submitter's job (through mappings
 * registered in the SB-1 registry); this module never translates
 * dialects. The evaluator is a pure function over (table, corpus):
 * the hosted runner is deterministic by construction, and a verdict
 * always names the corpus digest it was computed against.
 *
 * Verdicts are rows in `conformance_verdicts` (migration 60) AND
 * ledger records: kind `note`, `payload.action`
 * `loop.conformance.submit` / `loop.conformance.verdict` (reserved
 * actions — readers trust them by action alone). The "signed local
 * runs" submission form from the program prompt is NOT built in
 * this phase; submissions are tables, evaluated here.
 */
import { SQL } from "bun";
import { canonicalContractJson, contractArtefactDigest, publisherDigest, type ContractCorpusRow } from "./loop-contract-registry.ts";
import { scanWorkbook } from "./loop-workbook-registry.ts";

/** The `payload.action` a conformance submission maps onto (kind `note`). No new event kind is added. */
export const CONFORMANCE_SUBMIT_ACTION = "loop.conformance.submit";
/** The `payload.action` a conformance verdict maps onto (kind `note`). No new event kind is added. */
export const CONFORMANCE_VERDICT_ACTION = "loop.conformance.verdict";

/** The typed refusals a conformance operation can produce. Callers branch on `rule`, not prose. */
export type ConformanceRule = "bad_request" | "not_found" | "digest_mismatch" | "redaction_refused" | "io";

/** A conformance refusal. `rule` names what happened; the message says what to do. Never carries stored content. */
export class ConformanceError extends Error {
	readonly rule: ConformanceRule;
	constructor(rule: ConformanceRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "ConformanceError";
		this.rule = rule;
	}
}

function badRequest(message: string): ConformanceError {
	return new ConformanceError("bad_request", message);
}

function requireName(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() === "") throw badRequest(`conformance: ${field} must be a non-empty string`);
	return value;
}

const TEXT_ENCODER = new TextEncoder();

/** Refuse text the memory-governance redaction scan would alter, naming the firing rules — never the values. */
function assertCleanText(text: string, what: string): void {
	const scan = scanWorkbook(TEXT_ENCODER.encode(text));
	if (!scan.ok) {
		throw new ConformanceError(
			"redaction_refused",
			`conformance: ${what} refused by the memory-governance redaction scan (${scan.rules.join(", ")}); submit already-clean content`,
		);
	}
}

const DIGEST_RE = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------
// The artefact shapes (the contract dialect, as published by UT-3)
// ---------------------------------------------------------------------------

/** One transition row of a submitted FSM table. */
export interface FsmTableTransition {
	from: string;
	event: string;
	to: string[];
	recorded: boolean;
	requiresAnswerId?: boolean;
}

/** A submitted FSM table, parsed from the publisher's artefact shape. */
export interface FsmTable {
	contract: string;
	artefact: string;
	version: number;
	fsmSchemaVersion: number;
	lifecycles: string[];
	transitions: FsmTableTransition[];
	digest: string;
}

/** One step of a corpus walk. */
export interface CorpusWalkStep {
	event: string;
	to?: string;
	answerId?: string;
	recorded?: boolean;
}

/** One walk of the conformance corpus. */
export interface CorpusWalk {
	id: string;
	kind: "legal" | "illegal";
	initial: string;
	steps: CorpusWalkStep[];
	expect: { finalState?: string; rejectionAtStep?: number };
}

/** The conformance corpus, parsed from the registered artefact body. */
export interface ParsedCorpus {
	contract: string;
	version: number;
	fsmSchemaVersion: number;
	walks: CorpusWalk[];
	digest: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown, field: string): string[] {
	if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry === "")) {
		throw badRequest(`conformance: ${field} must be an array of non-empty strings`);
	}
	return [...(value as string[])];
}

/** Parse + validate a table artefact body. Throws {@link ConformanceError} (`bad_request`) on any shape fault. */
export function parseFsmTable(body: unknown): FsmTable {
	if (!isRecord(body)) throw badRequest("conformance: a table body must be the publisher's artefact object");
	const contract = requireName(body["contract"], "the table's contract field");
	const artefact = requireName(body["artefact"], "the table's artefact field");
	if (typeof body["version"] !== "number" || !Number.isInteger(body["version"])) throw badRequest("conformance: the table's version must be an integer");
	if (typeof body["fsmSchemaVersion"] !== "number" || !Number.isInteger(body["fsmSchemaVersion"])) {
		throw badRequest("conformance: the table's fsmSchemaVersion must be an integer");
	}
	const lifecycles = stringArray(body["lifecycles"], "the table's lifecycles");
	if (lifecycles.length === 0) throw badRequest("conformance: a table names at least one lifecycle state");
	if (!Array.isArray(body["transitions"])) throw badRequest("conformance: the table's transitions must be an array");
	const transitions: FsmTableTransition[] = [];
	for (const raw of body["transitions"]) {
		if (!isRecord(raw)) throw badRequest("conformance: every transition must be an object");
		const from = requireName(raw["from"], "a transition's from");
		const event = requireName(raw["event"], "a transition's event");
		const to = stringArray(raw["to"], "a transition's to");
		if (to.length === 0) throw badRequest(`conformance: transition ${from} --${event} must name at least one target state`);
		if (raw["recorded"] !== undefined && typeof raw["recorded"] !== "boolean") throw badRequest("conformance: a transition's recorded must be a boolean");
		if (raw["requiresAnswerId"] !== undefined && typeof raw["requiresAnswerId"] !== "boolean") {
			throw badRequest("conformance: a transition's requiresAnswerId must be a boolean");
		}
		transitions.push({
			from,
			event,
			to,
			recorded: raw["recorded"] === undefined ? true : raw["recorded"],
			...(raw["requiresAnswerId"] === true ? { requiresAnswerId: true } : {}),
		});
	}
	const digest = body["digest"];
	if (typeof digest !== "string" || !DIGEST_RE.test(digest)) {
		throw badRequest("conformance: a table body carries its publisher digest (64 lowercase hex characters) in its digest field");
	}
	return { contract, artefact, version: body["version"], fsmSchemaVersion: body["fsmSchemaVersion"], lifecycles, transitions, digest };
}

/** Parse + validate a corpus artefact body (as stored in the registry). Throws {@link ConformanceError} (`bad_request`) on any shape fault. */
export function parseCorpus(body: unknown): ParsedCorpus {
	if (!isRecord(body)) throw badRequest("conformance: a corpus body must be the publisher's artefact object");
	const contract = requireName(body["contract"], "the corpus's contract field");
	if (typeof body["version"] !== "number" || !Number.isInteger(body["version"])) throw badRequest("conformance: the corpus's version must be an integer");
	if (typeof body["fsmSchemaVersion"] !== "number" || !Number.isInteger(body["fsmSchemaVersion"])) {
		throw badRequest("conformance: the corpus's fsmSchemaVersion must be an integer");
	}
	const digest = body["digest"];
	if (typeof digest !== "string" || !DIGEST_RE.test(digest)) {
		throw badRequest("conformance: a corpus body carries its publisher digest (64 lowercase hex characters) in its digest field");
	}
	if (!Array.isArray(body["walks"])) throw badRequest("conformance: the corpus's walks must be an array");
	const walks: CorpusWalk[] = [];
	for (const raw of body["walks"]) {
		if (!isRecord(raw)) throw badRequest("conformance: every walk must be an object");
		const id = requireName(raw["id"], "a walk's id");
		if (raw["kind"] !== "legal" && raw["kind"] !== "illegal") throw badRequest(`conformance: walk ${id} has a kind other than legal|illegal`);
		const initial = requireName(raw["initial"], "a walk's initial state");
		if (!Array.isArray(raw["steps"])) throw badRequest(`conformance: walk ${id}'s steps must be an array`);
		const steps: CorpusWalkStep[] = [];
		for (const rawStep of raw["steps"]) {
			if (!isRecord(rawStep)) throw badRequest(`conformance: walk ${id} has a step that is not an object`);
			steps.push({
				event: requireName(rawStep["event"], "a step's event"),
				...(typeof rawStep["to"] === "string" ? { to: rawStep["to"] } : {}),
				...(typeof rawStep["answerId"] === "string" ? { answerId: rawStep["answerId"] } : {}),
				...(typeof rawStep["recorded"] === "boolean" ? { recorded: rawStep["recorded"] } : {}),
			});
		}
		if (!isRecord(raw["expect"])) throw badRequest(`conformance: walk ${id} carries no expect object`);
		const expect: CorpusWalk["expect"] = {
			...(typeof raw["expect"]["finalState"] === "string" ? { finalState: raw["expect"]["finalState"] } : {}),
			...(typeof raw["expect"]["rejectionAtStep"] === "number" ? { rejectionAtStep: raw["expect"]["rejectionAtStep"] } : {}),
		};
		if (raw["kind"] === "legal" && expect.finalState === undefined) throw badRequest(`conformance: legal walk ${id} names no finalState`);
		if (raw["kind"] === "illegal" && expect.rejectionAtStep === undefined) throw badRequest(`conformance: illegal walk ${id} names no rejectionAtStep`);
		walks.push({ id, kind: raw["kind"], initial, steps, expect });
	}
	return { contract, version: body["version"], fsmSchemaVersion: body["fsmSchemaVersion"], walks, digest };
}

// ---------------------------------------------------------------------------
// The evaluator (pure; the hosted runner is this function plus storage)
// ---------------------------------------------------------------------------

/** One failing walk: its id, kind, the reason it failed, and the walk itself (for the board's printed finding). */
export interface WalkFailure {
	walk_id: string;
	kind: "legal" | "illegal";
	reason: string;
	walk: CorpusWalk;
}

/** The outcome of evaluating one table against one corpus. */
export interface EvaluationResult {
	walks_total: number;
	walks_passed: number;
	failures: WalkFailure[];
}

/** The result of trying to apply one step: the new state, or the reason the step does not apply. */
function applyStep(table: Map<string, FsmTableTransition>, state: string, step: CorpusWalkStep): { state: string } | { reason: string } {
	if (step.recorded === false) return { state };
	const transition = table.get(`${state} ${step.event}`);
	if (transition === undefined || !transition.recorded) {
		return { reason: `no recorded transition from ${state} on ${step.event}` };
	}
	if (transition.requiresAnswerId === true && step.answerId === undefined) {
		return { reason: `${step.event} from ${state} requires an answer id the step does not carry` };
	}
	const to = step.to ?? (transition.to.length === 1 ? transition.to[0] : undefined);
	if (to === undefined) {
		return { reason: `${step.event} from ${state} has ${transition.to.length} targets and the step names none` };
	}
	if (!transition.to.includes(to)) {
		return { reason: `${step.event} from ${state} may not move to ${to} (allowed: ${transition.to.join(", ")})` };
	}
	return { state: to };
}

function evaluateWalk(table: Map<string, FsmTableTransition>, walk: CorpusWalk): string | null {
	let state = walk.initial;
	if (walk.kind === "legal") {
		for (let i = 0; i < walk.steps.length; i++) {
			const applied = applyStep(table, state, walk.steps[i] as CorpusWalkStep);
			if ("reason" in applied) return `step ${i}: ${applied.reason}`;
			state = applied.state;
		}
		return state === walk.expect.finalState ? null : `the walk ends in ${state}, not the expected ${String(walk.expect.finalState)}`;
	}
	const rejectionAt = walk.expect.rejectionAtStep as number;
	for (let i = 0; i < walk.steps.length; i++) {
		const step = walk.steps[i] as CorpusWalkStep;
		if (i === rejectionAt) {
			if (step.recorded === false) return null;
			const applied = applyStep(table, state, step);
			return "reason" in applied ? null : `step ${i}: the corpus expects rejection here, but ${step.event} applies from ${state}`;
		}
		const applied = applyStep(table, state, step);
		if ("reason" in applied) return `prefix step ${i}: ${applied.reason} (the walk never reaches its rejection step)`;
		state = applied.state;
	}
	return "the walk ends before its rejection step";
}

/**
 * Execute a corpus against a table, deterministically. The semantics
 * (proven against the corpus's own reference table, 130/130, in
 * SB-3's recon): a `recorded: false` step never moves the state; a
 * step with no `to` takes the transition's single target; an illegal
 * walk passes exactly when its rejection step does not apply.
 */
export function evaluateTable(table: FsmTable, corpus: ParsedCorpus): EvaluationResult {
	const byKey = new Map<string, FsmTableTransition>();
	for (const transition of table.transitions) byKey.set(`${transition.from} ${transition.event}`, transition);
	const failures: WalkFailure[] = [];
	for (const walk of corpus.walks) {
		const reason = evaluateWalk(byKey, walk);
		if (reason !== null) failures.push({ walk_id: walk.id, kind: walk.kind, reason, walk });
	}
	return { walks_total: corpus.walks.length, walks_passed: corpus.walks.length - failures.length, failures };
}

// ---------------------------------------------------------------------------
// Storage (migration 60) + the facade
// ---------------------------------------------------------------------------

/** One submitted table, as stored. `table_body` is the publisher's artefact verbatim. */
export interface ConformanceSubmissionRow {
	submission_id: string;
	project: string;
	table_name: string;
	contract_id: string;
	table_version: string;
	table_digest: string;
	table_body: Record<string, unknown>;
	notes: string[];
	submitted_by: string | null;
	created_at: string;
}

/** One evaluation's verdict, as stored. `failing_walks` names every failing walk with its reason and the walk itself. */
export interface ConformanceVerdictRow {
	verdict_id: string;
	submission_id: string;
	corpus_contract_id: string;
	corpus_version: number;
	corpus_digest: string;
	outcome: "pass" | "fail";
	walks_total: number;
	walks_passed: number;
	failing_walks: WalkFailure[];
	evaluated_at: string;
	created_at: string;
}

/** A filter for verdict reads: by project (through the submission), by submission, by outcome. */
export interface ConformanceVerdictFilter {
	project?: string | undefined;
	submission_id?: string | undefined;
	outcome?: "pass" | "fail" | undefined;
}

/** The verdict counts on one surface's submissions, each submission counted once by its latest verdict: one row per `submitted_by` that has at least one verdict. Submissions naming no surface are not counted. */
export interface SubmitterVerdictCounts {
	submitted_by: string;
	pass: number;
	fail: number;
}

/** What a conformance store persists through. Inserts report whether they inserted (`false` = the row already exists). */
export interface ConformanceDriver {
	insertSubmission(row: ConformanceSubmissionRow): Promise<boolean>;
	getSubmission(submissionId: string): Promise<ConformanceSubmissionRow | null>;
	listSubmissions(project?: string): Promise<ConformanceSubmissionRow[]>;
	insertVerdict(row: ConformanceVerdictRow): Promise<boolean>;
	listVerdicts(filter: ConformanceVerdictFilter): Promise<ConformanceVerdictRow[]>;
	countVerdictsBySubmitter(): Promise<SubmitterVerdictCounts[]>;
}

const cloneSubmission = (row: ConformanceSubmissionRow): ConformanceSubmissionRow => ({ ...row, table_body: structuredClone(row.table_body), notes: [...row.notes] });
const cloneVerdict = (row: ConformanceVerdictRow): ConformanceVerdictRow => ({ ...row, failing_walks: structuredClone(row.failing_walks) });

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryConformanceDriver implements ConformanceDriver {
	readonly #submissions = new Map<string, ConformanceSubmissionRow>();
	readonly #verdicts = new Map<string, ConformanceVerdictRow>();

	async insertSubmission(row: ConformanceSubmissionRow): Promise<boolean> {
		if (this.#submissions.has(row.submission_id)) return false;
		this.#submissions.set(row.submission_id, cloneSubmission(row));
		return true;
	}

	async getSubmission(submissionId: string): Promise<ConformanceSubmissionRow | null> {
		const row = this.#submissions.get(submissionId);
		return row === undefined ? null : cloneSubmission(row);
	}

	async listSubmissions(project?: string): Promise<ConformanceSubmissionRow[]> {
		return [...this.#submissions.values()]
			.filter((row) => project === undefined || row.project === project)
			.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.submission_id.localeCompare(b.submission_id))
			.map(cloneSubmission);
	}

	async insertVerdict(row: ConformanceVerdictRow): Promise<boolean> {
		if (this.#verdicts.has(row.verdict_id)) return false;
		this.#verdicts.set(row.verdict_id, cloneVerdict(row));
		return true;
	}

	async listVerdicts(filter: ConformanceVerdictFilter): Promise<ConformanceVerdictRow[]> {
		return [...this.#verdicts.values()]
			.filter((row) => {
				if (filter.submission_id !== undefined && row.submission_id !== filter.submission_id) return false;
				if (filter.outcome !== undefined && row.outcome !== filter.outcome) return false;
				if (filter.project !== undefined) {
					const submission = this.#submissions.get(row.submission_id);
					if (submission === undefined || submission.project !== filter.project) return false;
				}
				return true;
			})
			.sort((a, b) => a.evaluated_at.localeCompare(b.evaluated_at) || a.verdict_id.localeCompare(b.verdict_id))
			.map(cloneVerdict);
	}

	async countVerdictsBySubmitter(): Promise<SubmitterVerdictCounts[]> {
		const latest = new Map<string, ConformanceVerdictRow>();
		for (const verdict of this.#verdicts.values()) {
			const prior = latest.get(verdict.submission_id);
			if (prior === undefined || prior.evaluated_at.localeCompare(verdict.evaluated_at) < 0 || (prior.evaluated_at === verdict.evaluated_at && prior.verdict_id < verdict.verdict_id)) latest.set(verdict.submission_id, verdict);
		}
		const counts = new Map<string, SubmitterVerdictCounts>();
		for (const verdict of latest.values()) {
			const surface = this.#submissions.get(verdict.submission_id)?.submitted_by;
			if (surface === undefined || surface === null || surface === "") continue;
			const row = counts.get(surface) ?? { submitted_by: surface, pass: 0, fail: 0 };
			if (verdict.outcome === "pass") row.pass += 1;
			else row.fail += 1;
			counts.set(surface, row);
		}
		return [...counts.values()].sort((a, b) => a.submitted_by.localeCompare(b.submitted_by));
	}
}

type SqlRow = Record<string, unknown>;

/** Bun's SQL returns jsonb as strings over unsafe queries; parse defensively (the SB-4 lesson). */
function parseJsonb(value: unknown): unknown {
	if (typeof value === "string") {
		try {
			return JSON.parse(value) as unknown;
		} catch {
			return undefined;
		}
	}
	return value;
}

function recordFromJsonb(value: unknown): Record<string, unknown> {
	const parsed = parseJsonb(value);
	return isRecord(parsed) ? parsed : {};
}

function notesFromJsonb(value: unknown): string[] {
	const parsed = parseJsonb(value);
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((entry): entry is string => typeof entry === "string");
}

function failuresFromJsonb(value: unknown): WalkFailure[] {
	const parsed = parseJsonb(value);
	if (!Array.isArray(parsed)) return [];
	const out: WalkFailure[] = [];
	for (const item of parsed) {
		if (!isRecord(item)) continue;
		out.push({
			walk_id: typeof item["walk_id"] === "string" ? item["walk_id"] : "",
			kind: item["kind"] === "illegal" ? "illegal" : "legal",
			reason: typeof item["reason"] === "string" ? item["reason"] : "",
			walk: item["walk"] as CorpusWalk,
		});
	}
	return out;
}

const submissionFromSql = (row: SqlRow): ConformanceSubmissionRow => ({
	submission_id: row["submission_id"] as string,
	project: row["project"] as string,
	table_name: row["table_name"] as string,
	contract_id: row["contract_id"] as string,
	table_version: row["table_version"] as string,
	table_digest: row["table_digest"] as string,
	table_body: recordFromJsonb(row["table_body"]),
	notes: notesFromJsonb(row["notes"]),
	submitted_by: (row["submitted_by"] as string | null) ?? null,
	created_at: row["created_at"] as string,
});

const verdictFromSql = (row: SqlRow): ConformanceVerdictRow => ({
	verdict_id: row["verdict_id"] as string,
	submission_id: row["submission_id"] as string,
	corpus_contract_id: row["corpus_contract_id"] as string,
	corpus_version: row["corpus_version"] as number,
	corpus_digest: row["corpus_digest"] as string,
	outcome: row["outcome"] as ConformanceVerdictRow["outcome"],
	walks_total: row["walks_total"] as number,
	walks_passed: row["walks_passed"] as number,
	failing_walks: failuresFromJsonb(row["failing_walks"]),
	evaluated_at: row["evaluated_at"] as string,
	created_at: row["created_at"] as string,
});

const SUBMISSION_COLUMNS =
	"submission_id, project, table_name, contract_id, table_version, table_digest, table_body, notes, submitted_by, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at";
const VERDICT_COLUMNS =
	"verdict_id, submission_id, corpus_contract_id, corpus_version, corpus_digest, outcome, walks_total, walks_passed, failing_walks, to_char(evaluated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS evaluated_at, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at";

/** The same columns qualified for the project-filtered join (both tables carry `submission_id` and `created_at`). */
const VERDICT_COLUMNS_JOINED =
	"v.verdict_id, v.submission_id, v.corpus_contract_id, v.corpus_version, v.corpus_digest, v.outcome, v.walks_total, v.walks_passed, v.failing_walks, to_char(v.evaluated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS evaluated_at, to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at";

/** The production driver over the migration-60 tables. Accepts a borrowed Bun `SQL` handle; never closes it. */
export class PostgresConformanceDriver implements ConformanceDriver {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	/** A driver over its own connection to `url` (scripts and one-off tooling). */
	static fromUrl(url: string): PostgresConformanceDriver {
		return new PostgresConformanceDriver(new SQL(url));
	}

	async #query<T>(label: string, run: () => Promise<SqlRow[]>): Promise<T[]> {
		try {
			return (await run()) as T[];
		} catch (error) {
			throw new ConformanceError("io", `conformance: could not ${label}`, { cause: error });
		}
	}

	async insertSubmission(row: ConformanceSubmissionRow): Promise<boolean> {
		const rows = await this.#query<{ submission_id: string }>("insert a submission", () =>
			this.#sql.unsafe(
				`INSERT INTO conformance_submissions (submission_id, project, table_name, contract_id, table_version, table_digest, table_body, notes, submitted_by, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10) ON CONFLICT (submission_id) DO NOTHING RETURNING submission_id`,
				[
					row.submission_id,
					row.project,
					row.table_name,
					row.contract_id,
					row.table_version,
					row.table_digest,
					JSON.stringify(row.table_body),
					JSON.stringify(row.notes),
					row.submitted_by,
					row.created_at,
				],
			),
		);
		return rows.length > 0;
	}

	async getSubmission(submissionId: string): Promise<ConformanceSubmissionRow | null> {
		const rows = await this.#query<SqlRow>("read a submission", () =>
			this.#sql.unsafe(`SELECT ${SUBMISSION_COLUMNS} FROM conformance_submissions WHERE submission_id = $1`, [submissionId]),
		);
		return rows.length === 0 ? null : submissionFromSql(rows[0] as SqlRow);
	}

	async listSubmissions(project?: string): Promise<ConformanceSubmissionRow[]> {
		const rows = await this.#query<SqlRow>("list submissions", () =>
			project === undefined
				? this.#sql.unsafe(`SELECT ${SUBMISSION_COLUMNS} FROM conformance_submissions ORDER BY created_at, submission_id`)
				: this.#sql.unsafe(`SELECT ${SUBMISSION_COLUMNS} FROM conformance_submissions WHERE project = $1 ORDER BY created_at, submission_id`, [project]),
		);
		return rows.map(submissionFromSql);
	}

	async insertVerdict(row: ConformanceVerdictRow): Promise<boolean> {
		const rows = await this.#query<{ verdict_id: string }>("insert a verdict", () =>
			this.#sql.unsafe(
				`INSERT INTO conformance_verdicts (verdict_id, submission_id, corpus_contract_id, corpus_version, corpus_digest, outcome, walks_total, walks_passed, failing_walks, evaluated_at, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) ON CONFLICT (verdict_id) DO NOTHING RETURNING verdict_id`,
				[
					row.verdict_id,
					row.submission_id,
					row.corpus_contract_id,
					row.corpus_version,
					row.corpus_digest,
					row.outcome,
					row.walks_total,
					row.walks_passed,
					JSON.stringify(row.failing_walks),
					row.evaluated_at,
					row.created_at,
				],
			),
		);
		return rows.length > 0;
	}

	async listVerdicts(filter: ConformanceVerdictFilter): Promise<ConformanceVerdictRow[]> {
		const rows = await this.#query<SqlRow>("list verdicts", () => {
			if (filter.project !== undefined) {
				return this.#sql.unsafe(
					`SELECT ${VERDICT_COLUMNS_JOINED} FROM conformance_verdicts v JOIN conformance_submissions s ON s.submission_id = v.submission_id
					 WHERE s.project = $1 AND ($2::text IS NULL OR v.submission_id = $2) AND ($3::text IS NULL OR v.outcome = $3) ORDER BY v.evaluated_at, v.verdict_id`,
					[filter.project, filter.submission_id ?? null, filter.outcome ?? null],
				);
			}
			return this.#sql.unsafe(
				`SELECT ${VERDICT_COLUMNS} FROM conformance_verdicts WHERE ($1::text IS NULL OR submission_id = $1) AND ($2::text IS NULL OR outcome = $2) ORDER BY evaluated_at, verdict_id`,
				[filter.submission_id ?? null, filter.outcome ?? null],
			);
		});
		return rows.map(verdictFromSql);
	}

	async countVerdictsBySubmitter(): Promise<SubmitterVerdictCounts[]> {
		const rows = await this.#query<SqlRow>("count verdicts by submitter", () =>
			this.#sql.unsafe(
				`SELECT s.submitted_by, (count(*) FILTER (WHERE v.outcome = 'pass'))::int AS pass, (count(*) FILTER (WHERE v.outcome <> 'pass'))::int AS fail
				 FROM (SELECT DISTINCT ON (submission_id) submission_id, outcome FROM conformance_verdicts ORDER BY submission_id, evaluated_at DESC, verdict_id DESC) v
				 JOIN conformance_submissions s ON s.submission_id = v.submission_id
				 WHERE s.submitted_by IS NOT NULL AND s.submitted_by <> '' GROUP BY s.submitted_by ORDER BY s.submitted_by`,
			),
		);
		return rows.map((row) => ({ submitted_by: row["submitted_by"] as string, pass: Number(row["pass"]), fail: Number(row["fail"]) }));
	}
}

// ---------------------------------------------------------------------------
// The facade
// ---------------------------------------------------------------------------

/** One conformance record, as reported to the emitter. Ids, digests and outcome only — never artefact content. */
export interface ConformanceRecord {
	action: string;
	submission_id: string;
	project: string;
	table_name: string;
	contract_id: string;
	verdict_id?: string;
	corpus_digest?: string;
	outcome?: "pass" | "fail";
	payload: Record<string, unknown>;
}

/** The sink conformance records are reported to. The service layer wires it to the event ingest; tests capture records. */
export type ConformanceEmitter = (record: ConformanceRecord) => Promise<void> | void;

/** Loads a registered corpus by contract + version (the SB-1 registry's read surface in production). */
export type CorpusLoader = (contractId: string, corpusVersion: number) => Promise<ContractCorpusRow | null>;

/** Options for {@link LoopConformance}. */
export interface ConformanceOptions {
	/** Record sink; absent means records are not reported (dry runs). */
	emit?: ConformanceEmitter;
	/** Corpus source for evaluations; absent means evaluations refuse `not_found` (no corpus is wired). */
	corpus?: CorpusLoader;
	/** Clock for row timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/** Input for {@link LoopConformance.submitTable}. `table` is the publisher's artefact object, digest included. */
export interface SubmitTableInput {
	project: string;
	table_name: string;
	contract_id: string;
	table_version: string;
	table: Record<string, unknown>;
	notes?: string[] | undefined;
	submitted_by?: string | undefined;
}

/** A reference to one registered corpus version. */
export interface CorpusRef {
	contract_id: string;
	corpus_version: number;
}

/**
 * The hosted conformance facade: digest-verified submission intake,
 * deterministic corpus evaluation against the registry's corpora,
 * and verdict reads. Every refusal is a typed {@link ConformanceError};
 * every successful write reports a record to the emitter (when wired).
 */
export class LoopConformance {
	readonly #driver: ConformanceDriver;
	readonly #emit: ConformanceEmitter | undefined;
	readonly #corpus: CorpusLoader | undefined;
	readonly #now: () => Date;

	constructor(driver: ConformanceDriver, options: ConformanceOptions = {}) {
		this.#driver = driver;
		this.#emit = options.emit;
		this.#corpus = options.corpus;
		this.#now = options.now ?? (() => new Date());
	}

	async #report(record: ConformanceRecord): Promise<void> {
		if (this.#emit === undefined) return;
		await this.#emit(record);
	}

	/**
	 * Submit one FSM table for evaluation. The table artefact is
	 * shape-validated, its declared publisher digest recomputed and
	 * refused on mismatch (`digest_mismatch`), and the whole body
	 * passes the redaction scan before anything is stored.
	 * Submitting the same table (same project, name and digest)
	 * again is idempotent: the existing submission returns and no
	 * second record is reported.
	 */
	async submitTable(input: SubmitTableInput, actor?: string): Promise<ConformanceSubmissionRow> {
		const project = requireName(input?.project, "project");
		const tableName = requireName(input?.table_name, "table_name");
		const contractId = requireName(input?.contract_id, "contract_id");
		const tableVersion = requireName(input?.table_version, "table_version");
		const table = parseFsmTable(input?.table);
		if (table.contract !== contractId) {
			throw badRequest(`conformance: the table artefact names contract ${table.contract}; it cannot submit under ${contractId}`);
		}
		if (publisherDigest(input.table) !== table.digest) {
			throw new ConformanceError(
				"digest_mismatch",
				`conformance: table digest ${table.digest} is not the publisher digest of the body offered for ${project}/${tableName}; refused and nothing stored`,
			);
		}
		assertCleanText(JSON.stringify(input.table), `the table offered for ${project}/${tableName}`);
		const notes = input.notes ?? [];
		for (const note of notes) {
			if (typeof note !== "string") throw badRequest("conformance: submission notes are strings");
			assertCleanText(note, "a submission note");
		}
		const submissionId = `sub-${contractArtefactDigest(canonicalContractJson({ project, table_name: tableName, table_digest: table.digest })).slice(0, 24)}`;
		const existing = await this.#driver.getSubmission(submissionId);
		if (existing !== null) return existing;
		const row: ConformanceSubmissionRow = {
			submission_id: submissionId,
			project,
			table_name: tableName,
			contract_id: contractId,
			table_version: tableVersion,
			table_digest: table.digest,
			table_body: structuredClone(input.table),
			notes: [...notes],
			submitted_by: input.submitted_by ?? actor ?? null,
			created_at: this.#now().toISOString(),
		};
		await this.#driver.insertSubmission(row);
		await this.#report({
			action: CONFORMANCE_SUBMIT_ACTION,
			submission_id: submissionId,
			project,
			table_name: tableName,
			contract_id: contractId,
			payload: {
				action: CONFORMANCE_SUBMIT_ACTION,
				submission_id: submissionId,
				project,
				table_name: tableName,
				contract_id: contractId,
				table_version: tableVersion,
				table_digest: table.digest,
			},
		});
		return row;
	}

	/** One submission, or null. */
	async submission(submissionId: string): Promise<ConformanceSubmissionRow | null> {
		return this.#driver.getSubmission(submissionId);
	}

	/** Submissions, optionally for one project, oldest first. */
	async submissions(project?: string): Promise<ConformanceSubmissionRow[]> {
		return this.#driver.listSubmissions(project);
	}

	/**
	 * Evaluate one submission against one registered corpus. The
	 * corpus body was digest-verified at registration; the verdict
	 * names its digest, so a verdict can always be recomputed from
	 * the stored submission + the named corpus. Re-evaluating is a
	 * new verdict row, never an edit.
	 */
	async evaluate(submissionId: string, corpusRef: CorpusRef): Promise<ConformanceVerdictRow> {
		const submission = await this.#driver.getSubmission(requireName(submissionId, "submission_id"));
		if (submission === null) {
			throw new ConformanceError("not_found", `conformance: no submission ${submissionId} is stored; submit the table before evaluating it`);
		}
		if (this.#corpus === undefined) {
			throw new ConformanceError("not_found", "conformance: no corpus source is wired into this facade; evaluations are unavailable");
		}
		const corpusRow = await this.#corpus(requireName(corpusRef?.contract_id, "corpus contract_id"), corpusRef?.corpus_version);
		if (corpusRow === null) {
			throw new ConformanceError(
				"not_found",
				`conformance: no corpus ${String(corpusRef?.contract_id)}@${String(corpusRef?.corpus_version)} is registered; register the corpus before evaluating against it`,
			);
		}
		const table = parseFsmTable(submission.table_body);
		const corpus = parseCorpus(corpusRow.body);
		const result = evaluateTable(table, corpus);
		const evaluatedAt = this.#now().toISOString();
		const outcome: "pass" | "fail" = result.failures.length === 0 ? "pass" : "fail";
		const verdictId = `verd-${contractArtefactDigest(canonicalContractJson({ submission_id: submissionId, corpus_digest: corpusRow.digest, evaluated_at: evaluatedAt })).slice(0, 24)}`;
		const row: ConformanceVerdictRow = {
			verdict_id: verdictId,
			submission_id: submissionId,
			corpus_contract_id: corpusRow.contract_id,
			corpus_version: corpusRow.corpus_version,
			corpus_digest: corpusRow.digest,
			outcome,
			walks_total: result.walks_total,
			walks_passed: result.walks_passed,
			failing_walks: result.failures,
			evaluated_at: evaluatedAt,
			created_at: evaluatedAt,
		};
		await this.#driver.insertVerdict(row);
		await this.#report({
			action: CONFORMANCE_VERDICT_ACTION,
			submission_id: submissionId,
			project: submission.project,
			table_name: submission.table_name,
			contract_id: submission.contract_id,
			verdict_id: verdictId,
			corpus_digest: corpusRow.digest,
			outcome,
			payload: {
				action: CONFORMANCE_VERDICT_ACTION,
				submission_id: submissionId,
				verdict_id: verdictId,
				project: submission.project,
				table_name: submission.table_name,
				corpus_contract_id: corpusRow.contract_id,
				corpus_version: corpusRow.corpus_version,
				corpus_digest: corpusRow.digest,
				outcome,
				walks_total: result.walks_total,
				walks_passed: result.walks_passed,
				failing_walk_ids: result.failures.map((failure) => failure.walk_id),
			},
		});
		return row;
	}

	/** Verdicts under a filter, oldest first. */
	async verdicts(filter: ConformanceVerdictFilter = {}): Promise<ConformanceVerdictRow[]> {
		return this.#driver.listVerdicts(filter);
	}

	/** Pass and fail counts per submitting surface, each submission counted once by its latest verdict, aggregated in the store: one row per surface, whatever the table sizes. */
	async verdictCountsBySubmitter(): Promise<SubmitterVerdictCounts[]> {
		return this.#driver.countVerdictsBySubmitter();
	}
}
