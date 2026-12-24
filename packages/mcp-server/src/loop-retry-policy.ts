/**
 * Compatibility shim (F-3): pure loop retry policy. The canonical
 * `DEFAULT_MAX_ATTEMPTS` now lives in `fabric-consumer.ts`; this module
 * re-exports it and keeps `retryDecision` importable for existing callers
 * instead of breaking them at import time after the original file's removal.
 * Both the current shape `retryDecision({attempts,maxAttempts})` /
 * `retryDecision(attempt, maxOverride)` and the legacy shape
 * `retryDecision(attempt, {maxAttempts,baseMs,capMs,jitter,rand})` returning
 * `{retry,delayMs}` / `{retry:false,escalateToHITL}` are supported; the
 * result always carries both sets of fields.
 */
export { DEFAULT_MAX_ATTEMPTS } from "./fabric-consumer.ts";
import { DEFAULT_MAX_ATTEMPTS } from "./fabric-consumer.ts";
import { outboxBackoffMs } from "./outbox-file.ts";

export interface RetryDecisionInput {
	attempts: number;
	maxAttempts?: number;
	baseMs?: number;
	capMs?: number;
	jitter?: boolean | number;
	rand?: () => number;
}

export interface RetryDecisionOptions {
	maxAttempts?: number;
	baseMs?: number;
	capMs?: number;
	jitter?: boolean | number;
	rand?: () => number;
}

export interface RetryDecision {
	retry: boolean;
	exhausted: boolean;
	attempts: number;
	maxAttempts: number;
	action: "retry" | "dead-letter";
	/** Legacy field: backoff before the next attempt (0 when exhausted). */
	delayMs: number;
	/** Legacy field: true when the budget is spent and a human must take over. */
	escalateToHITL: boolean;
}

function legacyDelay(attempts: number, opts: RetryDecisionOptions): number {
	const baseMs = opts.baseMs ?? 200;
	const capMs = opts.capMs ?? 5_000;
	// jitter:false (or 0) pins the random factor to the centre, i.e. no jitter.
	const rand = opts.jitter === false || opts.jitter === 0 ? () => 0.5 : (opts.rand ?? Math.random);
	return outboxBackoffMs(Math.max(0, attempts - 1), { base: baseMs, cap: capMs }, rand);
}

/** Decide whether another attempt is allowed: attempts already spent < maxAttempts retries. */
export function retryDecision(input: RetryDecisionInput | number, maxOverride?: number): RetryDecision;
export function retryDecision(attempt: number, opts: RetryDecisionOptions): RetryDecision;
export function retryDecision(input: RetryDecisionInput | number, maxOverride?: number | RetryDecisionOptions): RetryDecision {
	const attempts = typeof input === "number" ? input : input.attempts;
	const opts: RetryDecisionOptions =
		typeof maxOverride === "object" && maxOverride !== null
			? maxOverride
			: typeof input === "number"
				? { ...(typeof maxOverride === "number" ? { maxAttempts: maxOverride } : {}) }
				: { maxAttempts: typeof maxOverride === "number" ? maxOverride : input.maxAttempts, baseMs: input.baseMs, capMs: input.capMs, jitter: input.jitter, rand: input.rand };
	const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
	const exhausted = attempts >= maxAttempts;
	return {
		retry: !exhausted,
		exhausted,
		attempts,
		maxAttempts,
		action: exhausted ? "dead-letter" : "retry",
		delayMs: exhausted ? 0 : legacyDelay(attempts, opts),
		escalateToHITL: exhausted,
	};
}

export default retryDecision;
