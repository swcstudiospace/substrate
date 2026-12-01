/**
 * `loop-anchor-economics`: anchor lag, the backlog alarm, and the devnet cost
 * echo.
 *
 * Proved here: lag is the exact difference between anchoring and gating; the
 * alarm fires on a batch older than the 1 hour SLO and on more than 10
 * pending batches; a small, fresh backlog is quiet; an empty backlog is
 * count 0 and not alarmed; and the cost is the input echoed back.
 */
import { describe, expect, test } from "bun:test";
import { ANCHOR_BACKLOG_LIMIT, ANCHOR_LAG_SLO_MS, anchorBacklogAlarm, anchorCost, anchorLag } from "./loop-anchor-economics.ts";

const NOW_MS = 1_700_000_000_000;

describe("anchorLag", () => {
	test("lag is the exact difference between anchored and gate time", () => {
		expect(anchorLag({ gateAtMs: 1_000, anchoredAtMs: 4_500 })).toBe(3_500);
	});

	test("a batch anchored at the gate has zero lag", () => {
		expect(anchorLag({ gateAtMs: NOW_MS, anchoredAtMs: NOW_MS })).toBe(0);
	});
});

describe("anchorBacklogAlarm", () => {
	test("alarms on a batch older than the lag SLO", () => {
		const result = anchorBacklogAlarm([{ enqueuedAtMs: NOW_MS - ANCHOR_LAG_SLO_MS - 1 }], NOW_MS);
		expect(result).toEqual({ count: 1, oldestAgeMs: ANCHOR_LAG_SLO_MS + 1, alarmed: true });
	});

	test("alarms on more than 10 pending batches", () => {
		const pending = Array.from({ length: ANCHOR_BACKLOG_LIMIT + 1 }, () => ({ enqueuedAtMs: NOW_MS - 1_000 }));
		const result = anchorBacklogAlarm(pending, NOW_MS);
		expect(result.count).toBe(ANCHOR_BACKLOG_LIMIT + 1);
		expect(result.oldestAgeMs).toBe(1_000);
		expect(result.alarmed).toBe(true);
	});

	test("a small, fresh backlog is quiet", () => {
		const result = anchorBacklogAlarm([{ enqueuedAtMs: NOW_MS - 60_000 }, { enqueuedAtMs: NOW_MS - 30_000 }], NOW_MS);
		expect(result).toEqual({ count: 2, oldestAgeMs: 60_000, alarmed: false });
	});

	test("exactly 10 fresh batches and a batch exactly at the SLO are quiet", () => {
		const pending = Array.from({ length: ANCHOR_BACKLOG_LIMIT }, () => ({ enqueuedAtMs: NOW_MS - 1_000 }));
		expect(anchorBacklogAlarm(pending, NOW_MS).alarmed).toBe(false);
		expect(anchorBacklogAlarm([{ enqueuedAtMs: NOW_MS - ANCHOR_LAG_SLO_MS }], NOW_MS).alarmed).toBe(false);
	});

	test("an empty backlog is count 0 and not alarmed", () => {
		expect(anchorBacklogAlarm([], NOW_MS)).toEqual({ count: 0, oldestAgeMs: 0, alarmed: false });
	});

	test("custom SLO and limit override the q3 defaults", () => {
		const pending = [{ enqueuedAtMs: NOW_MS - 5_000 }];
		expect(anchorBacklogAlarm(pending, NOW_MS, 4_000).alarmed).toBe(true);
		expect(anchorBacklogAlarm(pending, NOW_MS, 3_600_000, 0).alarmed).toBe(true);
	});
});

describe("anchorCost", () => {
	test("echoes latency and the rate-limited flag", () => {
		expect(anchorCost({ latencyMs: 250, rateLimited: true })).toEqual({ latencyMs: 250, rateLimited: true });
		expect(anchorCost({ latencyMs: 0, rateLimited: false })).toEqual({ latencyMs: 0, rateLimited: false });
	});
});
