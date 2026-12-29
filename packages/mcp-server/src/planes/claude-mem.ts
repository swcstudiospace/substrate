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
	const url = env.CLAUDE_MEM_URL?.trim() || DEFAULT_CLAUDE_MEM_URL;
	return {
		url: url.replace(/\/+$/, ""),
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

/**
 * One JSON-RPC call to the hosted MCP server: an `initialize` handshake,
 * then `tools/call`. Never rejects — every failure is a typed, redacted
 * `ClaudeMemError`. The access token travels in the authorization header
 * only; it never appears in a message, a result, or a metric label.
 */
async function callTool(
	config: ClaudeMemConfig,
	tool: string,
	args: Record<string, unknown>,
	options: { fetchImpl: FetchLike; timeoutMs: number; signal?: AbortSignal },
): Promise<ClaudeMemResult<unknown>> {
	const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs);
	const post = async (payload: Record<string, unknown>): Promise<ClaudeMemResult<JsonRpcReply>> => {
		let response: Response;
		try {
			response = await options.fetchImpl(config.url, {
				method: "POST",
				headers: {
					authorization: `Bearer ${config.accessToken}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
				},
				body: JSON.stringify(payload),
				signal,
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
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			return fail("invalid-response", `claude-mem ${tool}: response was not JSON`, response.status);
		}
		if (response.status !== 200) {
			return fail(statusKind(response.status), `claude-mem ${tool}: http ${response.status}`, response.status);
		}
		if (body === null || typeof body !== "object") {
			return fail("invalid-response", `claude-mem ${tool}: response was not a JSON-RPC object`, response.status);
		}
		return { ok: true, value: body as JsonRpcReply };
	};

	const init = await post({
		jsonrpc: "2.0",
		id: nextRequestId++,
		method: "initialize",
		params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "substrate-mcp", version: "1" } },
	});
	if (!init.ok) return init;
	if (init.value.error) return mcpError(tool, init.value.error);

	const reply = await post({ jsonrpc: "2.0", id: nextRequestId++, method: "tools/call", params: { name: tool, arguments: args } });
	if (!reply.ok) return reply;
	if (reply.value.error) return mcpError(tool, reply.value.error);
	const result = reply.value.result;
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

/** One provider item → one provenance-carrying item, or null when it carries no usable id. */
function itemOf(raw: unknown, kind: ClaudeMemItem["provenance"]["kind"]): ClaudeMemItem | null {
	if (raw === null || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const id = textOrNull(record.id, 200) ?? textOrNull(record.memory_id, 200);
	if (!id) return null;
	const text = textOrNull(record.text, 8_000) ?? textOrNull(record.content, 8_000) ?? textOrNull(record.title, 8_000) ?? "";
	return {
		provenance: { plane: "claude-mem", kind, id },
		text: redact(text),
		project: textOrNull(record.project, 200),
		createdAt: textOrNull(record.created_at, 64) ?? textOrNull(record.createdAt, 64),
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
	const id = textOrNull(payload.id, 200) ?? textOrNull(payload.memory_id, 200) ?? fallbackId;
	const acknowledged = payload.acknowledged === true || payload.success === true || payload.ok === true || typeof payload.id === "string";
	return { provenance: { plane: "claude-mem", kind, id }, acknowledged };
}

/** Capture: `save_observations` — observations observed by a session. The receipt's exact shape is a NAMED UNKNOWN; only an affirmative reply counts as acknowledged. */
export async function saveObservations(
	config: ClaudeMemConfig,
	observations: readonly Record<string, unknown>[],
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_observations", { observations: [...observations] }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "observation", "unacknowledged") };
}

/** Capture: `save_session_summary` — the summary that closes a session (kind `summary`). */
export async function saveSessionSummary(
	config: ClaudeMemConfig,
	summary: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_session_summary", { ...summary }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "summary", "unacknowledged") };
}

/** Capture: `save_memory` — one free-standing memory (kind `observation`). */
export async function saveMemory(
	config: ClaudeMemConfig,
	memory: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "save_memory", { ...memory }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "observation", "unacknowledged") };
}

/** Capture: `session_start` — open a session the later captures attach to (kind `session`). */
export async function sessionStart(
	config: ClaudeMemConfig,
	session: Record<string, unknown>,
	options: ClaudeMemCallOptions = {},
): Promise<ClaudeMemResult<ClaudeMemReceipt>> {
	const reply = await callTool(config, "session_start", { ...session }, callOptions(options));
	if (!reply.ok) return reply;
	return { ok: true, value: receiptOf(payloadOf(reply.value), "session", "unacknowledged") };
}
