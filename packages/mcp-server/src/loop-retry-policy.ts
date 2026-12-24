/**
 * Compatibility shim (F-3): pure loop retry policy. The canonical
 * `DEFAULT_MAX_ATTEMPTS` now lives in `fabric-consumer.ts`; this module
 * re-exports it and keeps `retryDecision` importable for existing callers
 * instead of breaking them at import time after the original file's removal.
 */
export { DEFAULT_MAX_ATTEMPTS } from "./fabric-consumer.ts";
import { DEFAULT_MAX_ATTEMPTS } from "./fabric-consumer.ts";

export interface RetryDecisionInput {
	attempts: number;
	maxAttempts?: number;
}

export interface RetryDecision {
	retry: boolean;
	exhausted: boolean;
	attempts: number;
	maxAttempts: number;
	action: "retry" | "dead-letter";
}

/** Decide whether another attempt is allowed: attempts already spent < maxAttempts retries. */
export function retryDecision(input: RetryDecisionInput | number, maxOverride?: number): RetryDecision {
	const attempts = typeof input === "number" ? input : input.attempts;
	const maxAttempts = maxOverride ?? (typeof input === "number" ? undefined : input.maxAttempts) ?? DEFAULT_MAX_ATTEMPTS;
	const exhausted = attempts >= maxAttempts;
	return { retry: !exhausted, exhausted, attempts, maxAttempts, action: exhausted ? "dead-letter" : "retry" };
}

export default retryDecision;
