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
import {
	ANCHOR_BACKLOG_LIMIT,
	ANCHOR_LAG_SLO_MS,
	anchorAutomation,
	anchorBacklogAlarm,
	anchorCost,
	anchorEconomicsSection,
	anchorGapAlert,
	anchorLag,
	type AnchorEconomicsState,
} from "./loop-anchor-economics.ts";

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

describe("anchorAutomation", () => {
	const HOUR = "2026-10-26T00:00:00.000Z";

	function state(overrides: Partial<AnchorEconomicsState> = {}): AnchorEconomicsState {
		return {
			hour: HOUR,
			hourClosed: true,
			alreadyLanded: false,
			enabled: true,
			lagMs: 60_000,
			pendingCount: 1,
			backlogAlarmed: false,
			rateLimited: false,
			lastFailure: null,
			...overrides,
		};
	}

	test("a missed hour surfaces exactly one board finding with hour + cause", () => {
		const decision = anchorAutomation(state({ rateLimited: true, lagMs: ANCHOR_LAG_SLO_MS + 1 }));
		expect(decision.action).toBe("skip");
		expect(decision.findings).toEqual([{ severity: "warn", hour: HOUR, cause: "rate limited" }]);
	});

	test("a failed last attempt surfaces exactly one error finding with the cause", () => {
		const decision = anchorAutomation(state({ lastFailure: "send-failed: rpc down" }));
		expect(decision.action).toBe("skip");
		expect(decision.findings).toEqual([{ severity: "error", hour: HOUR, cause: "send-failed: rpc down" }]);
	});

	test("a due hour with clear economics submits with no finding", () => {
		const decision = anchorAutomation(state());
		expect(decision.action).toBe("submit");
		expect(decision.findings).toEqual([]);
		expect(decision.reason).toContain(HOUR);
	});

	test("disabled, open and already-landed hours skip with no finding", () => {
		for (const overrides of [{ enabled: false }, { hourClosed: false }, { alreadyLanded: true }] as const) {
			const decision = anchorAutomation(state(overrides));
			expect(decision.action).toBe("skip");
			expect(decision.findings).toEqual([]);
		}
	});
});

describe("anchorEconomicsSection", () => {
	test("renders the live lag and the last failure", () => {
		const section = anchorEconomicsSection({ lagMs: 3_600_000, lastFailure: "send-failed: rpc down", pendingCount: 3, backlogAlarmed: false });
		expect(section).toContain("## Anchor economics");
		expect(section).toContain("- lag: 3600000ms");
		expect(section).toContain("- last failure: send-failed: rpc down");
		expect(section).toContain("- pending: 3");
	});

	test("renders no failure and flags an alarmed backlog", () => {
		const section = anchorEconomicsSection({ lagMs: 0, lastFailure: null, pendingCount: 11, backlogAlarmed: true });
		expect(section).toContain("- lag: 0ms");
		expect(section).toContain("- last failure: none");
		expect(section).toContain("- pending: 11 (backlog alarmed)");
	});

	test("a null view renders empty (fail-open)", () => {
		expect(anchorEconomicsSection(null)).toBe("");
	});
});

describe("anchorGapAlert (XFD-67)", () => {
	const H = Date.UTC(2026, 11, 21, 9);
	test("a newest anchor older than two hours is one alert that holds counts only", () => {
		const alert = anchorGapAlert({ lagHours: 561, uncovered: 48, more: true }, H + 20 * 60_000);
		expect(alert).toEqual({ subject: "fabric.alert.anchor.gap", dedupeKey: "anchor-gap:2026-11-28T00:00:00.000Z", payload: { gap_hours: 561, uncovered_hours: 48, more: true } });
	});
	test("the key names the gap, not its length, so a gap that grows is still one alert", () => {
		const later = anchorGapAlert({ lagHours: 564, uncovered: 48, more: true }, H + 3 * 3_600_000);
		expect(later?.dedupeKey).toBe("anchor-gap:2026-11-28T00:00:00.000Z");
	});
	test("two hours or less, or a ledger that was never anchored, is no gap", () => {
		for (const lagHours of [0, 1, 2, null]) expect(anchorGapAlert({ lagHours, uncovered: 3, more: false }, H)).toBeNull();
		expect(anchorGapAlert({ lagHours: 3, uncovered: 0, more: false }, H)).not.toBeNull();
	});
});
