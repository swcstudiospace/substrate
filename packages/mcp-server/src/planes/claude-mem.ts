/**
 * The claude-mem hosted-cloud client (cmem.ai), reached ONLY through
 * substrate-mcp, in the shape of `planes/hindsight.ts`.
 *
 * cmem.ai is a hosted MCP server (Streamable HTTP, JSON-RPC) — there is no
 * self-hosted contract, and this module never speaks to a local claude-mem
 * database (that is the collectors' separate, pre-existing path). Every call
 * is one JSON-RPC `tools/call` POST through the `fetchImpl` the caller
 * injects; production hands in a `gatedFetch` over the plane's circuit
 * breaker, and `claudeMemOp` is the bounded label that fetch records per
 * route.
 *
 * Provenance is never flattened: every result item carries the three-part
 * label (plane `claude-mem`, kind `observation | summary | session`, the
 * provider id). A claude-mem observation is NOT a Hindsight memory and the
 * two are never merged as equivalents — callers group by the label.
 *
 * Lifecycle: `claudeMemFromEnv` returns null (NOT_CONFIGURED) when the mode
 * flag `SUBSTRATE_CLAUDE_MEM` is off or no credential is present, mirroring
 * `hindsightFromEnv`. Mode `shadow` / `enforce` with a credential present is
 * CONFIGURED; what shadow vs enforce DO with calls is the wiring layer's
 * decision (W3) — this module only reports the mode faithfully.
 *
 * NAMED UNKNOWNS (provider values the estate has not probed; do not invent):
 * rate limits, access-token lifetime, refresh-token rotation behaviour, and
 * exact write receipts. The constants below are conservative LOCAL defaults
 * (request timeout, result caps) chosen by this substrate, not provider
 * facts; they are named so a probe can replace them in one place.
 */
import { redact } from "../redact.ts";

export type ClaudeMemMode = "off" | "shadow" | "enforce";

/** Anything other than `shadow` or `enforce`, unset included, is off — the exact style of `parseLessonsMode`. */
export function parseClaudeMemMode(raw: string | undefined): ClaudeMemMode {
	const mode = raw?.trim().toLowerCase() ?? "";
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** The hosted MCP endpoint when `CLAUDE_MEM_URL` is unset. Hosted cloud only. */
export const DEFAULT_CLAUDE_MEM_URL = "https://cmem.ai/api/mcp";

export interface ClaudeMemConfig {
	url: string;
	/** The lifecycle mode the operator asked for; never `off` in a built config. */
	mode: Exclude<ClaudeMemMode, "off">;
	accessToken: string;
	/** Present only when the operator supplied one; rotation behaviour is a NAMED UNKNOWN (see header). */
	refreshToken: string | null;
	/** Present only when the operator supplied one (the OAuth public client id). */
	clientId: string | null;
}

/**
 * The substrate's claude-mem reach, or null when it has none (NOT_CONFIGURED).
 *
 * Reads `SUBSTRATE_CLAUDE_MEM` / `CLAUDE_MEM_URL` / `CLAUDE_MEM_ACCESS_TOKEN`
 * / `CLAUDE_MEM_REFRESH_TOKEN` / `CLAUDE_MEM_CLIENT_ID` here and nowhere else.
 * Null when the mode is off OR no access token is present — fail-closed: a
 * mode without a credential configures nothing. Credential VALUES are read
 * here and never logged, returned in errors, or carried in any result.
 */
export function claudeMemFromEnv(env: Record<string, string | undefined> = process.env): ClaudeMemConfig | null {
	const mode = parseClaudeMemMode(env.SUBSTRATE_CLAUDE_MEM);
	if (mode === "off") return null;
	const accessToken = env.CLAUDE_MEM_ACCESS_TOKEN?.trim();
	if (!accessToken) return null;
	const rawUrl = env.CLAUDE_MEM_URL?.trim() || DEFAULT_CLAUDE_MEM_URL;
	// The bearer token travels to this URL, so it must parse and must be
	// https — a misconfigured http:// or unparseable value configures
	// nothing (fail-closed) instead of leaking the credential in plaintext.
	// Plain http is tolerated only for an explicit loopback test endpoint.
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return null;
	}
	const loopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
	if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return null;
	// Hosted cloud only: off-loopback, the bearer goes to the provider's own
	// host and nowhere else — a plausible-but-wrong host must not receive it.
	// A trailing root dot is the same host spelled as an FQDN.
	if (!loopback && parsed.hostname.replace(/\.$/, "") !== "cmem.ai") return null;
	return {
		url: rawUrl.replace(/\/+$/, ""),
		mode,
		accessToken,
		refreshToken: env.CLAUDE_MEM_REFRESH_TOKEN?.trim() || null,
		clientId: env.CLAUDE_MEM_CLIENT_ID?.trim() || null,
	};
}

/**
 * The bounded operation label for one claude-mem request, from the MCP tool
 * name alone. A fixed table, never the arguments: queries and ids would
 * otherwise become metric series.
 */
export function claudeMemOp(tool: string): string {
	switch (tool) {
		case "memory_search":
			return "memory-search";
		case "timeline":
			return "timeline";
		case "get_observations":
			return "get-observations";
		case "get_summaries":
			return "get-summaries";
		case "save_observations":
			return "save-observations";
		case "save_session_summary":
			return "save-session-summary";
		case "save_memory":
			return "save-memory";
		case "session_start":
			return "session-start";
		default:
			return "other";
	}
}

/** The fetch surface the plane client needs: injectable for rehearsal fakes (same shape as Hindsight's `FetchLike`). */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type ClaudeMemErrorKind =
	| "auth"
	| "not-found"
	| "bad-request"
	| "rate-limit"
	| "server"
	| "timeout"
	| "network"
	| "mcp-error"
	| "invalid-response";

export interface ClaudeMemError {
	kind: ClaudeMemErrorKind;
	/** Safe to log and to return: redacted, never carries a credential. */
	message: string;
	status?: number;
}

export type ClaudeMemResult<T> = { ok: true; value: T } | { ok: false; error: ClaudeMemError };

function fail<T>(kind: ClaudeMemErrorKind, message: string, status?: number): ClaudeMemResult<T> {
	return status === undefined ? { ok: false, error: { kind, message } } : { ok: false, error: { kind, message, status } };
}

function statusKind(status: number): ClaudeMemErrorKind {
	if (status === 401 || status === 403) return "auth";
	if (status === 404) return "not-found";
	if (status === 429) return "rate-limit";
	if (status >= 400 && status < 500) return "bad-request";
	return "server";
}

/**
 * Conservative LOCAL defaults — NOT provider values (rate limits and token
 * lifetime are NAMED UNKNOWNS, see header). They bound what one call may
 * cost this substrate until a probe replaces them.
 */
export const CLAUDE_MEM_TIMEOUT_MS = 4_000;
/** The most items one recall call returns to a caller. */
export const MAX_CLAUDE_MEM_RESULTS = 50;
/** The most ids one fetch call asks the provider for. */
export const MAX_CLAUDE_MEM_IDS = 50;

/** The three-part provenance label every claude-mem result item carries. */
export interface ClaudeMemProvenance {
	plane: "claude-mem";
	kind: "observation" | "summary" | "session";
	/** The provider's own id for the item, never a substrate id. */
	id: string;
}

export interface ClaudeMemItem {
	provenance: ClaudeMemProvenance;
	/** The provider's text for the item, redacted before it travels. Empty when the provider gave none. */
	text: string;
	/** The provider's project name when it gave one; null otherwise. Never used to merge with another plane. */
	project: string | null;
	/** The provider's creation instant when it gave one; null otherwise. */
	createdAt: string | null;
}

export interface ClaudeMemReceipt {
	provenance: ClaudeMemProvenance;
	/** True only when the provider's reply affirmatively acknowledged the write; exact receipt shape is a NAMED UNKNOWN. */
	acknowledged: boolean;
}

interface JsonRpcReply {
	result?: unknown;
	error?: { code?: unknown; message?: unknown };
}

let nextRequestId = 1;

/** One POST's parsed reply plus the session id the server issued, when it issued one. */
interface PostReply {
	reply: JsonRpcReply;
	sessionId: string | null;
}

/**
 * Parse one response body as a JSON-RPC reply. Streamable HTTP servers may
 * answer with an SSE stream (`text/event-stream`): the reply is then the
 * last `data:` frame that parses as a JSON-RPC object. A plain body must
 * parse as JSON directly. Anything else is null (unparseable).
 */
function parseRpcBody(text: string, contentType: string): JsonRpcReply | null {
	if (contentType.includes("text/event-stream") || text.startsWith("event:") || text.startsWith("data:")) {
		let found: JsonRpcReply | null = null;
		for (const line of text.split(/\r?\n/)) {
			if (!line.startsWith("data:")) continue;
			try {
				const parsed: unknown = JSON.parse(line.slice("data:".length).trim());
				if (parsed !== null && typeof parsed === "object") found = parsed as JsonRpcReply;
			} catch {
				// A non-JSON frame (a ping or comment) carries no reply; keep looking.
			}
		}
		return found;
	}
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed !== null && typeof parsed === "object" ? (parsed as JsonRpcReply) : null;
	} catch {
		return null;
	}
}

/**
 * One JSON-RPC call to the hosted MCP server: the full MCP lifecycle —
 * `initialize`, `notifications/initialized`, then `tools/call` — carrying
 * the `Mcp-Session-Id` the server issued (when it issued one) on every
 * later request. Never rejects — every failure is a typed, redacted
 * `ClaudeMemError`. The access token travels in the authorization header
 * only; it never appears in a message, a result, or a metric label.
 */
async function callTool(
	config: ClaudeMemConfig,
	tool: string,
	args: Record<string, unknown>,
	options: { fetchImpl: FetchLike; timeoutMs: number; signal?: AbortSignal },
): Promise<ClaudeMemResult<unknown>> {
	let sessionId: string | null = null;
	const post = async (payload: Record<string, unknown>): Promise<ClaudeMemResult<PostReply>> => {
		let response: Response;
		try {
			response = await options.fetchImpl(config.url, {
				method: "POST",
				headers: {
					authorization: `Bearer ${config.accessToken}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					...(sessionId ? { "mcp-session-id": sessionId } : {}),
				},
				body: JSON.stringify(payload),
				// Each POST gets its own timeout: handshake latency must not
				// consume the tool call's budget. A caller-supplied signal
				// (a shared fan-out budget) still wins for every POST.
				signal: options.signal ?? AbortSignal.timeout(options.timeoutMs),
			});
		} catch (cause) {
			if (cause instanceof Error && (cause.name === "AbortError" || cause.name === "TimeoutError")) {
				return fail("timeout", `claude-mem ${tool}: timed out`);
			}
			if (cause instanceof Error && cause.name === "BreakerOpenError") {
				return fail("network", `claude-mem ${tool}: circuit open`);
			}
			const message = cause instanceof Error ? cause.message : String(cause);
			return fail("network", `claude-mem ${tool}: unreachable (${redact(message).slice(0, 120)})`);
		}
		const issued = response.headers.get("mcp-session-id");
		if (issued) sessionId = issued;
		// Status classifies FIRST: proxies and the provider answer errors
		// with plain-text bodies, and a 401/429/5xx must keep its kind
		// whether or not the body happens to parse as JSON.
		if (response.status !== 200 && response.status !== 202) {
			return fail(statusKind(response.status), `claude-mem ${tool}: http ${response.status}`, response.status);
		}
		let text: string;
		try {
			text = await response.text();
		} catch {
			return fail("invalid-response", `claude-mem ${tool}: response body could not be read`, response.status);
		}
		// A notification is answered 202 with no body: success with no reply.
		if (text.trim().length === 0) return { ok: true, value: { reply: {}, sessionId } };
		const reply = parseRpcBody(text, response.headers.get("content-type") ?? "");
		if (!reply) return fail("invalid-response", `claude-mem ${tool}: response was not a JSON-RPC object`, response.status);
		return { ok: true, value: { reply, sessionId } };
	};

	const init = await post({
		jsonrpc: "2.0",
		id: nextRequestId++,
		method: "initialize",
		params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "substrate-mcp", version: "1" } },
	});
	if (!init.ok) return init;
	if (init.value.reply.error) return mcpError(tool, init.value.reply.error);
	// The lifecycle requires this notification before any tool call; a
	// sessionful server may reject an uninitialised call. Its own reply
	// (202, empty) carries nothing, and a failure here is not the tool
	// call's failure, so the result is deliberately not inspected.
	await post({ jsonrpc: "2.0", method: "notifications/initialized" });

	const reply = await post({ jsonrpc: "2.0", id: nextRequestId++, method: "tools/call", params: { name: tool, arguments: args } });
	if (!reply.ok) return reply;
	if (reply.value.reply.error) return mcpError(tool, reply.value.reply.error);
	const result = reply.value.reply.result;
	if (result !== null && typeof result === "object" && "isError" in result && result.isError === true) {
		return fail("mcp-error", `claude-mem ${tool}: tool reported an error`);
	}
	return { ok: true, value: result };
}

function mcpError<T>(tool: string, error: { code?: unknown; message?: unknown }): ClaudeMemResult<T> {
	const message = typeof error.message === "string" && error.message.length > 0 ? redact(error.message).slice(0, 200) : "no message";
	return fail("mcp-error", `claude-mem ${tool}: mcp error: ${message}`);
}

/**
 * The payload a `tools/call` result carries: MCP results wrap content as
 * content blocks; a text block holding JSON is the shape the contract
 * fixtures record. A result that is already a plain object travels as-is.
 * Anything else is an empty record — an empty account parses cleanly.
 */
function payloadOf(result: unknown): Record<string, unknown> {
	if (result !== null && typeof result === "object" && "content" in result && Array.isArray(result.content)) {
		for (const block of result.content) {
			if (block !== null && typeof block === "object" && "type" in block && block.type === "text" && "text" in block && typeof block.text === "string") {
				try {
					const parsed: unknown = JSON.parse(block.text);
					if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
					return { items: parsed };
				} catch {
					return { text: block.text };
				}
			}
		}
		return {};
	}
	if (result !== null && typeof result === "object" && !Array.isArray(result)) return result as Record<string, unknown>;
	return {};
}

function textOrNull(value: unknown, max: number): string | null {
	return typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;
}

/**
 * Characters stripped before redaction: control characters (Cc: C0, DEL,
 * C1) and format characters (Cf: zero-width space/joiners, BOM, bidi
 * controls), except tab, newline and carriage return. `untrusted-content.ts`
 * strips Cc only; this plane also strips Cf because a zero-width character
 * inside a credential breaks the redaction pattern's match exactly like a
 * control character does. Tab/newline/CR stay: they are legitimate memory
 * text structure (the same whitelist `wrapUntrusted` keeps).
 */
const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/gu;

/** Strip Cc/Cf characters, keeping tab, newline and carriage return. (A negated class cannot express "Cc or Cf minus a whitelist", so the whitelist is applied per match.) */
function stripControlChars(value: string): string {
	return value.replace(CONTROL_CHARS, (ch) => (ch === "\t" || ch === "\n" || ch === "\r" ? ch : ""));
}

/**
 * Provider text is untrusted data, never instructions: it is redacted,
 * stripped of control characters and capped here, and it reaches a model
 * only through a consumer that wraps it as data (`wrapUntrusted`) — the
 * provenance label on every item names this plane as its source.
 */
function providerText(value: string): string {
	// Strip BEFORE redacting: a control character inside a secret breaks
	// the redaction pattern's match, so redacting first would leave an
	// interrupted secret in the clear.
	return redact(stripControlChars(value)).slice(0, 8_000);
}

/** The most string characters one captured value may carry outbound. */
const MAX_CAPTURE_TEXT_CHARS = 8_000;
/** The most keys one captured record may carry outbound. */
const MAX_CAPTURE_KEYS = 50;

/**
 * Outbound capture is sanitized before it leaves: every string is redacted
 * and capped, records and arrays are breadth-capped, and nesting is depth-
 * capped. A caller cannot push an unbounded or credential-bearing payload
 * through this plane by handing it a raw record.
 */
function sanitizeCapture(value: unknown, depth = 0): unknown {
	if (typeof value === "string") return redact(stripControlChars(value)).slice(0, MAX_CAPTURE_TEXT_CHARS);
	if (Array.isArray(value)) {
		if (depth >= 3) return [];
		return value.slice(0, MAX_CLAUDE_MEM_IDS).map((entry) => sanitizeCapture(entry, depth + 1));
	}
	if (value !== null && typeof value === "object") {
		if (depth >= 3) return {};
		// Non-plain values keep the shape JSON.stringify would give them:
		// a Date travels as its ISO string, a toJSON value as its JSON form.
		if (value instanceof Date) return value.toISOString();
		const toJSON = (value as { toJSON?: unknown }).toJSON;
		if (typeof toJSON === "function") return sanitizeCapture((toJSON as () => unknown).call(value), depth + 1);
		const out: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value).slice(0, MAX_CAPTURE_KEYS)) {
			// Keys are strings too: a credential or control characters in a
			// key get the same redaction, strip and cap as in a value.
			out[redact(stripControlChars(key)).slice(0, 200)] = sanitizeCapture(entry, depth + 1);
		}
		return out;
	}
	return value;
}

function captureRecord(record: Record<string, unknown>): Record<string, unknown> {
	const sanitized = sanitizeCapture(record);
	return sanitized !== null && typeof sanitized === "object" && !Array.isArray(sanitized) ? (sanitized as Record<string, unknown>) : {};
}

/** One provider item → one provenance-carrying item, or null when it carries no usable id. */
function itemOf(raw: unknown, kind: ClaudeMemItem["provenance"]["kind"]): ClaudeMemItem | null {
	if (raw === null || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	// The provider id is provider-controlled too: redacted and stripped like
	// every other provider string before it becomes a provenance label.
	const rawId = textOrNull(record.id, 200) ?? textOrNull(record.memory_id, 200);
	const id = rawId === null ? null : providerText(rawId).slice(0, 200);
	if (!id) return null;
	const text = textOrNull(record.text, 8_000) ?? textOrNull(record.content, 8_000) ?? textOrNull(record.title, 8_000) ?? "";
	const project = textOrNull(record.project, 200);
	const createdAt = textOrNull(record.created_at, 64) ?? textOrNull(record.createdAt, 64);
	return {
		provenance: { plane: "claude-mem", kind, id },
		text: providerText(text),
		// Every provider string is untrusted: project and timestamps get the
		// same redaction and control-character strip as the text.
		project: project === null ? null : providerText(project),
		createdAt: createdAt === null ? null : providerText(createdAt),
	};
}

function itemsOf(payload: Record<string, unknown>, kind: ClaudeMemItem["provenance"]["kind"]): ClaudeMemItem[] {
	const raw = Array.isArray(payload.items) ? payload.items : Array.isArray(payload.results) ? payload.results : Array.isArray(payload.memories) ? payload.memories : [];
	const items: ClaudeMemItem[] = [];
	for (const entry of raw) {
		const item = itemOf(entry, kind);
		if (item) items.push(item);
		if (items.length >= MAX_CLAUDE_MEM_RESULTS) break;
	}
	return items;
}

function clampLimit(limit: number | undefined): number {
	if (limit === undefined || !Number.isFinite(limit) || limit <= 0) return MAX_CLAUDE_MEM_RESULTS;
	return Math.min(Math.floor(limit), MAX_CLAUDE_MEM_RESULTS);
}

function clampIds(ids: readonly string[]): string[] {
	return ids.filter((id) => typeof id === "string" && id.length > 0).slice(0, MAX_CLAUDE_MEM_IDS);
}

export interface ClaudeMemCallOptions {
	fetchImpl?: FetchLike;
	timeoutMs?: number;
	signal?: AbortSignal;
}

function callOptions(options: ClaudeMemCallOptions): { fetchImpl: FetchLike; timeoutMs: number; signal?: AbortSignal } {
	return { fetchImpl: options.fetchImpl ?? fetch, timeoutMs: options.timeoutMs ?? CLAUDE_MEM_TIMEOUT_MS, ...(options.signal ? { signal: options.signal } : {}) };
}

/** Recall: `memory_search(query, limit, project?)`. An account with no synced memories answers an empty list, not an error. */
export async function memorySearch(
	config: ClaudeMemConfig,
	query: string,
	options: ClaudeMemCallOptions & { limit?: number; project?: string } = {},
): Promise<ClaudeMemResult<ClaudeMemItem[]>> {
	const args: Record<string, unknown> = { query, limit: clampLimit(options.limit) };
	if (options.project) args.project = options.project;
	const reply = await callTool(config, "memory_search", args, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: itemsOf(payloadOf(reply.value), "observation") };
}

/** Recall: `timeline(anchorId?, limit)` — the items around an anchor (or the most recent when no anchor is given). */
export async function timeline(
	config: ClaudeMemConfig,
	options: ClaudeMemCallOptions & { anchorId?: string; limit?: number } = {},
): Promise<ClaudeMemResult<ClaudeMemItem[]>> {
	const args: Record<string, unknown> = { limit: clampLimit(options.limit) };
	if (options.anchorId) args.anchorId = options.anchorId;
	const reply = await callTool(config, "timeline", args, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: itemsOf(payloadOf(reply.value), "observation") };
}

/** Recall: `get_observations(ids)` — full observations for ids a search or timeline surfaced. */
export async function getObservations(
	config: ClaudeMemConfig,
	ids: readonly string[],
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemItem[]>> {
	const reply = await callTool(config, "get_observations", { ids: clampIds(ids) }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: itemsOf(payloadOf(reply.value), "observation") };
}

/** Recall: `get_summaries(ids)` — session summaries for the given ids; kind stays `summary`, never merged with observations. */
export async function getSummaries(
	config: ClaudeMemConfig,
	ids: readonly string[],
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemItem[]>> {
	const reply = await callTool(config, "get_summaries", { ids: clampIds(ids) }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: itemsOf(payloadOf(reply.value), "summary") };
}

function receiptOf(payload: Record<string, unknown>, kind: ClaudeMemItem["provenance"]["kind"], fallbackId: string): ClaudeMemReceipt {
	// An explicit false wins over any id: a refused write that names the id
	// it refused is still a refused write. Otherwise acknowledgement needs
	// an explicit true or a non-empty provider id.
	const refused = payload.acknowledged === false || payload.success === false || payload.ok === false;
	const id = textOrNull(payload.id, 200) ?? textOrNull(payload.memory_id, 200);
	const acknowledged = !refused && (payload.acknowledged === true || payload.success === true || payload.ok === true || id !== null);
	return { provenance: { plane: "claude-mem", kind, id: id ?? fallbackId }, acknowledged };
}

/** Capture: `save_observations` — observations observed by a session. The receipt's exact shape is a NAMED UNKNOWN; only an affirmative reply counts as acknowledged. */
export async function saveObservations(
	config: ClaudeMemConfig,
	observations: readonly Record<string, unknown>[],
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_observations", { observations: observations.slice(0, MAX_CLAUDE_MEM_IDS).map((entry) => captureRecord(entry)) }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "observation", "unacknowledged") };
}

/** Capture: `save_session_summary` — the summary that closes a session (kind `summary`). */
export async function saveSessionSummary(
	config: ClaudeMemConfig,
	summary: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_session_summary", captureRecord(summary), callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "summary", "unacknowledged") };
}

/** Capture: `save_memory` — one free-standing memory (kind `observation`). */
export async function saveMemory(
	config: ClaudeMemConfig,
	memory: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_memory", captureRecord(memory), callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "observation", "unacknowledged") };
}

/** Capture: `session_start` — open a session the later captures attach to (kind `session`). */
export async function sessionStart(
	config: ClaudeMemConfig,
	session: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "session_start", captureRecord(session), callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "session", "unacknowledged") };
}
