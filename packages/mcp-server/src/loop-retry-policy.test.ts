/**
 * `loop-retry-policy`: retry decision with exponential backoff and HITL
 * escalation. Pinned here: the delay grows exponentially with the attempt;
 * the budget exhausts into `escalateToHITL`; invalid input escalates
 * immediately; jitter is deterministic under an injected `rand`; and the
 * cap bounds the delay. Pure: no sleeps, no I/O.
 */
import { describe, expect, test } from "bun:test";
import { retryDecision, type RetryDecisionEscalate } from "./loop-retry-policy.ts";

describe("retryDecision", () => {
	test("backoff grows exponentially with the attempt", () => {
		const opts = { baseMs: 100, capMs: 10_000, jitter: 0, maxAttempts: 5 };
		expect(retryDecision(0, opts)).toEqual({ retry: true, delayMs: 100 });
		expect(retryDecision(1, opts)).toEqual({ retry: true, delayMs: 200 });
		expect(retryDecision(2, opts)).toEqual({ retry: true, delayMs: 400 });
		expect(retryDecision(3, opts)).toEqual({ retry: true, delayMs: 800 });
	});

	test("delay is capped", () => {
		const opts = { baseMs: 100, capMs: 250, jitter: 0, maxAttempts: 10 };
		expect(retryDecision(1, opts)).toEqual({ retry: true, delayMs: 200 });
		expect(retryDecision(2, opts)).toEqual({ retry: true, delayMs: 250 });
		expect(retryDecision(9, opts)).toEqual({ retry: true, delayMs: 250 });
	});

	test("exhaustion escalates to HITL", () => {
		const opts = { maxAttempts: 2 };
		expect(retryDecision(1, opts)).toEqual({ retry: true, delayMs: expect.any(Number) });
		expect(retryDecision(2, opts)).toEqual({ retry: false, escalateToHITL: true });
		expect(retryDecision(3, opts)).toEqual({ retry: false, escalateToHITL: true });
	});

	test("invalid input escalates immediately", () => {
		const escalate: RetryDecisionEscalate = { retry: false, escalateToHITL: true };
		expect(retryDecision(-1)).toEqual(escalate);
		expect(retryDecision(-100)).toEqual(escalate);
		expect(retryDecision(Number.NaN)).toEqual(escalate);
		expect(retryDecision(Number.POSITIVE_INFINITY)).toEqual(escalate);
		expect(retryDecision(1.5)).toEqual(escalate);
	});

	test("jitter is deterministic with a fixed rand", () => {
		const half = { baseMs: 100, capMs: 10_000, jitter: 0.2, rand: () => 0.5 };
		expect(retryDecision(0, half)).toEqual({ retry: true, delayMs: 100 });
		expect(retryDecision(2, half)).toEqual({ retry: true, delayMs: 400 });

		// rand = 0 scales by 1 - jitter; rand = 1 by 1 + jitter.
		const low = { baseMs: 100, capMs: 10_000, jitter: 0.2, rand: () => 0 };
		const high = { baseMs: 100, capMs: 10_000, jitter: 0.2, rand: () => 1 };
		expect(retryDecision(0, low)).toEqual({ retry: true, delayMs: 80 });
		expect(retryDecision(0, high)).toEqual({ retry: true, delayMs: 120 });

		// Same injected rand, same decision, every call.
		let calls = 0;
		const seq = {
			baseMs: 100,
			capMs: 10_000,
			jitter: 0.5,
			rand: () => {
				calls += 1;
				return 0.5;
			},
		};
		expect(retryDecision(0, seq)).toEqual(retryDecision(0, seq));
		expect(calls).toBe(2);
	});

	test("defaults retry early attempts and escalate the sixth", () => {
		expect(retryDecision(0)).toEqual({ retry: true, delayMs: expect.any(Number) });
		expect(retryDecision(4)).toEqual({ retry: true, delayMs: expect.any(Number) });
		expect(retryDecision(5)).toEqual({ retry: false, escalateToHITL: true });
	});
});
