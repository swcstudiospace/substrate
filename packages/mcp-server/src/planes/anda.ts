/**
 * The Cognitive Nexus (Anda Brain) plane client (SPE-45774).
 *
 * Transport is the KIP JSON-RPC contract surface pinned in ADR 0015: `POST /kip`, method `execute_kip`, one
 * command per request, plus `GET /` for health. That is the whole surface this client speaks. Live Brain REST
 * parity is an operator-gated probe, not something this module assumes: nothing here calls a REST memory route.
 *
 * Sleep (maintenance) cycles are scheduled Brain-side; `MAINTAIN` is not a KIP verb this client may invent.
 * `maintain` is therefore the settlement *read*: it executes `DESCRIBE PRIMER` and maps the four counts the
 * primer prints. A primer without every count is `bad-response` — the counts are never zero-filled guesses.
 *
 * Every method implements {@link NexusPort} and never rejects. With no configuration every call answers
 * `not-configured` and sends nothing. KIP output is text: recall and attention parse it line by line, one line
 * being one item; output that cannot be read that way (an `ERROR` line, a missing `output`) is `bad-response`,
 * never invented hits. `forget` with `dryRun` is a no-op plan: it sends no command at all and answers
 * `{ forgotten: false, dryRun: true }`, claiming nothing about whether the assertion exists.
 *
 * Commands are scoped with an `IN SPACE "<space>"` prefix the client adds, so the raw `executeKip` escape
 * hatch is space-scoped too. Interpolated text is escaped (backslash, double quote, CR, LF) before it can
 * reach a command. The API key, when configured, rides only as `Authorization: Bearer`; it is never logged,
 * returned, or part of a result.
 */
import { createHash } from "node:crypto";
import { BreakerOpenError, type PlaneFetch } from "@substrate/observability";
import { transitionNexus, type NexusState } from "../anda/fsm.ts";
import {
	SETTLEMENT_SCOPES,
	type AttentionItem,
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
import type { KipExecuteRequest } from "./anda-types.generated.ts";

/** Where the nexus is and how calls to it are bounded. */
export interface AndaClientConfig {
	url: string;
	apiKey?: string;
	timeoutMs: number;
}

/** What the client has seen, for status surfaces. Names and numbers only. */
export interface AndaSnapshot {
	version: string | null;
	lastLatencyMs: number | null;
	lifecycle: NexusState;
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
/** Longest KIP command sent, prefix included, measured after construction; longer is `input-refused`. */
export const MAX_ANDA_COMMAND_CHARS = 8_000;

/** What a space name may look like on this transport: lowercase slug with dashes or underscores, 1–80 chars. */
const SPACE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;

type Sent = { ok: true; body: unknown; latencyMs: number } | { ok: false; reason: NexusReason };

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

/** Inverse of {@link escapeField} for one output line; an unknown escape keeps the escaped character. */
function unescapeField(text: string): string {
	let out = "";
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index] ?? "";
		if (char !== "\\" || index + 1 >= text.length) {
			out += char;
			continue;
		}
		const next = text[index + 1] ?? "";
		index += 1;
		if (next === "n") out += "\n";
		else if (next === "r") out += "\r";
		else out += next;
	}
	return out;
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

/** Non-empty output lines, unescaped; null when the output announces an error instead of listing items. */
function outputLines(output: string): string[] | null {
	const lines = output.split(/\r?\n/).filter((line) => line.trim() !== "");
	if (lines.some((line) => line.trimStart().toUpperCase().startsWith("ERROR"))) return null;
	return lines.map(unescapeField);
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

	/** One bounded request, one attempt: KIP writes are not retried blind, and a 5xx answers `unavailable` at once. */
	async function send(method: "GET" | "POST", path: string, body: unknown, timeoutMs: number | undefined): Promise<Sent> {
		if (config === null) return { ok: false, reason: "not-configured" };
		if (base === null) return { ok: false, reason: "unavailable" };
		const headers: Record<string, string> = { accept: "application/json" };
		if (body !== undefined) headers["content-type"] = "application/json";
		if (config.apiKey !== undefined) headers.authorization = `Bearer ${config.apiKey}`;
		const started = performance.now();
		let response: Response;
		try {
			response = await fetchImpl(new URL(path, base).toString(), {
				method,
				headers,
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
	 * One space-scoped KIP command over JSON-RPC. The `IN SPACE` prefix is part of the command built here, so
	 * the post-construction cap is measured on the whole string. A JSON-RPC `error`, or a result whose `output`
	 * is not a string, is `bad-response`.
	 */
	async function execute(space: string, inner: string, timeoutMs?: number): Promise<NexusResult<string>> {
		if (config === null) return { ok: false, reason: "not-configured" };
		if (!validSpace(space)) return { ok: false, reason: "space-refused" };
		const command = `IN SPACE "${space}" ${inner}`;
		if (command.length > MAX_ANDA_COMMAND_CHARS) return { ok: false, reason: "input-refused" };
		const request: KipExecuteRequest = {
			jsonrpc: "2.0",
			id: nextId,
			method: "execute_kip",
			params: { command },
		};
		nextId += 1;
		const sent = await send("POST", "kip", request, timeoutMs);
		if (!sent.ok) return sent;
		if (sent.body === null || typeof sent.body !== "object" || Array.isArray(sent.body)) return { ok: false, reason: "bad-response" };
		const rpcError: unknown = Reflect.get(sent.body, "error");
		if (rpcError !== undefined && rpcError !== null) return { ok: false, reason: "bad-response" };
		const result: unknown = Reflect.get(sent.body, "result");
		const output: unknown = result !== null && typeof result === "object" ? Reflect.get(result, "output") : undefined;
		if (typeof output !== "string") return { ok: false, reason: "bad-response" };
		return { ok: true, value: output };
	}

	async function health(timeoutMs?: number): Promise<NexusResult<NexusHealth>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			const sent = await send("GET", ".", undefined, timeoutMs);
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
			const namedSpaces: unknown = Reflect.get(sent.body, "spaces");
			const spaces = Array.isArray(namedSpaces)
				? namedSpaces.length
				: typeof namedSpaces === "number" && Number.isInteger(namedSpaces) && namedSpaces >= 0
					? namedSpaces
					: null;
			version = healthVersion;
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
			return await execute(space, command, timeoutMs);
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
			const inner = `UPSERT CONCEPT KEY "${escapeField(input.idempotencyKey)}" ACTOR "${escapeField(input.actor)}" TEXT "${escapeField(input.text)}"`;
			const sent = await execute(input.space, inner);
			if (!sent.ok) return sent;
			const receipt = /receipt "([^"]+)"/.exec(sent.value);
			const formed = /\bformed (\d+)\b/.exec(sent.value);
			if (receipt === null || formed === null) return { ok: false, reason: "bad-response" };
			return { ok: true, value: { receiptId: unescapeField(receipt[1] ?? ""), formed: Number(formed[1]) } };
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
			// `tokenBudget` has no spelling in the KIP text command; the nexus default applies.
			const sent = await execute(input.space, `SEARCH "${escapeField(input.query)}"`);
			if (!sent.ok) return sent;
			const lines = outputLines(sent.value);
			if (lines === null) return { ok: false, reason: "bad-response" };
			const limited = input.limit === undefined ? lines : lines.slice(0, input.limit);
			// One line is one hit; the score is the rank within this recall (first line strongest), and the
			// provenance is the space the hit was read from. KIP text names no actor, so actor stays null.
			const hits: RecallHit[] = limited.map((text, index) => ({
				concept: text,
				text,
				score: 1 / (index + 1),
				actor: null,
				provenance: input.space,
			}));
			return { ok: true, value: { hits, briefing: null } };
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
			const inner = `UPDATE CONCEPT ID "${escapeField(input.assertionId)}" TEXT "${escapeField(input.text)}" KEY "${escapeField(input.idempotencyKey)}"`;
			const sent = await execute(input.space, inner);
			if (!sent.ok) return sent;
			const revised = /\brevised (true|false)\b/.exec(sent.value);
			if (revised === null) return { ok: false, reason: "bad-response" };
			return { ok: true, value: { revised: revised[1] === "true" } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function forget(input: ForgetInput): Promise<NexusResult<ForgetOutput>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(input.space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(input.assertionId) || typeof input.dryRun !== "boolean") return { ok: false, reason: "input-refused" };
			// A dry run is a no-op plan: no command is sent, write or read, and nothing is claimed about the
			// assertion beyond that it was not forgotten by this call.
			if (input.dryRun) return { ok: true, value: { forgotten: false, dryRun: true } };
			const sent = await execute(input.space, `DELETE CONCEPT ID "${escapeField(input.assertionId)}"`);
			if (!sent.ok) return sent;
			const forgotten = /\bforgotten (true|false)\b/.exec(sent.value);
			if (forgotten === null) return { ok: false, reason: "bad-response" };
			return { ok: true, value: { forgotten: forgotten[1] === "true", dryRun: false } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function probe(space: string, topic: string): Promise<NexusResult<{ known: boolean }>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!nonEmpty(topic) || topic.length > MAX_ANDA_QUERY_CHARS) return { ok: false, reason: "input-refused" };
			const sent = await execute(space, `SEARCH "${escapeField(topic)}" LIMIT 1`);
			if (!sent.ok) return sent;
			const lines = outputLines(sent.value);
			if (lines === null) return { ok: false, reason: "bad-response" };
			return { ok: true, value: { known: lines.length > 0 } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function attention(space: string, limit?: number): Promise<NexusResult<AttentionItem[]>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!validLimit(limit)) return { ok: false, reason: "input-refused" };
			const sent = await execute(space, "FIND Commitment");
			if (!sent.ok) return sent;
			const lines = outputLines(sent.value);
			if (lines === null) return { ok: false, reason: "bad-response" };
			const limited = limit === undefined ? lines : lines.slice(0, limit);
			// Best-effort per line: a `kind:id text` head names its own kind and id; a plain line is a commitment
			// (that is what was asked for) with its position in this answer as its id. A due time is read only
			// when the line carries an ISO-looking date.
			const items: AttentionItem[] = limited.map((line, index) => {
				const headed = /^(commitment|watch):(\S+)\s+(.*)$/i.exec(line);
				const due = /\b(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?)\b/.exec(line);
				return {
					kind: headed?.[1]?.toLowerCase() === "watch" ? "watch" : "commitment",
					id: headed?.[2] ?? `${space}:${index}`,
					text: headed?.[3] ?? line,
					dueAt: due?.[1] ?? null,
				};
			});
			return { ok: true, value: items };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function maintain(space: string, scope: SettlementScope): Promise<NexusResult<SettlementReport>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			if (!(SETTLEMENT_SCOPES as readonly string[]).includes(scope)) return { ok: false, reason: "input-refused" };
			const sent = await execute(space, "DESCRIBE PRIMER");
			if (!sent.ok) return sent;
			const count = (key: string): number | null => {
				const match = new RegExp(`^${key}:\\s*(\\d+)\\s*$`, "m").exec(sent.value);
				return match === null ? null : Number(match[1]);
			};
			const formedSinceLast = count("formed_since_last");
			const corrections = count("corrections");
			const commitmentsDue = count("commitments_due");
			const archived = count("archived");
			if (formedSinceLast === null || corrections === null || commitmentsDue === null || archived === null) {
				return { ok: false, reason: "bad-response" };
			}
			return { ok: true, value: { scope, formedSinceLast, corrections, commitmentsDue, archived } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	async function exportDigest(space: string): Promise<NexusResult<{ digest: string; bytes: number }>> {
		try {
			if (config === null) return { ok: false, reason: "not-configured" };
			if (!validSpace(space)) return { ok: false, reason: "space-refused" };
			const sent = await execute(space, "EXPORT");
			if (!sent.ok) return sent;
			const encoded = new TextEncoder().encode(sent.value);
			return { ok: true, value: { digest: createHash("sha256").update(encoded).digest("hex"), bytes: encoded.length } };
		} catch (cause) {
			return { ok: false, reason: classify(cause) };
		}
	}

	return {
		configured: config !== null,
		health,
		executeKip,
		observe,
		recall,
		revise,
		forget,
		probe,
		attention,
		maintain,
		exportDigest,
		snapshot: (): AndaSnapshot => ({ version, lastLatencyMs, lifecycle }),
	};
}
