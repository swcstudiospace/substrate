/**
 * Loop retry policy (FSM enhancements C4): exponential backoff with jitter and
 * a human-in-the-loop escalation once the attempt budget is spent.
 *
 * `retryDecision(attempt, opts)` is pure: it never sleeps, never performs I/O,
 * and never throws. `attempt` is the zero-based count of attempts already made
 * (0 is the first failure). While `attempt < maxAttempts` it answers
 * `{ retry: true, delayMs }` with `delayMs = min(capMs, baseMs * 2^attempt)`
 * scaled by a jitter factor in `[1 - jitter, 1 + jitter]`: the factor is
 * `1 - jitter + 2 * jitter * rand()`, so `jitter: 0` disables it and an
 * injected `rand` (default `Math.random`) makes the delay deterministic in
 * tests. Once `attempt >= maxAttempts` the budget is exhausted and it answers
 * `{ retry: false, escalateToHITL: true }`. An invalid `attempt` (negative,
 * non-finite, or non-integer) escalates immediately.
 */

/** Default attempt budget: attempts 0..4 retry, attempt 5 escalates. */
export const DEFAULT_MAX_ATTEMPTS = 5;
/** Default base delay for attempt 0, in milliseconds. */
export const DEFAULT_BASE_MS = 1_000;
/** Default delay ceiling, in milliseconds. */
export const DEFAULT_CAP_MS = 30_000;
/** Default jitter fraction: ±20 %, matching the outbox backoff convention. */
export const DEFAULT_JITTER = 0.2;

/** Options for {@link retryDecision}. Every field is optional. */
export interface RetryPolicyOptions {
	/** How many attempts may retry before escalation; attempt `maxAttempts` and beyond escalate. */
	maxAttempts?: number;
	/** Base delay for attempt 0, in milliseconds. */
	baseMs?: number;
	/** Delay ceiling, in milliseconds. */
	capMs?: number;
	/** Jitter fraction in `[0, 1]`: the delay scales by up to ±this fraction. */
	jitter?: number;
	/** Random source in `[0, 1)`; inject a fixed function for determinism. */
	rand?: () => number;
}

/** Retry the attempt after `delayMs` milliseconds. */
export interface RetryDecisionRetry {
	retry: true;
	delayMs: number;
}

/** The budget is spent (or the input was invalid): escalate to a human. */
export interface RetryDecisionEscalate {
	retry: false;
	escalateToHITL: true;
}

export type RetryDecision = RetryDecisionRetry | RetryDecisionEscalate;

/** Finite-number fallback for a policy field. */
function num(value: number | undefined, fallback: number): number {
	return value === undefined || !Number.isFinite(value) ? fallback : value;
}

/**
 * Decide whether loop attempt `attempt` (zero-based) retries. Pure and total:
 * invalid input escalates rather than throwing.
 */
export function retryDecision(attempt: number, opts: RetryPolicyOptions = {}): RetryDecision {
	if (!Number.isInteger(attempt) || attempt < 0) {
		return { retry: false, escalateToHITL: true };
	}
	const maxAttempts = num(opts.maxAttempts, DEFAULT_MAX_ATTEMPTS);
	if (attempt >= maxAttempts) {
		return { retry: false, escalateToHITL: true };
	}
	const baseMs = Math.max(0, num(opts.baseMs, DEFAULT_BASE_MS));
	const capMs = Math.max(0, num(opts.capMs, DEFAULT_CAP_MS));
	// Clamp the exponent so `2 ** attempt` stays finite for huge attempt counts.
	const exponent = Math.min(attempt, 30);
	const backoff = Math.min(baseMs * 2 ** exponent, capMs);
	const jitter = Math.min(1, Math.max(0, num(opts.jitter, DEFAULT_JITTER)));
	const rand = opts.rand ?? Math.random;
	const r = rand();
	const factor = 1 - jitter + 2 * jitter * (Number.isFinite(r) ? r : 0.5);
	const delayMs = Math.round(backoff * factor);
	return { retry: true, delayMs: Math.max(0, delayMs) };
}
