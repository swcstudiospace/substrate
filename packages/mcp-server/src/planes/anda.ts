/**
 * The Cognitive Nexus (Anda Brain) plane client (SPE-45774).
 *
 * Transport is the canonical KIP 2.0 wire, verified against the pinned Nexus server itself (2026-12-08):
 * `POST /kip` carries a JSON-RPC `execute_kip` whose `params` is the KIP request envelope — `kip: "2.0"`,
 * the Space named at envelope level, an `execution` block (mode, and the idempotency key for a write), and
 * `operations[]`, each one command with its declared language (KQL reads, KML mutates, META introspects).
 * The response body is the bare KIP response — `{ status, results[] }`, one result per operation, each with
 * its own status, JSON result, error object and commit receipt — whatever the HTTP status (200 succeeded,
 * 207 partial, 400 failed, 404 a missing Space or element). `GET /` answers `{ name, version }` for health;
 * the space count comes from a `LIST SPACES` envelope call. That is the whole surface this client speaks.
 * Live Brain REST parity is an operator-gated probe, not something this module assumes: nothing here calls
 * a REST memory route.
 *
 * What the pinned Nexus does not offer, this client does not invent:
 * - Settlement counts are Brain-side. `maintain` is the settlement *read*: it executes `DESCRIBE PRIMER`
 *   and maps the four counts when a primer ever prints them; the pinned primer carries none of them, so
 *   against it `maintain` answers `bad-response` — the counts are never zero-filled guesses (Wave C / F4
 *   names the Brain-side settlement surface that closes this).
 * - There is no read by client key. `exactRead` (MF16, off unless configured) is a point read by element
 *   id, `FIND` with an `{id}` matcher under `EVIDENCE` or `CONCEPT` as the id's kind tag says; checked
 *   against the pinned server (0.14.2), where a missing or purged element is an empty result.
 * - There is no whole-space export. `exportDigest` attempts the only export there is (`EXPORT CAPSULE`,
 *   which is proposition-scoped) and answers `bad-response`: a capsule is not the space digest the port
 *   promises, and a refusal is mapped, never papered over (Wave D / F10 names this gap).
 * - Evidence is never rewritten: `revise` against an evidence element is refused by the Nexus
 *   (`EvidenceCorrectionRequired`) and maps to `bad-response`; revising a concept sets its `text`
 *   attribute via `UPDATE … SET ATTRIBUTES`.
 * - A named Space must already exist — spaces are host-provisioned (tools/anda-provision), never created
 *   by a request. A missing Space answers `space-refused`; a missing element inside `forget` is a settled
 *   `{ forgotten: false }`, and inside any other method a `bad-response`.
 *
 * Every method implements {@link NexusPort} and never rejects. With no configuration every call answers
 * `not-configured` and sends nothing. Interpolated text is escaped (backslash, double quote, CR, LF)
 * before it can reach a command. The API key, when configured, rides only as `Authorization: Bearer`; it
 * is never logged, returned, or part of a result.
 */
import { BreakerOpenError, type PlaneFetch } from "@substrate/observability";
import { OPERATION_STATES, transitionNexus, transitionOperation, type NexusState, type OperationEvent, type OperationState } from "../anda/fsm.ts";
import {
	SETTLEMENT_SCOPES,
	type AttentionItem,
	type ExactAssertion,
	type ForgetInput,
	type ForgetOutput,
	type NexusHealth,
	type NexusPort,
	type NexusReason,
	type NexusResult,
	type ObserveInput,
	type ObserveReceipt,
	type RecallHit,
	type RecallInput,
	type RecallOutput,
	type ReviseInput,
	type SettlementReport,
	type SettlementScope,
} from "../anda/port.ts";
import type {
	KipErrorObject,
	KipExecuteRequest,
	KipLanguage,
	KipOperation,
	KipOperationResult,
	KipRequestEnvelope,
	KipResponse,
} from "./anda-types.generated.ts";

/** Where the nexus is and how calls to it are bounded. */
export interface AndaClientConfig {
	url: string;
	apiKey?: string;
	timeoutMs: number;
	/** `SUBSTRATE_ANDA_EXACT_READ`: absent or false, `exactRead` answers `not-configured` and sends nothing. */
	exactRead?: boolean;
	/**
	 * FR-31b write attribution: when set, the client reports every settled write attempt (observe, revise,
	 * forget (not a dry run), maintain, and every executeKip that is not a known read ({@link kipReadOnly})) to this hook after it settles, including one that threw (reported with
	 * the thrown cause's closed reason before the throw propagates). The hook is observational only: it is
	 * called synchronously with the settled facts and its exceptions are swallowed, so journaling can
	 * never change a write's outcome. Absent, nothing is reported.
	 */
	onWrite?: (event: AndaWriteEvent) => void;
}

/** One settled Nexus write attempt, as the client reports it to the FR-31b attribution hook. */
export interface AndaWriteEvent {
	method: "observe" | "revise" | "forget" | "maintain" | "executeKip";
	space: string;
	/** The observe input's actor; null for the methods whose inputs carry none. */
	actor: string | null;
	/** The idempotency key the write carried; null where the method has none. */
	idempotencyKey: string | null;
	/** The KIP verb ({@link kipVerb}) for `executeKip`, null when the command's verb cannot be read; null for the other methods. */
	verb: string | null;
	/** For `executeKip`, whether the command names a {@link KIP_WRITE_VERBS} verb as a bare word ({@link kipNamesWriteVerb}), whatever its leading verb; false for the other methods. */
	namesWriteVerb: boolean;
	/** `ok`, or the nexus's closed refusal reason (a thrown attempt carries its cause's closed reason). */
	outcome: string;
	/** The nexus receipt id an observe issued; null otherwise. */
	receiptId: string | null;
}

/** KIP verbs that mutate a space: an `executeKip` event with one of these is a write; any other reported verb is unclassified. */
export const KIP_WRITE_VERBS: ReadonlySet<string> = new Set(["UPSERT", "UPDATE", "DELETE", "DROP", "CREATE", "INSERT"]);

/** KIP verbs that never mutate a space (KQL's FIND and the META verbs): a command led by one is a read unless it also names a {@link KIP_WRITE_VERBS} verb ({@link kipReadOnly}). */
export const KIP_READ_VERBS: ReadonlySet<string> = new Set(["FIND", "DESCRIBE", "LIST", "SEARCH", "VERIFY", "VALIDATE", "PREVIEW", "HISTORY", "CHANGES", "EXPORT"]);

/**
 * One lexical token of a raw KIP command, in order: a string literal, a comment, an identifier led by a
 * `?`/`$` sigil or a `.` (a variable or an attribute path), a bare word, or any other single character.
 * An unterminated string or block comment matches none of the first alternatives, so its opener is
 * consumed alone and the rest of the command is still read as code.
 */
const KIP_TOKEN = /"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[?$.]?\w+|[\s\S]/g;

/**
 * Whether one raw command names a {@link KIP_WRITE_VERBS} verb as a bare word anywhere in it, so a
 * read-led command carrying a write statement still counts as a write. Words inside string literals
 * and comments, and variables or attribute names that merely spell a verb (`?drop`, `.delete`), are
 * not verbs and do not count.
 */
export function kipNamesWriteVerb(command: string): boolean {
	for (const [token] of command.matchAll(KIP_TOKEN)) if (KIP_WRITE_VERBS.has(token.toUpperCase())) return true;
	return false;
}

/**
 * Whether one raw command is a known read: its leading {@link kipVerb} is a {@link KIP_READ_VERBS} verb
 * and no {@link KIP_WRITE_VERBS} verb appears as a bare word anywhere in it ({@link kipNamesWriteVerb}),
 * so a later mutating statement carried in the same command string is never classified as a read.
 */
export function kipReadOnly(command: string, verb: string | null): boolean {
	return verb !== null && KIP_READ_VERBS.has(verb) && !kipNamesWriteVerb(command);
}

/**
 * The leading verb of one raw KIP command, uppercased: the first alphabetic run after any leading
 * whitespace, `//` line comments and `/* … *\/` block comments, so `UPSERT{ … }` or `DELETE(…)`
 * without a space still classifies. Null when no verb can be read (an unterminated comment, or a
 * prefix this reader does not know) — callers treat that as possibly mutating, never as a read.
 */
export function kipVerb(command: string): string | null {
	let at = 0;
	for (;;) {
		while (at < command.length && /\s/.test(command.charAt(at))) at += 1;
		if (command.startsWith("//", at)) {
			const end = command.indexOf("\n", at);
			if (end === -1) return null;
			at = end + 1;
		} else if (command.startsWith("/*", at)) {
			const end = command.indexOf("*/", at + 2);
			if (end === -1) return null;
			at = end + 2;
		} else break;
	}
	const word = /[A-Za-z]+/y;
	word.lastIndex = at;
	return word.exec(command)?.[0].toUpperCase() ?? null;
}

/** What the client has seen, for status surfaces. Names and numbers only. `operations` counts terminal
 * operation-machine outcomes (accepted transitions only) by the closed `OperationState` vocabulary:
 * the map is bounded to the terminal states and never grows a new key. */
export interface AndaSnapshot {
	version: string | null;
	lastLatencyMs: number | null;
	lifecycle: NexusState;
	operations: { [state: string]: number };
}

/** The bounded operation label for one Anda request: a fixed table, never the path itself. */
export function andaOp(input: string | URL | Request): string;
export function andaOp(method: string, url: string): string;
export function andaOp(inputOrMethod: string | URL | Request, url?: string): string {
	const raw = url ?? (typeof inputOrMethod === "string" ? inputOrMethod : inputOrMethod instanceof URL ? inputOrMethod.toString() : inputOrMethod.url);
	const path = raw.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/\?.*$/, "");
	return path.endsWith("/kip") ? "kip" : "health";
}

/** Longest observation text sent, in UTF-16 code units; longer is `input-refused`. */
export const MAX_ANDA_TEXT_CHARS = 20_000;
/** Longest recall / probe query sent; longer is `input-refused`. */
export const MAX_ANDA_QUERY_CHARS = 2_000;
/** Longest single KIP command sent, measured after construction; longer is `input-refused`. */
export const MAX_ANDA_COMMAND_CHARS = 8_000;

/** The element ids `exactRead` can read: a kind tag (`C` concept, `E` evidence), a hyphen, a sequence. */
const READABLE_ID_PATTERN = /^([CE])-[0-9]+$/;

/** What a space name may look like on this transport: lowercase slug with dashes or underscores, 1–80 chars. */
const SPACE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;

type Sent = { ok: true; body: unknown; latencyMs: number } | { ok: false; reason: NexusReason };
type KipSent = { ok: true; response: KipResponse } | { ok: false; reason: NexusReason };

function errorName(cause: unknown): string {
	return cause instanceof Error ? cause.name : "";
}

function isTimeout(cause: unknown): boolean {
	const name = errorName(cause);
	return name === "TimeoutError" || name === "AbortError";
}

function isBreakerOpen(cause: unknown): boolean {
	return cause instanceof BreakerOpenError || errorName(cause) === "BreakerOpenError";
}

/** The closed reason for a thrown cause: the breaker's refusal and a timeout keep their names, the rest is `unavailable`. */
function classify(cause: unknown): NexusReason {
	if (isBreakerOpen(cause)) return "breaker-open";
	if (isTimeout(cause)) return "timeout";
	return "unavailable";
}

/** Escape one interpolated value for a quoted KIP field: backslash first, then quote, CR and LF. */
function escapeField(text: string): string {
	return text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

function validSpace(space: unknown): space is string {
	return typeof space === "string" && SPACE_PATTERN.test(space);
}

function nonEmpty(text: unknown): text is string {
	return typeof text === "string" && text.trim() !== "";
}

function validLimit(limit: number | undefined): boolean {
	return limit === undefined || (Number.isInteger(limit) && limit > 0);
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
	const value = record[key];
	return typeof value === "string" && value !== "" ? value : null;
}

function numberField(record: Record<string, unknown>, key: string): number | null {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Whether a parsed body is the bare KIP response: a string `status` over a `results` array. */
function isKipResponse(body: unknown): body is KipResponse {
	const record = asRecord(body);
	return record !== null && typeof record.status === "string" && Array.isArray(record.results);
}

/**
 * The closed reason for one KIP error object. A missing MemorySpace is the caller's space being refused;
 * every other engine refusal is a `bad-response` — the closed reason set has no finer word for it, and the
 * engine's own code stays on the wire log, never in a result.
 */
function mapError(error: KipErrorObject | undefined): NexusReason {
	if (
		error?.code === "NotFoundOrNotVisible" &&
		typeof error.message === "string" &&
		error.message.startsWith("MemorySpace")
	) {
		return "space-refused";
	}
	return "bad-response";
}

/** The failure one operation result carries, or null when the operation settled (succeeded, or a dry run's `no_effect`). */
function opFailure(op: KipOperationResult): NexusReason | null {
	if (op.status === "succeeded" || op.status === "no_effect") return null;
	return mapError(op.error);
}

/** The first failure across a batch's results, or null when every operation settled. */
function firstFailure(results: KipOperationResult[]): NexusReason | null {
	for (const op of results) {
		const failure = opFailure(op);
		if (failure !== null) return failure;
	}
	return null;
}

/** The declared language for one raw command, from its leading verb; the parsed command stays authoritative server-side. */
function languageFor(command: string): KipLanguage {
	const verb = (/^\s*([A-Za-z]+)/.exec(command)?.[1] ?? "").toUpperCase();
	if (verb === "FIND") return "KQL";
	if (verb !== "" && KIP_READ_VERBS.has(verb)) return "META";
	return "KML";
}

/** The `changes` list of a write result: the elements one operation created, updated or purged. */
function changesOf(op: KipOperationResult): Record<string, unknown>[] | null {
	const result = asRecord(op.result);
	if (result === null || !Array.isArray(result.changes)) return null;
	const changes: Record<string, unknown>[] = [];
	for (const change of result.changes) {
		const record = asRecord(change);
		if (record === null) return null;
		changes.push(record);
	}
	return changes;
}

/**
 * The operation-machine event one settled KIP operation lands on: a failure fails (a timeout stays a
 * timeout), a dry run's `no_effect` and an empty result settle as `no_results`, a settled operation in a
 * partial batch degrades, and anything else succeeds. Pure; counting lives in the client.
 */
function operationEventFor(op: KipOperationResult, batchStatus: string): OperationEvent {
	const failure = opFailure(op);
	if (failure !== null) return failure === "timeout" ? "timeout" : "fail";
	if (op.status === "no_effect") return "no_results";
	if (Array.isArray(op.result) && op.result.length === 0) return "no_results";
	const record = asRecord(op.result);
	if (record !== null && Array.isArray(record.hits) && record.hits.length === 0) return "no_results";
	if (batchStatus === "partial") return "degrade";
	return "succeed";
}

/**
 * The client. With no config every call answers `not-configured` and sends nothing. Never rejects.
 */
export function createAndaClient(
	config: AndaClientConfig | null,
	deps: { fetch: PlaneFetch },
): NexusPort & { snapshot(): AndaSnapshot } {
	const fetchImpl = deps.fetch;
	let version: string | null = null;
	let lastLatencyMs: number | null = null;
	let lifecycle: NexusState =
		config === null ? "unconfigured" : transitionNexus("unconfigured", "configure").state;
	let nextId = 1;
	// Terminal operation outcomes, counted only on accepted operation-machine transitions. The map is
	// bounded by construction to the closed OPERATION_STATES terminal subset (idle/loading never count,
	// so no new key can ever appear and the map cannot grow without bound).
	const operationCounts: { [state: string]: number } = {};
	for (const state of OPERATION_STATES) {
		if (state !== "idle" && state !== "loading") operationCounts[state] = 0;
	}
	const operationTerminalStates: readonly OperationState[] = OPERATION_STATES.filter((state) => state !== "idle" && state !== "loading");

	/** Count one operation's terminal outcome: idle --start--> loading --event--> terminal, accepted steps only. */
	function recordOperation(event: OperationEvent): void {
		const started = transitionOperation("idle", "start");
		if (!started.accepted) return;
		const landed = transitionOperation(started.state, event);
		if (!landed.accepted) return;
		if (!operationTerminalStates.includes(landed.state)) return;
		operationCounts[landed.state] = (operationCounts[landed.state] ?? 0) + 1;
	}

	/** Count an envelope-level failure once per operation it carried (none of them settled). */
	function recordOperationFailure(event: "fail" | "timeout", count: number): void {
		for (let index = 0; index !== count; index++) recordOperation(event);
	}

	/** The configured base as a directory URL, so `new URL(path, base)` keeps any base path; null when unusable. */
	const base = ((): string | null => {
		if (config === null) return null;
		try {
			const url = new URL(config.url);
			return url.href.endsWith("/") ? url.href : `${url.href}/`;
		} catch {
			return null;
		}
	})();

	function effectiveTimeout(timeoutMs: number | undefined): number {
		const cap = config?.timeoutMs ?? 0;
		const asked = timeoutMs === undefined || !Number.isFinite(timeoutMs) ? cap : Math.min(timeoutMs, cap);
		return Math.max(0, asked);
	}

	/**
	 * Fold one health outcome into the lifecycle. From `connecting` an ok health read is the connect succeeding
	 * (`connect_ok`, then `probe_partial` may still degrade it); from `failed` a later ok read reconfigures first.
	 */
	function applyHealth(event: "probe_ok" | "probe_partial" | "probe_failed"): void {
		if (event === "probe_failed") {
			lifecycle =
				lifecycle === "connecting"
					? transitionNexus(lifecycle, "connect_failed").state
					: transitionNexus(lifecycle, "probe_failed").state;
			return;
		}
		if (lifecycle === "failed") lifecycle = transitionNexus(lifecycle, "configure").state;
		if (lifecycle === "connecting") lifecycle = transitionNexus(lifecycle, "connect_ok").state;
		lifecycle = transitionNexus(lifecycle, event).state;
	}

	/** One bounded GET, one attempt; the health read only. A 5xx answers `unavailable` at once. */
	async function send(path: string, timeoutMs: number | undefined): Promise<Sent> {
		if (config === null) return { ok: false, reason: "not-configured" };
		if (base === null) return { ok: false, reason: "unavailable" };
		const headers: Record<string, string> = { accept: "application/json" };
		if (config.apiKey !== undefined) headers.authorization = `Bearer ${config.apiKey}`;
		const started = performance.now();
		let response: Response;
		try {
			response = await fetchImpl(new URL(path, base).toString(), {
				method: "GET",
				headers,
				signal: AbortSignal.timeout(effectiveTimeout(timeoutMs)),
			});
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
		const status = response.status;
		if (status >= 200 && status < 300) {
			try {
				const parsed: unknown = await response.json();
				const latencyMs = Math.max(0, Math.round(performance.now() - started));
				lastLatencyMs = latencyMs;
				return { ok: true, body: parsed, latencyMs };
			} catch (cause) {
				return { ok: false, reason: isTimeout(cause) ? "timeout" : "bad-response" };
			}
		}
		if (status === 413 || status === 422) return { ok: false, reason: "input-refused" };
		if (status === 429 || status >= 500) return { ok: false, reason: "unavailable" };
		return { ok: false, reason: status === 400 ? "bad-response" : "unavailable" };
	}

	/**
	 * One envelope POST, one attempt: KIP writes are not retried blind. The KIP response body is parsed on
	 * every HTTP status — a failed execution (400), a partial batch (207) and a missing Space or element
	 * (404) all carry one — and only a body that is not a KIP response falls back to status mapping.
	 */
	async function sendKip(request: KipExecuteRequest, timeoutMs: number | undefined): Promise<KipSent> {
		if (config === null) return { ok: false, reason: "not-configured" };
		if (base === null) return { ok: false, reason: "unavailable" };
		const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
		if (config.apiKey !== undefined) headers.authorization = `Bearer ${config.apiKey}`;
		const started = performance.now();
		let response: Response;
		try {
			response = await fetchImpl(new URL("kip", base).toString(), {
				method: "POST",
				headers,
				body: JSON.stringify(request),
				signal: AbortSignal.timeout(effectiveTimeout(timeoutMs)),
			});
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
		let parsed: unknown;
		try {
			parsed = await response.json();
		} catch (cause) {
			if (isTimeout(cause)) return { ok: false, reason: "timeout" };
			return { ok: false, reason: response.status === 429 || response.status >= 500 ? "unavailable" : "bad-response" };
		}
		lastLatencyMs = Math.max(0, Math.round(performance.now() - started));
		if (isKipResponse(parsed)) return { ok: true, response: parsed };
		if (response.status === 413) return { ok: false, reason: "input-refused" };
		if (response.status === 429 || response.status >= 500) return { ok: false, reason: "unavailable" };
		return { ok: false, reason: "bad-response" };
	}

	interface ExecuteOptions {
		idempotencyKey?: string;
		actor?: string;
		dryRun?: boolean;
		timeoutMs?: number;
	}

	/**
	 * Run one batch of operations in one envelope against `space` (null: no Space named, the server's
	 * default context — `LIST SPACES` is the one such call). The envelope's execution key is the write's
	 * idempotency key, and the actor rides as the envelope's audit `context.client`. Transport and
	 * envelope-level failures answer here; per-operation failures are the caller's to read.
	 */
	async function executeOps(
		space: string | null,
		operations: KipOperation[],
		opts: ExecuteOptions = {},
	): Promise<NexusResult<KipOperationResult[]>> {
		if (config === null) return { ok: false, reason: "not-configured" };
		if (space !== null && !validSpace(space)) return { ok: false, reason: "space-refused" };
		for (const op of operations) {
			if (op.command.length > MAX_ANDA_COMMAND_CHARS) return { ok: false, reason: "input-refused" };
		}
		const envelope: KipRequestEnvelope = {
			kip: "2.0",
			...(space === null ? {} : { space: { id: space } }),
			execution: {
				mode: "independent",
				...(opts.idempotencyKey === undefined ? {} : { idempotency_key: opts.idempotencyKey }),
			},
			operations,
			...(opts.actor === undefined ? {} : { context: { client: opts.actor } }),
			...(opts.dryRun === true ? { options: { dry_run: true } } : {}),
		};
		const request: KipExecuteRequest = { jsonrpc: "2.0", id: nextId, method: "execute_kip", params: envelope };
		nextId += 1;
		const sent = await sendKip(request, opts.timeoutMs);
		if (!sent.ok) {
			recordOperationFailure(sent.reason === "timeout" ? "timeout" : "fail", operations.length);
			return sent;
		}
		const { response } = sent;
		if (response.results.length === 0 && response.error !== undefined) {
			recordOperationFailure("fail", operations.length);
			return { ok: false, reason: mapError(response.error) };
		}
		if (response.status === "outcome_unknown") {
			recordOperationFailure("fail", operations.length);
			return { ok: false, reason: "bad-response" };
		}
		for (const op of response.results) recordOperation(operationEventFor(op, response.status));
		return { ok: true, value: response.results };
	}

	/** The hits of one SEARCH result, strictly read: a result without a `hits` array is not a search answer. */
	function searchHits(op: KipOperationResult): Record<string, unknown>[] | null {
		const result = asRecord(op.result);
		if (result === null || !Array.isArray(result.hits)) return null;
		const hits: Record<string, unknown>[] = [];
		for (const hit of result.hits) {
			const record = asRecord(hit);
			if (record === null) return null;
			hits.push(record);
		}
		return hits;
	}

	/**
	 * One SEARCH hit as a recall hit. The text is the element's own words — an evidence payload, else a
	 * concept's `text` or `summary` attribute, else the search snippet; the concept is the element's name
	 * when it has one, else its id. Provenance is the transaction that formed the element; the Nexus names
	 * no actor on a hit, so actor stays null.
	 */
	function toRecallHit(hit: Record<string, unknown>): RecallHit | null {
		const element = asRecord(hit.element) ?? {};
		const attributes = asRecord(element.attributes) ?? {};
		const payload = asRecord(element.payload) ?? {};
		const system = asRecord(element._system) ?? {};
		const id = stringField(hit, "id") ?? stringField(element, "id");
		const name = stringField(element, "name");
		const text =
			stringField(payload, "inline") ??
			stringField(attributes, "text") ??
			stringField(attributes, "summary") ??
			stringField(hit, "snippet") ??
			name;
		if (id === null || text === null) return null;
		return {
			concept: name ?? id,
			text,
			score: numberField(hit, "score") ?? 0,
			actor: null,
			provenance: stringField(system, "created_tx"),
		};
	}

	async function health(timeoutMs?: number): Promise<NexusResult<NexusHealth>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			const sent = await send(".", timeoutMs);
			if (!sent.ok) {
				applyHealth("probe_failed");
				return sent;
			}
			if (sent.body === null || typeof sent.body !== "object" || Array.isArray(sent.body)) {
				applyHealth("probe_failed");
				return { ok: false, reason: "bad-response" };
			}
			const namedVersion: unknown = Reflect.get(sent.body, "version");
			const healthVersion = typeof namedVersion === "string" && namedVersion !== "" ? namedVersion : null;
			version = healthVersion;
			// `GET /` names no spaces; the count is a `LIST SPACES` envelope call, best-effort: the read
			// failing degrades the probe to partial, it does not fail a health the server itself answered.
			let spaces: number | null = null;
			const listed = await executeOps(null, [{ language: "META", command: "LIST SPACES" }], {
				...(timeoutMs === undefined ? {} : { timeoutMs }),
			});
			if (listed.ok) {
				const op = listed.value[0];
				if (op !== undefined && opFailure(op) === null) {
					const result = op.result;
					if (Array.isArray(result)) spaces = result.length;
					else {
						const wrapped = asRecord(result);
						if (wrapped !== null && Array.isArray(wrapped.spaces)) spaces = wrapped.spaces.length;
					}
				}
			}
			applyHealth(spaces === null ? "probe_partial" : "probe_ok");
			return { ok: true, value: { version: healthVersion, spaces, latencyMs: sent.latencyMs } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function executeKip(space: string, command: string, timeoutMs?: number): Promise<NexusResult<string>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(command)) return { ok: false, reason: "input-refused" };
			const language = languageFor(command);
			const sent = await executeOps(space, [{ language, command }], {
				...(timeoutMs === undefined ? {} : { timeoutMs }),
			});
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) return { ok: false, reason: failure };
			if (typeof op.result === "string") return { ok: true, value: op.result };
			if (op.result !== undefined && op.result !== null) return { ok: true, value: JSON.stringify(op.result) };
			if (op.receipt !== undefined) return { ok: true, value: JSON.stringify(op.receipt) };
			return { ok: false, reason: "bad-response" };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function observe(input: ObserveInput): Promise<NexusResult<ObserveReceipt>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(input.space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(input.idempotencyKey) || !nonEmpty(input.actor)) return { ok: false, reason: "input-refused" };
			if (typeof input.text !== "string" || input.text === "" || input.text.length > MAX_ANDA_TEXT_CHARS) {
				return { ok: false, reason: "input-refused" };
			}
			// An observation lands as Evidence: the caller's key is both the evidence's CLIENT KEY and the
			// envelope's idempotency key, so a replay answers the original receipt instead of forming twice.
			const command = `CREATE EVIDENCE ?e { CLIENT KEY "${escapeField(input.idempotencyKey)}" SET FIELDS { evidence_class: "observation", payload: "${escapeField(input.text)}" } }`;
			const sent = await executeOps(input.space, [{ language: "KML", command }], {
				idempotencyKey: input.idempotencyKey,
				actor: input.actor,
			});
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) return { ok: false, reason: failure };
			const receiptId = op.receipt?.tx_id;
			if (receiptId === undefined || receiptId === "") return { ok: false, reason: "bad-response" };
			const changes = changesOf(op);
			const formed =
				changes !== null
					? changes.filter((change) => change.op === "create").length
					: (op.receipt?.change_summary?.by_op.create ?? null);
			if (formed === null) return { ok: false, reason: "bad-response" };
			return { ok: true, value: { receiptId, formed } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function recall(input: RecallInput): Promise<NexusResult<RecallOutput>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(input.space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(input.query) || input.query.length > MAX_ANDA_QUERY_CHARS || !validLimit(input.limit)) {
				return { ok: false, reason: "input-refused" };
			}
			// `tokenBudget` has no spelling in a KIP search; the nexus default applies. Recall reads both
			// searchable kinds in one envelope: concepts and evidence, merged by the Nexus's own score.
			const limitClause = input.limit === undefined ? "" : ` LIMIT ${input.limit}`;
			const query = escapeField(input.query);
			const sent = await executeOps(input.space, [
				{ language: "META", command: `SEARCH CONCEPT "${query}"${limitClause}` },
				{ language: "META", command: `SEARCH EVIDENCE "${query}"${limitClause}` },
			]);
			if (!sent.ok) return sent;
			const failure = firstFailure(sent.value);
			if (failure !== null) return { ok: false, reason: failure };
			const hits: RecallHit[] = [];
			for (const op of sent.value) {
				const raw = searchHits(op);
				if (raw === null) return { ok: false, reason: "bad-response" };
				for (const hit of raw) {
					const mapped = toRecallHit(hit);
					if (mapped === null) return { ok: false, reason: "bad-response" };
					hits.push(mapped);
				}
			}
			hits.sort((a, b) => b.score - a.score);
			return { ok: true, value: { hits: input.limit === undefined ? hits : hits.slice(0, input.limit), briefing: null } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function revise(input: ReviseInput): Promise<NexusResult<{ revised: boolean }>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(input.space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(input.assertionId) || !nonEmpty(input.idempotencyKey)) return { ok: false, reason: "input-refused" };
			if (typeof input.text !== "string" || input.text === "" || input.text.length > MAX_ANDA_TEXT_CHARS) {
				return { ok: false, reason: "input-refused" };
			}
			// The correction sets the element's `text` attribute under the envelope's idempotency key, so a
			// replay revises once. The Nexus refuses this against evidence (it is corrected, never
			// rewritten) and against a missing element; both map through the operation failure.
			const command = `UPDATE "${escapeField(input.assertionId)}" SET ATTRIBUTES { text: "${escapeField(input.text)}" }`;
			const sent = await executeOps(input.space, [{ language: "KML", command }], {
				idempotencyKey: input.idempotencyKey,
				actor: "substrate",
			});
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) return { ok: false, reason: failure };
			return { ok: true, value: { revised: true } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function forget(input: ForgetInput): Promise<NexusResult<ForgetOutput>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(input.space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(input.assertionId) || typeof input.dryRun !== "boolean") return { ok: false, reason: "input-refused" };
			// KIP's forget is PURGE; a dry run rehearses the same command under the envelope's `dry_run`
			// option, so the answer is the Nexus's own rehearsal, not a local guess.
			const command = `PURGE "${escapeField(input.assertionId)}" CONFIRM "PURGE"`;
			const sent = await executeOps(input.space, [{ language: "KML", command }], { dryRun: input.dryRun });
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) {
				// A missing element is a settled answer for forget, not an error: there was nothing to
				// forget. (A missing Space keeps its own reason through mapError.)
				if (op.error?.code === "NotFoundOrNotVisible" && failure === "bad-response") {
					return { ok: true, value: { forgotten: false, dryRun: input.dryRun } };
				}
				return { ok: false, reason: failure };
			}
			if (!input.dryRun) return { ok: true, value: { forgotten: true, dryRun: false } };
			// The rehearsal says what it would erase in its warnings; silence (or an empty change list)
			// means the element is already gone and there would be nothing to forget.
			const wouldErase = (op.warnings ?? []).some((warning) =>
				(typeof warning === "string" ? warning : (warning.message ?? "")).includes("would erase"),
			);
			const changes = changesOf(op);
			return { ok: true, value: { forgotten: wouldErase || (changes !== null && changes.length > 0), dryRun: true } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function probe(space: string, topic: string): Promise<NexusResult<{ known: boolean }>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(topic) || topic.length > MAX_ANDA_QUERY_CHARS) return { ok: false, reason: "input-refused" };
			const query = escapeField(topic);
			const sent = await executeOps(space, [
				{ language: "META", command: `SEARCH CONCEPT "${query}" LIMIT 1` },
				{ language: "META", command: `SEARCH EVIDENCE "${query}" LIMIT 1` },
			]);
			if (!sent.ok) return sent;
			const failure = firstFailure(sent.value);
			if (failure !== null) return { ok: false, reason: failure };
			let known = false;
			for (const op of sent.value) {
				const raw = searchHits(op);
				if (raw === null) return { ok: false, reason: "bad-response" };
				if (raw.length > 0) known = true;
			}
			return { ok: true, value: { known } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function attention(space: string, limit?: number): Promise<NexusResult<AttentionItem[]>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!validLimit(limit)) return { ok: false, reason: "input-refused" };
			// Attention is the space's open commitments and armed watches, read with one FIND per kind.
			// Settled items (a fulfilled/cancelled/expired commitment, a fired/expired/disarmed watch) are
			// not attention and are filtered here; the rest sort due-first, undated last.
			const kinds = [
				{ type: "Commitment", kind: "commitment", open: new Set(["pending", "blocked"]) },
				{ type: "Watch", kind: "watch", open: new Set(["armed"]) },
			] as const;
			const items: AttentionItem[] = [];
			for (const { type, kind, open } of kinds) {
				const command = `FIND(?c, ?c.name, ?c.summary, ?c.due_at) WHERE { ?c CONCEPT {type: "${type}"} }`;
				const sent = await executeOps(space, [{ language: "KQL", command }]);
				if (!sent.ok) return sent;
				const op = sent.value[0];
				if (op === undefined) return { ok: false, reason: "bad-response" };
				const failure = opFailure(op);
				if (failure !== null) return { ok: false, reason: failure };
				// A FIND result is a list of projection rows: one row per element, holding the projected
				// values in order — the element itself first, then the field values (attribute slots
				// project as null; attributes are not fields, so the element carries everything).
				const rows = Array.isArray(op.result) ? op.result : [];
				for (const raw of rows) {
					const row = asRecord(Array.isArray(raw) ? raw[0] : raw);
					if (row === null) return { ok: false, reason: "bad-response" };
					const id = stringField(row, "id");
					if (id === null) return { ok: false, reason: "bad-response" };
					const attributes = asRecord(row.attributes) ?? {};
					const status = stringField(attributes, "status");
					if (status !== null && !open.has(status)) continue;
					items.push({
						kind,
						id,
						text: stringField(attributes, "summary") ?? stringField(row, "name") ?? "",
						dueAt: stringField(attributes, "due_at"),
					});
				}
			}
			items.sort((a, b) => {
				if (a.dueAt === null && b.dueAt === null) return 0;
				if (a.dueAt === null) return 1;
				if (b.dueAt === null) return -1;
				return a.dueAt < b.dueAt ? -1 : a.dueAt > b.dueAt ? 1 : 0;
			});
			return { ok: true, value: limit === undefined ? items : items.slice(0, limit) };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function maintain(space: string, scope: SettlementScope): Promise<NexusResult<SettlementReport>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!(SETTLEMENT_SCOPES as readonly string[]).includes(scope)) return { ok: false, reason: "input-refused" };
			const sent = await executeOps(space, [{ language: "META", command: "DESCRIBE PRIMER" }]);
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) return { ok: false, reason: failure };
			// The primer document rides as a JSON object, or as JSON text under a `document` key. The four
			// settlement counts are read wherever a primer prints them (the document, its contents, or a
			// nested counts block); a primer without every count — the pinned Nexus's included — is
			// `bad-response`, never a zero-filled report.
			let doc = asRecord(op.result);
			if (doc !== null && typeof doc.document === "string") {
				try {
					doc = asRecord(JSON.parse(doc.document));
				} catch {
					return { ok: false, reason: "bad-response" };
				}
			}
			if (doc === null) return { ok: false, reason: "bad-response" };
			const contents = asRecord(doc.contents);
			const candidates = [doc, contents, contents === null ? null : asRecord(contents.counts)];
			const keys = ["formed_since_last", "corrections", "commitments_due", "archived"] as const;
			for (const candidate of candidates) {
				if (candidate === null) continue;
				const values = keys.map((key) => numberField(candidate, key));
				if (values.every((value) => value !== null)) {
					return {
						ok: true,
						value: {
							scope,
							formedSinceLast: values[0] ?? 0,
							corrections: values[1] ?? 0,
							commitmentsDue: values[2] ?? 0,
							archived: values[3] ?? 0,
						},
					};
				}
			}
			return { ok: false, reason: "bad-response" };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function exportDigest(space: string): Promise<NexusResult<{ digest: string; bytes: number }>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			// The attempt is real — the only export the pinned Nexus has — and its outcome is mapped, never
			// dressed up: a refusal is the operation's failure, and even a success is one proposition's
			// capsule, not the digest of the space the port promises. Both answer `bad-response` until a
			// whole-space export exists (Wave D / F10).
			const command = "EXPORT CAPSULE ?p WHERE { ?p PROPOSITION (?s, ?pred, ?o) }";
			const sent = await executeOps(space, [{ language: "META", command }]);
			if (!sent.ok) return sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure !== null) return { ok: false, reason: failure };
			return { ok: false, reason: "bad-response" };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function exactRead(space: string, assertionId: string): Promise<NexusResult<ExactAssertion>> {
		try {
			if (config === null || config.exactRead !== true) return { ok: false, reason: "not-configured" };
			const tag = typeof assertionId === "string" ? READABLE_ID_PATTERN.exec(assertionId)?.[1] : undefined;
			if (!validSpace(space) || tag === undefined) return { ok: false, reason: "input-refused" };
			// The id pattern admits no quote or backslash, so it needs no escaping. A concept matcher refuses an
			// evidence id (and the reverse), so the tag picks the matcher.
			const command = `FIND(?x) WHERE { ?x ${tag === "E" ? "EVIDENCE" : "CONCEPT"} {id: "${assertionId}"} }`;
			const sent = await executeOps(space, [{ language: "KQL", command }]);
			// A space the nexus will not show is one the caller may not name.
			if (!sent.ok) return sent.reason === "space-refused" ? { ok: false, reason: "input-refused" } : sent;
			const op = sent.value[0];
			if (op === undefined) return { ok: false, reason: "bad-response" };
			const failure = opFailure(op);
			if (failure === "space-refused") return { ok: false, reason: "input-refused" };
			if (failure !== null) {
				return { ok: false, reason: op.error?.code === "NotFoundOrNotVisible" ? "unavailable" : failure };
			}
			if (!Array.isArray(op.result)) return { ok: false, reason: "bad-response" };
			if (op.result.length === 0) return { ok: false, reason: "unavailable" };
			const element = op.result.length === 1 ? asRecord(op.result[0]) : null;
			if (element === null || element.id !== assertionId) return { ok: false, reason: "bad-response" };
			// The element's own current words, never a name or snippet stand-in: an evidence payload, else a
			// concept's `text` (where `revise` writes), else the `summary` it was created with.
			const attributes = asRecord(element.attributes) ?? {};
			const text = tag === "E" ? asRecord(element.payload)?.inline : (attributes.text ?? attributes.summary);
			if (typeof text !== "string" || text === "") return { ok: false, reason: "bad-response" };
			return { ok: true, value: { assertionId, text, concept: stringField(element, "name") ?? assertionId } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	/** FR-31b: report one settled write attempt to the attribution hook, when one is configured. */
	function reportWrite(event: AndaWriteEvent): void {
		if (config === null || config.onWrite === undefined) return;
		try {
			config.onWrite(event);
		} catch {
			// Observational only: a journaling failure never reaches the write's caller.
		}
	}

	/**
	 * Run one write and report it once it settles: a resolved answer reports `ok` or its refusal reason;
	 * a rejection reports the thrown cause's closed reason, then rethrows unchanged.
	 */
	async function journaled<T>(
		run: () => Promise<NexusResult<T>>,
		facts: Omit<AndaWriteEvent, "outcome" | "receiptId">,
		receiptOf: (value: T) => string | null = () => null,
	): Promise<NexusResult<T>> {
		let answer: NexusResult<T>;
		try {
			answer = await run();
		} catch (cause) {
			reportWrite({ ...facts, outcome: classify(cause), receiptId: null });
			throw cause;
		}
		reportWrite({ ...facts, outcome: answer.ok ? "ok" : answer.reason, receiptId: answer.ok ? receiptOf(answer.value) : null });
		return answer;
	}

	const journaledObserve = async (input: ObserveInput): Promise<NexusResult<ObserveReceipt>> =>
		journaled(
			() => observe(input),
			{ method: "observe", space: input.space, actor: input.actor, idempotencyKey: input.idempotencyKey, verb: null, namesWriteVerb: false },
			(value) => value.receiptId,
		);
	const journaledRevise = async (input: ReviseInput): Promise<NexusResult<{ revised: boolean }>> =>
		journaled(() => revise(input), { method: "revise", space: input.space, actor: null, idempotencyKey: input.idempotencyKey, verb: null, namesWriteVerb: false });
	// Only a mutating call is journaled: a forget dry run and a known read (kipReadOnly: a FIND, DESCRIBE, …
	// command naming no write verb anywhere) skip the event entirely, so non-mutating traffic builds nothing
	// for the hook to discard. Every other executeKip — including one whose verb cannot be read at all, or a
	// read-led command that also carries a write statement — is journaled, so a write the verb reader
	// misclassifies still leaves a row (kind `write` when the command names a write verb anywhere, else `unclassified`).
	const journaledForget = async (input: ForgetInput): Promise<NexusResult<ForgetOutput>> =>
		input.dryRun ? forget(input) : journaled(() => forget(input), { method: "forget", space: input.space, actor: null, idempotencyKey: null, verb: null, namesWriteVerb: false });
	const journaledMaintain = async (space: string, scope: SettlementScope): Promise<NexusResult<SettlementReport>> =>
		journaled(() => maintain(space, scope), { method: "maintain", space, actor: null, idempotencyKey: null, verb: null, namesWriteVerb: false });
	const journaledExecuteKip = async (space: string, command: string, timeoutMs?: number): Promise<NexusResult<string>> => {
		if (config === null || config.onWrite === undefined) return executeKip(space, command, timeoutMs);
		const verb = kipVerb(command);
		if (kipReadOnly(command, verb)) return executeKip(space, command, timeoutMs);
		return journaled(() => executeKip(space, command, timeoutMs), { method: "executeKip", space, actor: null, idempotencyKey: null, verb, namesWriteVerb: kipNamesWriteVerb(command) });
	};

	return {
		configured: config !== null,
		health,
		executeKip: journaledExecuteKip,
		observe: journaledObserve,
		recall,
		revise: journaledRevise,
		forget: journaledForget,
		probe,
		attention,
		maintain: journaledMaintain,
		exportDigest,
		exactRead,
		snapshot: (): AndaSnapshot => ({ version, lastLatencyMs, lifecycle, operations: { ...operationCounts } }),
	};
}
