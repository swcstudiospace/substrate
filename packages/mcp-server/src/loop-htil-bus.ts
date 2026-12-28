/**
 * The HTIL bus (FSM Program SB-4, SPE-45222): blocking questions from any
 * project as loop citizens — the shared queue the four programs ask through
 * (F6), generalising the S7 HTIL-as-a-service burn from gate waits inside
 * one graph to questions across projects.
 *
 * The pattern is the contract registry's (`loop-contract-registry.ts`): a
 * small driver interface (Postgres over Bun SQL + in-memory, same
 * contract), a facade with typed refusals, the single memory-governance
 * redaction scan over every text a write would store, and lifecycle
 * records reported through an injected emitter — this module stays
 * store-pure; the service layer owns the emit wiring. The index table
 * (`htil_questions`, `index-migrations.ts` migration step 58) is the queue's
 * truth; the emitted events are how asks and answers travel to the asking
 * graph.
 *
 * The question shape is Ultrathink's Clarification (the reference client,
 * claude-ultrathink `src/hitl/types.ts`): `{ id, question, header, why,
 * options[{label, description}], default, blocking }`, plus the bus
 * envelope (`project`, `graph_id`, `node_id`, `correlation_id`,
 * `severity`). Nothing is renamed, so the reference pipeline can post its
 * Clarifications unchanged in shape.
 *
 * Envelope discipline (`docs/event-vocabulary.md`): asks and answers map
 * onto the existing `note` kind with `payload.action` `loop.htil.ask` /
 * `loop.htil.answer`; expiry maps onto `warning` with
 * `payload.action` `loop.htil.expired`. No new EVENT_KIND is added. All
 * three actions are reserved (`reserved-actions.ts`): a reader trusts
 * them by their action alone, so only the bus's own server-side emits
 * write them.
 *
 * Dedup: two projects asking the same question in the same words are one
 * operator item. The shape fingerprint (see {@link htilShapeFingerprint})
 * identifies the question's shape — normalised header, normalised
 * question, sorted option labels; project, graph and why-text are not in
 * the shape. A repeat ask of an OPEN item attaches an asker record and
 * returns the item; the item's SLA clock is the first ask's.
 *
 * SLA burn is the S7 service (`computeSlaBurn` in `loop-clock.ts`) fed
 * with the bus's questions: same severity thresholds
 * (`HTIL_THRESHOLDS_MS`: critical 4 h, high 24 h, normal 72 h), same
 * statuses. Expiry is a state plus a finding, never a silent drop: an
 * open question past its due reads as an expiry finding in the queue
 * model even before a sweep flips it, and the sweep emits one
 * `loop.htil.expired` warning per flipped item.
 */
import { SQL } from "bun";
import { HTIL_THRESHOLDS_MS, computeSlaBurn, type HtilSeverity, type SlaBurnItem } from "./loop-clock.ts";
import { canonicalContractJson, contractArtefactDigest } from "./loop-contract-registry.ts";
import { scanWorkbook } from "./loop-workbook-registry.ts";
// phase-F19:begin
import type { EventInput, Surface } from "./types.ts";
// phase-F19:end

/** The `payload.action` an HTIL ask maps onto (kind `note`). No new event kind is added. */
export const HTIL_ASK_ACTION = "loop.htil.ask";

/** The `payload.action` an HTIL answer maps onto (kind `note`). No new event kind is added. */
export const HTIL_ANSWER_ACTION = "loop.htil.answer";

/** The `payload.action` an HTIL expiry maps onto (kind `warning` — a finding). No new event kind is added. */
export const HTIL_EXPIRED_ACTION = "loop.htil.expired";

// phase-F19:begin
/**
 * The ledger event one bus record becomes. Every record carries a per-question session (`htil:<question_id>`), so the ledger's
 * per-session chain check verifies each question's records as their own chain: a record with no session fell into the shared
 * empty-session bucket, whose interleaved heads failed the check (SPE-51559).
 */
export function htilEventInput(surface: Surface, record: HtilBusRecord): EventInput {
	return {
		surface,
		kind: record.kind,
		summary: `htil ${record.action.replace("loop.htil.", "")}: ${record.question_id}`,
		graph_id: record.graph_id,
		session_id: `htil:${record.question_id}`,
		...(record.node_id !== null ? { node_id: record.node_id } : {}),
		payload: { runtime: "htil-bus", ...record.payload },
	};
}

/** F19 (SPE-51527): the `payload.action` an HTIL escalation maps onto (kind `warning` — a finding). No new event kind is added. */
export const HTIL_ESCALATED_ACTION = "loop.htil.escalated";
// phase-F19:end

/** The gate name bus questions burn under in the S7 SLA computation. */
export const HTIL_GATE = "htil";

/** The severities a bus question can carry — the loop-clock's closed set. */
export const HTIL_SEVERITIES = Object.keys(HTIL_THRESHOLDS_MS) as HtilSeverity[];

/** The closed set of lifecycle states a bus question can be in. */
export const HTIL_QUESTION_STATUSES = ["open", "answered", "expired"] as const;
export type HtilQuestionStatus = (typeof HTIL_QUESTION_STATUSES)[number];

/** The typed refusals a bus operation can produce. Callers branch on `rule`, not prose. */
export type HtilBusRule = "bad_request" | "not_found" | "not_open" | "redaction_refused" | "io" | "forbidden";

/** A bus refusal. `rule` names what happened; the message says what to do. Never carries stored content. */
export class HtilBusError extends Error {
	readonly rule: HtilBusRule;
	constructor(rule: HtilBusRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "HtilBusError";
		this.rule = rule;
	}
}

/** One answer option on a question — the Clarification shape, unchanged. */
export interface HtilOption {
	label: string;
	description?: string | undefined;
}

/**
 * One question as a project asks it: the Clarification fields plus the bus
 * envelope. `question_id` is the caller's own id for the question (the
 * Clarification `id`); when absent the bus generates one from the shape
 * fingerprint. `asked_at` is an ISO 8601 instant; when absent the facade's
 * clock supplies it. `severity` defaults to `normal`.
 */
export interface HtilQuestionInput {
	question_id?: string | undefined;
	project: string;
	graph_id: string;
	node_id?: string | undefined;
	correlation_id?: string | undefined;
	header: string;
	question: string;
	why?: string | undefined;
	options?: HtilOption[] | undefined;
	default?: string | undefined;
	blocking?: boolean | undefined;
	severity?: HtilSeverity | undefined;
	asked_at?: string | undefined;
	// phase-F19:begin
	/** F19: the surfaces named to answer this question (up to 8), recorded on the first ask only. Absent means no routing. */
	route_to?: string[] | undefined;
	// phase-F19:end
}

// phase-F19:begin
/**
 * F19 (SPE-51527): where a question is routed and how far it has escalated. Kept inside the first asker's jsonb, so no column is added.
 * `escalated_to` surfaces may answer as well as `route_to`; `level` counts escalations (0 = never escalated).
 */
export interface HtilRoute {
	route_to: string[];
	escalated_to: string[];
	level: number;
	escalated_at: string | null;
	reason: string | null;
}
// phase-F19:end

/** One asker of a question: a project/graph that asked this shape, attached by dedup. */
export interface HtilAsker {
	project: string;
	graph_id: string;
	node_id: string | null;
	question_id: string;
	asked_at: string;
	// phase-F19:begin
	/** F19: the routing and escalation state of the question; carried on the first asker only. */
	route?: HtilRoute;
	// phase-F19:end
}

/**
 * One stored bus question. Timestamps are ISO 8601 strings, as the
 * registry's rows carry them. `askers[0]` is the first asker — the item's
 * SLA clock runs from `asked_at`, which is the first ask's instant.
 * `due_at` is `asked_at + HTIL_THRESHOLDS_MS[severity]`, stored so the
 * queue and the sweep read one number.
 */
export interface HtilQuestionRow {
	question_id: string;
	fingerprint: string;
	project: string;
	graph_id: string;
	node_id: string | null;
	correlation_id: string | null;
	header: string;
	question: string;
	why: string | null;
	options: HtilOption[];
	default_answer: string | null;
	blocking: boolean;
	severity: HtilSeverity;
	status: HtilQuestionStatus;
	asked_at: string;
	due_at: string;
	askers: HtilAsker[];
	answer: string | null;
	answered_by: string | null;
	answered_at: string | null;
	expired_at: string | null;
	created_at: string;
	updated_at: string;
}

/** Input for {@link HtilBus.answer}. */
export interface HtilAnswerInput {
	question_id: string;
	answer: string;
	answered_by: string;
	answered_at?: string | undefined;
}

/**
 * One bus lifecycle record, as reported to the emitter. `payload` is the
 * event payload the service layer stores: `action` plus the item's
 * identity — ids, names and the fingerprint, never the question's answer
 * text (the answer travels in the payload of `loop.htil.answer` only,
 * because the asking graph resumes from it; see the vocabulary doc).
 */
export interface HtilBusRecord {
	action: typeof HTIL_ASK_ACTION | typeof HTIL_ANSWER_ACTION | typeof HTIL_EXPIRED_ACTION | typeof HTIL_ESCALATED_ACTION;
	kind: "note" | "warning";
	question_id: string;
	fingerprint: string;
	project: string;
	graph_id: string;
	node_id: string | null;
	deduped?: boolean;
	payload: Record<string, unknown>;
}

/** The sink bus records are reported to. The service layer wires it to the event ingest; tests capture records. */
export type HtilBusEmitter = (record: HtilBusRecord) => Promise<void> | void;

/** Options for {@link HtilBus}. */
export interface HtilBusOptions {
	/** Lifecycle sink; absent means records are not reported (dry runs). */
	emit?: HtilBusEmitter;
	/** Clock for row timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/**
 * What the bus persists through. Inserts report whether they inserted
 * (`false` = a row with that question id already exists); updates replace
 * the whole row by id and report whether a row was there. Drivers copy
 * rows on the way in and out so stored state cannot mutate underneath
 * the bus.
 */
export interface HtilBusDriver {
	insertQuestion(row: HtilQuestionRow): Promise<boolean>;
	getQuestion(questionId: string): Promise<HtilQuestionRow | null>;
	findOpenByFingerprint(fingerprint: string): Promise<HtilQuestionRow | null>;
	listQuestions(): Promise<HtilQuestionRow[]>;
	updateQuestion(row: HtilQuestionRow): Promise<boolean>;
}

const cloneRow = (row: HtilQuestionRow): HtilQuestionRow => structuredClone(row);

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryHtilBusDriver implements HtilBusDriver {
	readonly #rows = new Map<string, HtilQuestionRow>();

	async insertQuestion(row: HtilQuestionRow): Promise<boolean> {
		if (this.#rows.has(row.question_id)) return false;
		this.#rows.set(row.question_id, cloneRow(row));
		return true;
	}

	async getQuestion(questionId: string): Promise<HtilQuestionRow | null> {
		const row = this.#rows.get(questionId);
		return row === undefined ? null : cloneRow(row);
	}

	async findOpenByFingerprint(fingerprint: string): Promise<HtilQuestionRow | null> {
		for (const row of this.#rows.values()) {
			if (row.fingerprint === fingerprint && row.status === "open") return cloneRow(row);
		}
		return null;
	}

	async listQuestions(): Promise<HtilQuestionRow[]> {
		return [...this.#rows.values()]
			.sort((a, b) => a.asked_at.localeCompare(b.asked_at) || a.question_id.localeCompare(b.question_id))
			.map(cloneRow);
	}

	async updateQuestion(row: HtilQuestionRow): Promise<boolean> {
		if (!this.#rows.has(row.question_id)) return false;
		this.#rows.set(row.question_id, cloneRow(row));
		return true;
	}
}

type SqlRow = Record<string, unknown>;

/** Bun SQL hands jsonb back as a string over `unsafe` queries; accept either form. */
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

function optionsFromJsonb(value: unknown): HtilOption[] {
	const parsed = parseJsonb(value);
	if (!Array.isArray(parsed)) return [];
	const out: HtilOption[] = [];
	for (const item of parsed) {
		if (typeof item !== "object" || item === null) continue;
		const record = item as Record<string, unknown>;
		out.push({
			label: typeof record["label"] === "string" ? record["label"] : "",
			...(typeof record["description"] === "string" ? { description: record["description"] } : {}),
		});
	}
	return out;
}

// phase-F19:begin
function routeFromJsonb(value: unknown): { route: HtilRoute } | Record<string, never> {
	if (typeof value !== "object" || value === null) return {};
	const record = value as Record<string, unknown>;
	const names = (field: unknown): string[] => (Array.isArray(field) ? field.filter((entry): entry is string => typeof entry === "string") : []);
	return {
		route: {
			route_to: names(record["route_to"]),
			escalated_to: names(record["escalated_to"]),
			level: typeof record["level"] === "number" && Number.isFinite(record["level"]) ? record["level"] : 0,
			escalated_at: typeof record["escalated_at"] === "string" ? record["escalated_at"] : null,
			reason: typeof record["reason"] === "string" ? record["reason"] : null,
		},
	};
}
// phase-F19:end

export function askersFromJsonb(value: unknown): HtilAsker[] {
	const parsed = parseJsonb(value);
	if (!Array.isArray(parsed)) return [];
	const out: HtilAsker[] = [];
	for (const item of parsed) {
		if (typeof item !== "object" || item === null) continue;
		const record = item as Record<string, unknown>;
		out.push({
			question_id: typeof record["question_id"] === "string" ? record["question_id"] : "",
			project: typeof record["project"] === "string" ? record["project"] : "",
			graph_id: typeof record["graph_id"] === "string" ? record["graph_id"] : "",
			node_id: typeof record["node_id"] === "string" ? record["node_id"] : "",
			...(typeof record["correlation_id"] === "string" ? { correlation_id: record["correlation_id"] } : {}),
			asked_at: typeof record["asked_at"] === "string" ? record["asked_at"] : "",
			// phase-F19:begin
			...routeFromJsonb(record["route"]),
			// phase-F19:end
		});
	}
	return out;
}

const rowFromSql = (row: SqlRow): HtilQuestionRow => ({
	question_id: row["question_id"] as string,
	fingerprint: row["fingerprint"] as string,
	project: row["project"] as string,
	graph_id: row["graph_id"] as string,
	node_id: (row["node_id"] as string | null) ?? null,
	correlation_id: (row["correlation_id"] as string | null) ?? null,
	header: row["header"] as string,
	question: row["question"] as string,
	why: (row["why"] as string | null) ?? null,
	options: optionsFromJsonb(row["options"]),
	default_answer: (row["default_answer"] as string | null) ?? null,
	blocking: row["blocking"] as boolean,
	severity: row["severity"] as HtilSeverity,
	status: row["status"] as HtilQuestionStatus,
	asked_at: row["asked_at"] as string,
	due_at: row["due_at"] as string,
	askers: askersFromJsonb(row["askers"]),
	answer: (row["answer"] as string | null) ?? null,
	answered_by: (row["answered_by"] as string | null) ?? null,
	answered_at: (row["answered_at"] as string | null) ?? null,
	expired_at: (row["expired_at"] as string | null) ?? null,
	created_at: row["created_at"] as string,
	updated_at: row["updated_at"] as string,
});

const HTIL_SELECT = `question_id, fingerprint, project, graph_id, node_id, correlation_id, header, question, why,
	options, default_answer, blocking, severity, status,
	to_char(asked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS asked_at,
	to_char(due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS due_at,
	askers, answer, answered_by,
	to_char(answered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS answered_at,
	to_char(expired_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expired_at,
	to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
	to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`;

/**
 * The production driver over the `htil_questions` table created by
 * `index-migrations.ts` migration step 58 (plain Postgres, no hypertable).
 * Accepts a Bun `SQL` handle — borrowed from the index store's pool in
 * production (`IndexStore.htilBus()`), or one built from a URL by
 * {@link PostgresHtilBusDriver.fromUrl}. A borrowed handle is never
 * closed by this driver.
 */
export class PostgresHtilBusDriver implements HtilBusDriver {
	readonly #sql: SQL;

	constructor(sql: SQL) {
		this.#sql = sql;
	}

	/** A driver over its own connection to `url` (scripts and one-off tooling). */
	static fromUrl(url: string): PostgresHtilBusDriver {
		return new PostgresHtilBusDriver(new SQL(url));
	}

	async #query<T>(label: string, run: () => Promise<SqlRow[]>): Promise<T[]> {
		try {
			return (await run()) as T[];
		} catch (error) {
			throw new HtilBusError("io", `htil bus: could not ${label}`, { cause: error });
		}
	}

	async insertQuestion(row: HtilQuestionRow): Promise<boolean> {
		const rows = await this.#query<{ question_id: string }>("insert a question", () =>
			this.#sql.unsafe(
				`INSERT INTO htil_questions (question_id, fingerprint, project, graph_id, node_id, correlation_id, header, question, why,
					options, default_answer, blocking, severity, status, asked_at, due_at, askers, answer, answered_by, answered_at, expired_at, created_at, updated_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
				 ON CONFLICT (question_id) DO NOTHING RETURNING question_id`,
				[
					row.question_id,
					row.fingerprint,
					row.project,
					row.graph_id,
					row.node_id,
					row.correlation_id,
					row.header,
					row.question,
					row.why,
					JSON.stringify(row.options),
					row.default_answer,
					row.blocking,
					row.severity,
					row.status,
					row.asked_at,
					row.due_at,
					JSON.stringify(row.askers),
					row.answer,
					row.answered_by,
					row.answered_at,
					row.expired_at,
					row.created_at,
					row.updated_at,
				],
			),
		);
		return rows.length > 0;
	}

	async getQuestion(questionId: string): Promise<HtilQuestionRow | null> {
		const rows = await this.#query<SqlRow>("read a question", () =>
			this.#sql.unsafe(`SELECT ${HTIL_SELECT} FROM htil_questions WHERE question_id = $1`, [questionId]),
		);
		return rows.length === 0 ? null : rowFromSql(rows[0] as SqlRow);
	}

	async findOpenByFingerprint(fingerprint: string): Promise<HtilQuestionRow | null> {
		const rows = await this.#query<SqlRow>("find an open question by fingerprint", () =>
			this.#sql.unsafe(`SELECT ${HTIL_SELECT} FROM htil_questions WHERE fingerprint = $1 AND status = 'open' ORDER BY asked_at, question_id LIMIT 1`, [
				fingerprint,
			]),
		);
		return rows.length === 0 ? null : rowFromSql(rows[0] as SqlRow);
	}

	async listQuestions(): Promise<HtilQuestionRow[]> {
		const rows = await this.#query<SqlRow>("list questions", () =>
			this.#sql.unsafe(`SELECT ${HTIL_SELECT} FROM htil_questions ORDER BY asked_at, question_id`),
		);
		return rows.map(rowFromSql);
	}

	async updateQuestion(row: HtilQuestionRow): Promise<boolean> {
		const rows = await this.#query<{ question_id: string }>("update a question", () =>
			this.#sql.unsafe(
				`UPDATE htil_questions SET fingerprint = $2, project = $3, graph_id = $4, node_id = $5, correlation_id = $6, header = $7,
					question = $8, why = $9, options = $10, default_answer = $11, blocking = $12, severity = $13, status = $14,
					asked_at = $15, due_at = $16, askers = $17, answer = $18, answered_by = $19, answered_at = $20, expired_at = $21,
					updated_at = $22
				 WHERE question_id = $1 RETURNING question_id`,
				[
					row.question_id,
					row.fingerprint,
					row.project,
					row.graph_id,
					row.node_id,
					row.correlation_id,
					row.header,
					row.question,
					row.why,
					JSON.stringify(row.options),
					row.default_answer,
					row.blocking,
					row.severity,
					row.status,
					row.asked_at,
					row.due_at,
					JSON.stringify(row.askers),
					row.answer,
					row.answered_by,
					row.answered_at,
					row.expired_at,
					row.updated_at,
				],
			),
		);
		return rows.length > 0;
	}
}

const TEXT_ENCODER = new TextEncoder();

/**
 * Normalise one piece of shape text: trim, lowercase, collapse internal
 * whitespace runs to one space, strip trailing sentence punctuation.
 * Two asks that differ only in case, spacing or a final `.`/`?`/`!` are
 * the same shape.
 */
export function normaliseShapeText(text: string): string {
	return text.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.?!]+$/g, "").trim();
}

/**
 * The shape fingerprint of a question: the SHA-256 of the substrate-
 * canonical JSON of `{ header, question, options }` — header and
 * question normalised, `options` the sorted normalised option labels.
 * Project, graph, node, why-text, default and severity are NOT in the
 * shape: the same question asked by two projects, or at two severities,
 * is one operator item (the first ask's severity governs its clock).
 */
export function htilShapeFingerprint(input: { header: string; question: string; options?: readonly HtilOption[] }): string {
	const labels = (input.options ?? []).map((option) => normaliseShapeText(option.label)).sort();
	return contractArtefactDigest(
		canonicalContractJson({
			header: normaliseShapeText(input.header),
			options: labels,
			question: normaliseShapeText(input.question),
		}),
	);
}

function badRequest(message: string): HtilBusError {
	return new HtilBusError("bad_request", message);
}

function requireName(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() === "") throw badRequest(`htil bus: ${field} must be a non-empty string`);
	return value;
}

// phase-F19:begin
/** The surface names a routing list carries: up to 8 distinct non-empty names of at most 64 characters. Absent is empty. */
function routeNames(value: unknown, field: string): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value) || value.length > 8) throw badRequest(`htil bus: ${field} must be a list of at most 8 surface names`);
	const out: string[] = [];
	for (const entry of value) {
		const name = requireName(entry, `${field}[]`).trim();
		if (name.length > 64) throw badRequest(`htil bus: ${field} names are at most 64 characters`);
		if (!out.includes(name)) out.push(name);
	}
	return out;
}
// phase-F19:end

// phase-F19:begin
/** The surfaces that may answer or escalate a routed question: those it was routed to, then those it was escalated to. */
export function routeMembers(item: Pick<HtilQuestionRow, "askers">): string[] {
	const route = item.askers[0]?.route;
	return route === undefined ? [] : [...route.route_to, ...route.escalated_to];
}

/** The next severity up: normal, high, critical; critical stays critical. */
export function nextSeverity(severity: HtilSeverity): HtilSeverity {
	return severity === "normal" ? "high" : "critical";
}
// phase-F19:end

function optionalName(value: unknown, field: string): string | null {
	if (value === undefined || value === null) return null;
	return requireName(value, field);
}

/** Refuse text the memory-governance redaction scan would alter, naming the firing rules — never the values. */
function assertCleanText(text: string, what: string): void {
	const scan = scanWorkbook(TEXT_ENCODER.encode(text));
	if (!scan.ok) {
		throw new HtilBusError(
			"redaction_refused",
			`htil bus: ${what} refused by the memory-governance redaction scan (${scan.rules.join(", ")}); ask with already-clean content`,
		);
	}
}

function parseInstant(value: unknown, field: string): number {
	if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
		throw badRequest(`htil bus: ${field} must be an ISO 8601 datetime`);
	}
	return Date.parse(value);
}

/** One open question in the queue model: the row, its SLA burn, and its computed expiry finding. */
export interface HtilQueueItem {
	question: HtilQuestionRow;
	/** The S7 burn for this question (gate `htil`); null only if the row's timing cannot be parsed. */
	burn: SlaBurnItem | null;
	/** `"overdue"` when the item is open and past its due — the computed expiry finding, sweep or no sweep. */
	expiry: "overdue" | null;
}

/** One expired question in the queue model: a finding with its age, never a silent drop. */
export interface HtilExpiredItem {
	question: HtilQuestionRow;
	/** Milliseconds between the due instant and the expiry (or `nowMs` when the flip has not been swept yet). */
	expiredAgeMs: number | null;
}

/**
 * The operator queue read model: open questions with their burn
 * (breached first, then approaching, then by due), expired questions as
 * findings, and the counts. Pure over the stored rows plus `nowMs`.
 */
export interface HtilQueue {
	items: HtilQueueItem[];
	expired: HtilExpiredItem[];
	counts: {
		open: number;
		healthy: number;
		approaching: number;
		breached: number;
		unknown: number;
		expired: number;
		answered: number;
	};
}

const BURN_ORDER: Record<string, number> = { breached: 0, approaching: 1, unknown: 2, healthy: 3, "not-due": 4 };

/**
 * The HTIL bus facade: question intake with shape-fingerprint dedup,
 * answers routed back as events, the SLA-burning queue model, and the
 * expiry sweep. Every refusal is a typed {@link HtilBusError}; every
 * successful lifecycle change reports a record to the emitter (when one
 * is wired).
 */
export class HtilBus {
	readonly #driver: HtilBusDriver;
	readonly #emit: HtilBusEmitter | undefined;
	readonly #now: () => Date;

	constructor(driver: HtilBusDriver, options: HtilBusOptions = {}) {
		this.#driver = driver;
		this.#emit = options.emit;
		this.#now = options.now ?? (() => new Date());
	}

	async #report(record: Omit<HtilBusRecord, "payload">, payloadExtra: Record<string, unknown>): Promise<void> {
		if (this.#emit === undefined) return;
		const payload: Record<string, unknown> = {
			action: record.action,
			question_id: record.question_id,
			fingerprint: record.fingerprint,
			project: record.project,
			graph_id: record.graph_id,
		};
		if (record.node_id !== null) payload["node_id"] = record.node_id;
		if (record.deduped !== undefined) payload["deduped"] = record.deduped;
		for (const [key, value] of Object.entries(payloadExtra)) payload[key] = value;
		const full: HtilBusRecord = { ...record, payload };
		await this.#emit(full);
	}

	/**
	 * Ask a question on the bus. A repeat ask of an OPEN item with the
	 * same shape attaches the asker and returns the existing item with
	 * `deduped: true` — the item's clock is the first ask's, unchanged.
	 * A caller-supplied `question_id` that already names a different
	 * shape is refused (`bad_request`): ids are not reusable across
	 * questions.
	 */
	async ask(input: HtilQuestionInput): Promise<{ item: HtilQuestionRow; deduped: boolean }> {
		const project = requireName(input?.project, "project");
		const graphId = requireName(input?.graph_id, "graph_id");
		const header = requireName(input?.header, "header");
		const question = requireName(input?.question, "question");
		const nodeId = optionalName(input?.node_id, "node_id");
		const correlationId = optionalName(input?.correlation_id, "correlation_id");
		const why = optionalName(input?.why, "why");
		const defaultAnswer = optionalName(input?.default, "default");
		const severity: HtilSeverity = input?.severity ?? "normal";
		if (!(HTIL_SEVERITIES as string[]).includes(severity)) {
			throw badRequest(`htil bus: severity must be one of ${HTIL_SEVERITIES.join(", ")}`);
		}
		const options: HtilOption[] = [];
		for (const option of input?.options ?? []) {
			const label = requireName(option?.label, "options[].label");
			const description = optionalName(option?.description, "options[].description");
			options.push(description === null ? { label } : { label, description });
		}
		const blocking = input?.blocking ?? true;
		if (typeof blocking !== "boolean") throw badRequest("htil bus: blocking must be a boolean");
		const askedAtMs = input?.asked_at !== undefined ? parseInstant(input.asked_at, "asked_at") : this.#now().getTime();
		const askedAt = new Date(askedAtMs).toISOString();
		// phase-F19:begin
		const routeTo = routeNames(input?.route_to, "route_to");
		// phase-F19:end

		assertCleanText(header, "the header");
		assertCleanText(question, "the question");
		if (why !== null) assertCleanText(why, "the why text");
		if (defaultAnswer !== null) assertCleanText(defaultAnswer, "the default answer");
		for (const option of options) {
			assertCleanText(option.label, "an option label");
			if (option.description !== undefined) assertCleanText(option.description, "an option description");
		}

		const fingerprint = htilShapeFingerprint({ header, question, options });
		const callerId = optionalName(input?.question_id, "question_id");
		if (callerId !== null) {
			const existing = await this.#driver.getQuestion(callerId);
			if (existing !== null && existing.fingerprint !== fingerprint) {
				throw badRequest(`htil bus: question_id ${callerId} already names a different question shape; ids are not reusable across questions`);
			}
			if (existing !== null && existing.status === "open") {
				return this.#attach(existing, { project, graph_id: graphId, node_id: nodeId, question_id: callerId, asked_at: askedAt });
			}
			if (existing !== null) {
				throw new HtilBusError("not_open", `htil bus: question ${callerId} is ${existing.status}; ask the shape again without reusing the id to open a new item`);
			}
		}

		const open = await this.#driver.findOpenByFingerprint(fingerprint);
		if (open !== null) {
			return this.#attach(open, {
				project,
				graph_id: graphId,
				node_id: nodeId,
				question_id: callerId ?? `htil-${fingerprint.slice(0, 12)}`,
				asked_at: askedAt,
			});
		}

		const questionId = callerId ?? (await this.#generateId(fingerprint));
		const nowIso = this.#now().toISOString();
		const row: HtilQuestionRow = {
			question_id: questionId,
			fingerprint,
			project,
			graph_id: graphId,
			node_id: nodeId,
			correlation_id: correlationId,
			header,
			question,
			why,
			options,
			default_answer: defaultAnswer,
			blocking,
			severity,
			status: "open",
			asked_at: askedAt,
			due_at: new Date(askedAtMs + HTIL_THRESHOLDS_MS[severity]).toISOString(),
			askers: [{ project, graph_id: graphId, node_id: nodeId, question_id: questionId, asked_at: askedAt, ...(routeTo.length === 0 ? {} : { route: { route_to: routeTo, escalated_to: [], level: 0, escalated_at: null, reason: null } }) }],
			answer: null,
			answered_by: null,
			answered_at: null,
			expired_at: null,
			created_at: nowIso,
			updated_at: nowIso,
		};
		const inserted = await this.#driver.insertQuestion(row);
		if (!inserted) {
			// A concurrent ask won the id; re-read and attach to the winner instead of failing the ask.
			const winner = await this.#driver.getQuestion(questionId);
			if (winner !== null && winner.fingerprint === fingerprint && winner.status === "open") {
				return this.#attach(winner, { project, graph_id: graphId, node_id: nodeId, question_id: questionId, asked_at: askedAt });
			}
			throw new HtilBusError("io", `htil bus: question ${questionId} could not be stored and no matching open item exists`);
		}
		await this.#report(
			{ action: HTIL_ASK_ACTION, kind: "note", question_id: questionId, fingerprint, project, graph_id: graphId, node_id: nodeId, deduped: false },
			{ severity, blocking },
		);
		return { item: row, deduped: false };
	}

	async #attach(item: HtilQuestionRow, asker: HtilAsker): Promise<{ item: HtilQuestionRow; deduped: boolean }> {
		const already = item.askers.some(
			(entry) => entry.project === asker.project && entry.graph_id === asker.graph_id && entry.question_id === asker.question_id,
		);
		if (!already) {
			item.askers = [...item.askers, asker];
			item.updated_at = this.#now().toISOString();
			await this.#driver.updateQuestion(item);
		}
		await this.#report(
			{
				action: HTIL_ASK_ACTION,
				kind: "note",
				question_id: item.question_id,
				fingerprint: item.fingerprint,
				project: asker.project,
				graph_id: asker.graph_id,
				node_id: asker.node_id,
				deduped: true,
			},
			{ severity: item.severity, blocking: item.blocking },
		);
		return { item, deduped: true };
	}

	async #generateId(fingerprint: string): Promise<string> {
		const base = `htil-${fingerprint.slice(0, 12)}`;
		if ((await this.#driver.getQuestion(base)) === null) return base;
		for (let n = 2; ; n++) {
			const candidate = `${base}-${n}`;
			if ((await this.#driver.getQuestion(candidate)) === null) return candidate;
		}
	}

	/** One question by id, or null. */
	async get(questionId: string): Promise<HtilQuestionRow | null> {
		return this.#driver.getQuestion(requireName(questionId, "question_id"));
	}

	/**
	 * Answer an open question. The answer is stored on the item and
	 * emitted as a `loop.htil.answer` event carrying the asking graph's
	 * ids and the answer text, so the graph resumes from the event.
	 * Answering an overdue-but-unswept item is allowed and recorded as
	 * answered; it is never retro-expired underneath the answer.
	 */
	async answer(input: HtilAnswerInput, options: { lock?: { isOperator: boolean } } = {}): Promise<HtilQuestionRow> {
		const questionId = requireName(input?.question_id, "question_id");
		const answer = requireName(input?.answer, "answer");
		const answeredBy = requireName(input?.answered_by, "answered_by");
		const answeredAtMs = input?.answered_at !== undefined ? parseInstant(input.answered_at, "answered_at") : this.#now().getTime();
		assertCleanText(answer, "the answer");
		const item = await this.#driver.getQuestion(questionId);
		if (item === null) throw new HtilBusError("not_found", `htil bus: no question with id ${questionId}`);
		if (item.status !== "open") throw new HtilBusError("not_open", `htil bus: question ${questionId} is ${item.status}; only an open question can be answered`);
		// phase-F19:begin
		// With routing on (`options.lock`) only an operator, or a surface the question was routed or escalated to, may answer it.
		if (options.lock !== undefined && !options.lock.isOperator && !routeMembers(item).includes(answeredBy)) {
			throw new HtilBusError("forbidden", `htil bus: question ${questionId} is routed; only an operator or a surface it was routed to may answer it`);
		}
		// phase-F19:end
		item.answer = answer;
		item.answered_by = answeredBy;
		item.answered_at = new Date(answeredAtMs).toISOString();
		item.status = "answered";
		item.updated_at = this.#now().toISOString();
		await this.#driver.updateQuestion(item);
		await this.#report(
			{
				action: HTIL_ANSWER_ACTION,
				kind: "note",
				question_id: item.question_id,
				fingerprint: item.fingerprint,
				project: item.project,
				graph_id: item.graph_id,
				node_id: item.node_id,
			},
			{ answer, answered_by: answeredBy },
		);
		return item;
	}

	/**
	 * The expiry sweep: flip every open question past its due to
	 * `expired`, emitting one `loop.htil.expired` warning per item.
	 * Idempotent — a second sweep flips nothing and emits nothing.
	 * Returns the flipped items.
	 */
	async expireOverdue(nowMs: number): Promise<HtilQuestionRow[]> {
		const rows = await this.#driver.listQuestions();
		const flipped: HtilQuestionRow[] = [];
		for (const row of rows) {
			if (row.status !== "open") continue;
			const dueMs = Date.parse(row.due_at);
			if (!Number.isFinite(dueMs) || nowMs <= dueMs) continue;
			row.status = "expired";
			row.expired_at = new Date(nowMs).toISOString();
			row.updated_at = this.#now().toISOString();
			await this.#driver.updateQuestion(row);
			flipped.push(row);
			await this.#report(
				{
					action: HTIL_EXPIRED_ACTION,
					kind: "warning",
					question_id: row.question_id,
					fingerprint: row.fingerprint,
					project: row.project,
					graph_id: row.graph_id,
					node_id: row.node_id,
				},
				{ severity: row.severity, due_at: row.due_at },
			);
		}
		return flipped;
	}

	// phase-F19:begin
	/**
	 * F19 (SPE-51527): escalates an open question one step. Severity rises (normal to high to critical; critical stays), the SLA clock
	 * restarts from now at the new severity's threshold, and `to` joins the surfaces allowed to answer. Allowed to an operator or a
	 * surface the question is already routed or escalated to. One `loop.htil.escalated` warning is emitted. Never answers the question
	 * and never applies its default.
	 */
	async escalate(input: { question_id: string; escalated_by: string; isOperator: boolean; to?: string[] | undefined; reason?: string | undefined }): Promise<HtilQuestionRow> {
		const questionId = requireName(input?.question_id, "question_id");
		const by = requireName(input?.escalated_by, "escalated_by");
		const to = routeNames(input?.to, "to");
		const reason = optionalName(input?.reason, "reason");
		if (reason !== null) assertCleanText(reason, "the reason");
		const item = await this.#driver.getQuestion(questionId);
		if (item === null) throw new HtilBusError("not_found", `htil bus: no question with id ${questionId}`);
		if (item.status !== "open") throw new HtilBusError("not_open", `htil bus: question ${questionId} is ${item.status}; only an open question can be escalated`);
		if (!input.isOperator && !routeMembers(item).includes(by)) {
			throw new HtilBusError("forbidden", `htil bus: question ${questionId} may be escalated by an operator or a surface it was routed to`);
		}
		await this.#escalateRow(item, { by, to, reason, nowMs: this.#now().getTime() });
		return item;
	}

	async #escalateRow(item: HtilQuestionRow, step: { by: string; to: string[]; reason: string | null; nowMs: number }): Promise<void> {
		const from = item.severity;
		const next = nextSeverity(from);
		const first = item.askers[0];
		const route: HtilRoute = first?.route ?? { route_to: [], escalated_to: [], level: 0, escalated_at: null, reason: null };
		const escalatedTo = [...route.escalated_to];
		for (const name of step.to) if (!escalatedTo.includes(name)) escalatedTo.push(name);
		const escalatedAt = new Date(step.nowMs).toISOString();
		const updated: HtilRoute = { route_to: route.route_to, escalated_to: escalatedTo, level: route.level + 1, escalated_at: escalatedAt, reason: step.reason };
		if (first !== undefined) item.askers = [{ ...first, route: updated }, ...item.askers.slice(1)];
		item.severity = next;
		item.due_at = new Date(step.nowMs + HTIL_THRESHOLDS_MS[next]).toISOString();
		item.updated_at = this.#now().toISOString();
		await this.#driver.updateQuestion(item);
		await this.#report(
			{ action: HTIL_ESCALATED_ACTION, kind: "warning", question_id: item.question_id, fingerprint: item.fingerprint, project: item.project, graph_id: item.graph_id, node_id: item.node_id },
			{ from_severity: from, to_severity: next, level: updated.level, escalated_by: step.by, escalated_to: escalatedTo, due_at: item.due_at, ...(step.reason === null ? {} : { reason: step.reason }) },
		);
	}

	/**
	 * F19: the escalating sweep. Every open question past its due is escalated one step (its clock restarts, so a second sweep in the same
	 * window flips nothing), except one already critical, which is flipped to `expired` as `expireOverdue` does. It never applies
	 * a question's default answer. Returns what changed.
	 */
	async sweepEscalating(nowMs: number): Promise<{ escalated: HtilQuestionRow[]; expired: HtilQuestionRow[] }> {
		const escalated: HtilQuestionRow[] = [];
		const critical: HtilQuestionRow[] = [];
		for (const row of await this.#driver.listQuestions()) {
			if (row.status !== "open") continue;
			const dueMs = Date.parse(row.due_at);
			if (!Number.isFinite(dueMs) || nowMs <= dueMs) continue;
			if (row.severity === "critical") {
				critical.push(row);
				continue;
			}
			await this.#escalateRow(row, { by: "htil-sweep", to: [], reason: "the SLA was breached", nowMs });
			escalated.push(row);
		}
		const expired = critical.length === 0 ? [] : await this.expireOverdue(nowMs);
		return { escalated, expired };
	}
	// phase-F19:end

	/**
	 * The operator queue at `nowMs`: open questions with their S7 burn,
	 * expired questions as findings. An optional `project` filter keeps
	 * items whose first asker — or any attached asker — is that project.
	 */
	/** J5 (F30): the answered questions, newest answer first: the rulings the gate fabric consults as precedent. */
	async answered(): Promise<HtilQuestionRow[]> {
		const rows = await this.#driver.listQuestions();
		return rows.filter((row) => row.status === "answered" && row.answer !== null).sort((a, b) => (b.answered_at ?? "").localeCompare(a.answered_at ?? ""));
	}

	async queue(nowMs: number, filter?: { project?: string }): Promise<HtilQueue> {
		const rows = await this.#driver.listQuestions();
		const matches = (row: HtilQuestionRow): boolean =>
			filter?.project === undefined || row.askers.some((asker) => asker.project === filter.project);
		const open = rows.filter((row) => row.status === "open" && matches(row));
		const burn = computeSlaBurn(
			open.map((row) => ({
				node_id: row.question_id,
				gate: HTIL_GATE,
				severity: row.severity,
				dueState: row.severity,
				gateEnteredAtMs: Number.isFinite(Date.parse(row.asked_at)) ? Date.parse(row.asked_at) : null,
			})),
			nowMs,
		);
		const burnById = new Map(burn.items.map((item) => [item.node_id, item]));
		const items: HtilQueueItem[] = open.map((row) => {
			const itemBurn = burnById.get(row.question_id) ?? null;
			const dueMs = Date.parse(row.due_at);
			return {
				question: row,
				burn: itemBurn,
				expiry: Number.isFinite(dueMs) && nowMs > dueMs ? ("overdue" as const) : null,
			};
		});
		items.sort((a, b) => {
			const orderA = BURN_ORDER[a.burn?.status ?? "unknown"] ?? 2;
			const orderB = BURN_ORDER[b.burn?.status ?? "unknown"] ?? 2;
			if (orderA !== orderB) return orderA - orderB;
			return a.question.due_at.localeCompare(b.question.due_at) || a.question.question_id.localeCompare(b.question.question_id);
		});
		const expired: HtilExpiredItem[] = rows
			.filter((row) => row.status === "expired" && matches(row))
			.map((row) => {
				const dueMs = Date.parse(row.due_at);
				const endMs = row.expired_at !== null && Number.isFinite(Date.parse(row.expired_at)) ? Date.parse(row.expired_at) : nowMs;
				return { question: row, expiredAgeMs: Number.isFinite(dueMs) ? Math.max(0, endMs - dueMs) : null };
			})
			.sort((a, b) => a.question.due_at.localeCompare(b.question.due_at) || a.question.question_id.localeCompare(b.question.question_id));
		return {
			items,
			expired,
			counts: {
				open: open.length,
				healthy: burn.counts.healthy,
				approaching: burn.counts.approaching,
				breached: burn.counts.breached,
				unknown: burn.counts.unknown,
				expired: expired.length,
				answered: rows.filter((row) => row.status === "answered" && matches(row)).length,
			},
		};
	}
}
