/**
 * Remote TEI fault policy (SPE-44279, SPE-44312).
 *
 * A pure policy table for the remote text-embeddings-inference path. It maps
 * every remote failure class onto the existing closed {@link TeiReason} set
 * from `planes/tei.ts` (imported as a type only) and declares whether the
 * fault is transient (bounded retry) or terminal (fail fast).
 *
 * - Transient: `transport`, `timeout`, `dns`, `connection-refused`,
 *   `rate-limited` (429), `server` (5xx), `breaker-open`. Retry at most
 *   {@link REMOTE_TEI_MAX_ATTEMPTS} attempts with exponential backoff
 *   ({@link REMOTE_TEI_BACKOFF_BASE_MS} doubling, capped at
 *   {@link REMOTE_TEI_BACKOFF_CAP_MS}, plus jitter); a server `Retry-After`
 *   raises the delay but never above the cap.
 * - Terminal: `auth` (401/403), `input-refused` (413/422), `bad-response`
 *   (400 and malformed bodies), `model-mismatch`, `dim-mismatch`,
 *   `not-configured`. Fail fast with a single attempt: no retry, no
 *   fallback provider, and no cache write.
 *
 * Cache rule (per q4): a fault never writes the embedding cache. Only a
 * successful embed writes. In particular `model-mismatch` (the server no
 * longer serves the pinned/learned model, e.g. the expected
 * `BAAI/bge-small-en-v1.5` pin) and `dim-mismatch` (vectors whose width
 * differs from the pinned/learned dim, e.g. 384) are terminal and leave the
 * cache untouched: a wrong-model or wrong-width vector must never poison
 * later reads. Model verification itself stays owned by `planes/tei.ts`;
 * this table only classifies its verdict.
 *
 * Gating: remote use is env-gated on `SUBSTRATE_TEI_REMOTE=on` by the caller;
 * this module reads no environment and performs no I/O.
 *
 * Privacy: this module never touches tokens, embeddings, or bodies. It logs
 * nothing, and {@link describeRemoteFault} names only the fault class,
 * reason, and disposition, never values.
 */
import type { TeiReason } from "./planes/tei.ts";
import { isRecord } from "./corpus/validate.ts";

/** Attempts per request, the first included. Mirrors `MAX_ATTEMPTS` in `planes/tei.ts`. */
export const REMOTE_TEI_MAX_ATTEMPTS = 4;
/** Base backoff delay in ms. Mirrors `BACKOFF_BASE_MS` in `planes/tei.ts`. */
export const REMOTE_TEI_BACKOFF_BASE_MS = 250;
/** Backoff ceiling in ms. Mirrors `BACKOFF_CAP_MS` in `planes/tei.ts`. */
export const REMOTE_TEI_BACKOFF_CAP_MS = 4000;

/** Closed set of remote failure classes. */
export type RemoteFaultClass =
	| "transport"
	| "timeout"
	| "dns"
	| "connection-refused"
	| "rate-limited"
	| "server"
	| "breaker-open"
	| "auth"
	| "input-refused"
	| "bad-response"
	| "model-mismatch"
	| "dim-mismatch"
	| "not-configured";

/** `transient` retries within the attempt budget; `terminal` fails fast. */
export type RemoteFaultDisposition = "transient" | "terminal";

/** The static policy row for one fault class. */
export interface RemoteFaultPolicy {
	/** The existing `TeiReason` this class maps to. The reason set is closed. */
	reason: TeiReason;
	disposition: RemoteFaultDisposition;
	/** True only for transient classes. */
	retryable: boolean;
	/** Max attempts for the class: the full budget when retryable, 1 otherwise. */
	attempts: number;
}

/**
 * The policy table. `TeiReason` has no dedicated auth reason, so `auth`
 * shares `unavailable` with the transient network/server classes; the
 * disposition (terminal, no retry) is what distinguishes it.
 */
export const REMOTE_TEI_FAULT_POLICY: Record<RemoteFaultClass, RemoteFaultPolicy> = {
	transport: { reason: "unavailable", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	timeout: { reason: "timeout", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	dns: { reason: "unavailable", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	"connection-refused": { reason: "unavailable", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	"rate-limited": { reason: "unavailable", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	server: { reason: "unavailable", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	"breaker-open": { reason: "breaker-open", disposition: "transient", retryable: true, attempts: REMOTE_TEI_MAX_ATTEMPTS },
	auth: { reason: "unavailable", disposition: "terminal", retryable: false, attempts: 1 },
	"input-refused": { reason: "input-refused", disposition: "terminal", retryable: false, attempts: 1 },
	"bad-response": { reason: "bad-response", disposition: "terminal", retryable: false, attempts: 1 },
	"model-mismatch": { reason: "model-mismatch", disposition: "terminal", retryable: false, attempts: 1 },
	"dim-mismatch": { reason: "dim-mismatch", disposition: "terminal", retryable: false, attempts: 1 },
	"not-configured": { reason: "not-configured", disposition: "terminal", retryable: false, attempts: 1 },
};

/** A classified remote fault. `mayCacheWrite` is always false: faults never write the cache. */
export interface RemoteFault extends RemoteFaultPolicy {
	class: RemoteFaultClass;
	/** Parsed `Retry-After` in ms when the fault carried one, else null. */
	retryAfterMs: number | null;
	/** Always false. Only a successful embed may write the embedding cache. */
	mayCacheWrite: false;
}

const TEI_REASON_BY_NAME: Record<string, TeiReason> = {
	"not-configured": "not-configured",
	"breaker-open": "breaker-open",
	timeout: "timeout",
	unavailable: "unavailable",
	"bad-response": "bad-response",
	"model-mismatch": "model-mismatch",
	"dim-mismatch": "dim-mismatch",
	"input-refused": "input-refused",
};

function asReason(value: unknown): TeiReason | null {
	return typeof value === "string" ? (TEI_REASON_BY_NAME[value] ?? null) : null;
}

function asStatus(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

/** Follow `cause` links, cycle-safe, at most a few hops. */
function causeChain(err: unknown): unknown[] {
	const seen = new Set<unknown>();
	const chain: unknown[] = [];
	let current = err;
	for (let hop = 0; hop < 4 && current !== null && current !== undefined && !seen.has(current); hop += 1) {
		seen.add(current);
		chain.push(current);
		current = isRecord(current) ? current.cause : null;
	}
	return chain;
}

function findReason(err: unknown): TeiReason | null {
	for (const node of causeChain(err)) {
		if (isRecord(node)) {
			const direct = asReason(node.reason);
			if (direct !== null) return direct;
			const result = isRecord(node.result) ? asReason(node.result) : null;
			if (result !== null) return result;
		} else {
			const direct = asReason(node);
			if (direct !== null) return direct;
		}
	}
	return null;
}

function findStatus(err: unknown): number | null {
	for (const node of causeChain(err)) {
		if (!isRecord(node)) continue;
		for (const key of ["status", "statusCode"] as const) {
			const status = asStatus(node[key]);
			if (status !== null) return status;
		}
		const response = node.response;
		if (isRecord(response)) {
			const status = asStatus(response.status);
			if (status !== null) return status;
		}
	}
	return null;
}

function findCode(err: unknown): string | null {
	for (const node of causeChain(err)) {
		if (isRecord(node) && typeof node.code === "string" && node.code !== "") return node.code.toUpperCase();
	}
	return null;
}

function findName(err: unknown): string | null {
	for (const node of causeChain(err)) {
		if (node instanceof Error && node.name !== "") return node.name;
		if (isRecord(node) && typeof node.name === "string" && node.name !== "") return node.name;
	}
	return null;
}

function findMessage(err: unknown): string | null {
	for (const node of causeChain(err)) {
		if (node instanceof Error && node.message !== "") return node.message;
		if (isRecord(node) && typeof node.message === "string" && node.message !== "") return node.message;
	}
	return null;
}

/** `Retry-After` in whole seconds as ms; null when absent or not a plain number. */
export function retryAfterMsFromValue(value: unknown): number | null {
	const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
	if (!/^\d{1,4}$/.test(raw)) return null;
	return Number(raw) * 1000;
}

function findRetryAfterMs(err: unknown): number | null {
	for (const node of causeChain(err)) {
		if (!isRecord(node)) continue;
		const direct = retryAfterMsFromValue(node.retryAfterMs);
		if (direct !== null) return Math.min(direct, REMOTE_TEI_BACKOFF_CAP_MS);
		const headers = node.headers;
		if (isRecord(headers)) {
			const get = headers.get;
			if (typeof get === "function") {
				try {
					const parsed = retryAfterMsFromValue((get as (name: string) => unknown).call(headers, "retry-after"));
					if (parsed !== null) return Math.min(parsed, REMOTE_TEI_BACKOFF_CAP_MS);
				} catch {
					// A hostile headers object must not break classification.
				}
			} else {
				for (const key of ["retry-after", "Retry-After", "RETRY-AFTER"] as const) {
					const parsed = retryAfterMsFromValue(headers[key]);
					if (parsed !== null) return Math.min(parsed, REMOTE_TEI_BACKOFF_CAP_MS);
				}
			}
		}
		const response = node.response;
		if (isRecord(response)) {
			const inner = isRecord(response.headers) ? response.headers : null;
			if (inner !== null) {
				const get = inner.get;
				if (typeof get === "function") {
					try {
						const parsed = retryAfterMsFromValue((get as (name: string) => unknown).call(inner, "retry-after"));
						if (parsed !== null) return Math.min(parsed, REMOTE_TEI_BACKOFF_CAP_MS);
					} catch {
						// A hostile headers object must not break classification.
					}
				}
			}
		}
	}
	return null;
}

function classFromReason(reason: TeiReason): RemoteFaultClass {
	switch (reason) {
		case "breaker-open":
			return "breaker-open";
		case "timeout":
			return "timeout";
		case "model-mismatch":
			return "model-mismatch";
		case "dim-mismatch":
			return "dim-mismatch";
		case "input-refused":
			return "input-refused";
		case "bad-response":
			return "bad-response";
		case "not-configured":
			return "not-configured";
		case "unavailable":
			return "transport";
	}
}

function classFromStatus(status: number): RemoteFaultClass {
	if (status === 429) return "rate-limited";
	if (status >= 500) return "server";
	if (status === 401 || status === 403) return "auth";
	if (status === 413 || status === 422) return "input-refused";
	if (status === 408) return "timeout";
	return "bad-response";
}

function classFromCode(code: string): RemoteFaultClass | null {
	switch (code) {
		case "ECONNREFUSED":
			return "connection-refused";
		case "ENOTFOUND":
		case "EAI_AGAIN":
		case "EAI_NONAME":
		case "ENODATA":
		case "ENOTCONN":
			return "dns";
		case "ETIMEDOUT":
		case "ESOCKETTIMEDOUT":
			return "timeout";
		case "ECONNRESET":
		case "EPIPE":
		case "ENETUNREACH":
		case "EHOSTUNREACH":
		case "ENETDOWN":
		case "ENETRESET":
		case "ECONNABORTED":
			return "transport";
		default:
			return null;
	}
}

function classFromName(name: string): RemoteFaultClass | null {
	switch (name) {
		case "BreakerOpenError":
			return "breaker-open";
		case "TimeoutError":
		case "AbortError":
			return "timeout";
		case "TypeError":
			return "transport";
		default:
			return null;
	}
}

/**
 * Last-resort message sniffing. Only stable, value-free tokens are matched;
 * the message itself is never copied into the result, so hostnames, tokens,
 * embeddings, and bodies cannot leak through classification.
 */
function classFromMessage(message: string): RemoteFaultClass | null {
	if (/breaker.?open/i.test(message)) return "breaker-open";
	if (/model.?mismatch|unexpected.?model|model_id/i.test(message)) return "model-mismatch";
	if (/dim(ension)?.?mismatch|embedding.?dimension/i.test(message)) return "dim-mismatch";
	if (/ECONNREFUSED/i.test(message)) return "connection-refused";
	if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) return "dns";
	if (/\b429\b|too many requests/i.test(message)) return "rate-limited";
	if (/\b5\d\d\b/.test(message)) return "server";
	if (/\b40[13]\b|unauthori[sz]ed|forbidden/i.test(message)) return "auth";
	if (/\b41[32]\b|payload too large|unprocessable/i.test(message)) return "input-refused";
	if (/timed? ?out|aborted?|aborterror/i.test(message)) return "timeout";
	return null;
}

function build(faultClass: RemoteFaultClass, retryAfterMs: number | null): RemoteFault {
	return { class: faultClass, ...REMOTE_TEI_FAULT_POLICY[faultClass], retryAfterMs, mayCacheWrite: false };
}

/**
 * Classify a remote TEI failure. Pure and total: never throws, never logs,
 * and never carries values (no tokens, embeddings, bodies, URLs, or backend
 * messages) into the result. Unrecognised input answers `transport` /
 * `unavailable` (transient) so the caller retries within budget and then
 * reports `unavailable`, matching the client's treatment of unknown fetch
 * failures.
 */
export function classifyRemoteFault(err: unknown): RemoteFault {
	try {
		const retryAfterMs = findRetryAfterMs(err);
		const reason = findReason(err);
		if (reason !== null) return build(classFromReason(reason), retryAfterMs);
		const status = findStatus(err);
		if (status !== null) return build(classFromStatus(status), retryAfterMs);
		const code = findCode(err);
		if (code !== null) {
			const mapped = classFromCode(code);
			if (mapped !== null) return build(mapped, retryAfterMs);
		}
		const name = findName(err);
		if (name !== null) {
			const mapped = classFromName(name);
			if (mapped !== null) return build(mapped, retryAfterMs);
		}
		const message = findMessage(err);
		if (message !== null) {
			const mapped = classFromMessage(message);
			if (mapped !== null) return build(mapped, retryAfterMs);
		}
		return build("transport", retryAfterMs);
	} catch {
		return build("transport", null);
	}
}

/**
 * Delay before retry number `attempt` (0-based): exponential from
 * {@link REMOTE_TEI_BACKOFF_BASE_MS}, capped at
 * {@link REMOTE_TEI_BACKOFF_CAP_MS}, with equal jitter. Mirrors `backoffMs`
 * in `planes/tei.ts`. Pure and total: invalid input falls back to the base
 * delay, and `random` is clamped into `[0, 1)`.
 */
export function remoteTeiBackoffMs(attempt: number, random: number = Math.random()): number {
	const step = Number.isInteger(attempt) && attempt >= 0 ? Math.min(attempt, 30) : 0;
	const rand = Number.isFinite(random) ? Math.min(Math.max(random, 0), 0.999999999) : 0;
	const ceiling = Math.min(REMOTE_TEI_BACKOFF_CAP_MS, REMOTE_TEI_BACKOFF_BASE_MS * 2 ** step);
	return Math.floor(ceiling / 2 + (ceiling / 2) * rand);
}

/**
 * The delay before retry number `attempt`: the backoff raised to the parsed
 * `Retry-After` when one was carried, never above the cap. Terminal faults
 * must not call this (their policy answers a single attempt); it returns 0
 * for them so a misuse fails fast instead of sleeping.
 */
export function remoteTeiRetryDelayMs(fault: RemoteFault, attempt: number, random: number = Math.random()): number {
	if (!fault.retryable) return 0;
	const backoff = remoteTeiBackoffMs(attempt, random);
	if (fault.retryAfterMs === null) return backoff;
	return Math.min(REMOTE_TEI_BACKOFF_CAP_MS, Math.max(backoff, fault.retryAfterMs));
}

/** True for terminal faults: fail fast with one attempt, no fallback, no cache write. */
export function isRemoteTeiTerminal(fault: RemoteFault): boolean {
	return fault.disposition === "terminal";
}

/**
 * Name the fault without values: `remote-tei <class> (<reason>, <disposition>)`.
 * Safe to log; it carries no token, embedding, body, URL, or backend message.
 */
export function describeRemoteFault(fault: RemoteFault): string {
	return `remote-tei ${fault.class} (${fault.reason}, ${fault.disposition})`;
}
