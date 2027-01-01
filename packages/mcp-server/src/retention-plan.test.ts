import { describe, expect, test } from "bun:test";
import { planRetention, retentionFromEnv, windowDaysFor } from "./retention-plan.ts";

const NOW = Date.parse("2026-12-20T00:00:00.000Z");
const DAY = 86_400_000;

describe("retentionFromEnv", () => {
	test("off unless on/1/true/yes; the default window is 90 days and a per-kind override wins", () => {
		expect(retentionFromEnv({}).enabled).toBe(false);
		expect(retentionFromEnv({ SUBSTRATE_RETENTION_PLAN: "true" }).enabled).toBe(true);
		expect(retentionFromEnv({ SUBSTRATE_RETENTION_PLAN: "enabled" }).enabled).toBe(false);
		const policy = retentionFromEnv({ SUBSTRATE_RETENTION_PLAN: " ON ", SUBSTRATE_RETENTION_PLAN_DAYS: "30", SUBSTRATE_RETENTION_PLAN_KINDS: '{"tool.call": 7}' });
		expect(policy).toMatchObject({ enabled: true, defaultDays: 30, perKind: { "tool.call": 7 }, problems: [] });
		expect(windowDaysFor(policy, "tool.call")).toBe(7);
		expect(windowDaysFor(policy, "note")).toBe(30);
		expect(retentionFromEnv({}).defaultDays).toBe(90);
	});

	test("a malformed setting is ignored and named, never half-applied", () => {
		const policy = retentionFromEnv({ SUBSTRATE_RETENTION_PLAN_DAYS: "soon", SUBSTRATE_RETENTION_PLAN_KINDS: '{"nonsense": 5, "note": 0, "warning": 14}' });
		expect(policy.defaultDays).toBe(90);
		expect(policy.perKind).toEqual({ warning: 14 });
		expect(policy.problems).toHaveLength(3);
		expect(retentionFromEnv({ SUBSTRATE_RETENTION_PLAN_KINDS: "[1]" }).problems).toEqual(["SUBSTRATE_RETENTION_PLAN_KINDS is not a JSON object of kind to days, so every kind uses the default"]);
		expect(retentionFromEnv({ SUBSTRATE_RETENTION_PLAN_DAYS: "999999" }).defaultDays).toBe(3650);
	});
});

describe("planRetention", () => {
	const policy = retentionFromEnv({ SUBSTRATE_RETENTION_PLAN: "on", SUBSTRATE_RETENTION_PLAN_DAYS: "30" });

	test("rows are the kinds that have events, biggest tier-out first, with shares and ages", () => {
		const plan = planRetention(
			[
				{ kind: "note", total: 100, oldestMs: NOW - 200 * DAY, beyondWindow: 40 },
				{ kind: "tool.call", total: 10, oldestMs: NOW - 5 * DAY, beyondWindow: 0 },
				{ kind: "warning", total: 0, oldestMs: null, beyondWindow: 0 },
				{ kind: "session.start", total: 50, oldestMs: NOW - 90 * DAY, beyondWindow: 45 },
			],
			policy,
			NOW,
		);
		expect(plan.destructive).toBe(false);
		expect(plan.rows.map((row) => row.kind)).toEqual(["session.start", "note", "tool.call"]);
		expect(plan.rows[1]).toMatchObject({ kind: "note", window_days: 30, total: 100, beyond_window: 40, within_window: 60, oldest_age_days: 200, moves_share: 0.4 });
		expect(plan.totals).toEqual({ events: 160, beyond_window: 85, moves_share: 0.5313 });
		expect(plan.note).toContain("nothing was moved");
	});

	test("an empty ledger is an empty plan, not a division by zero", () => {
		expect(planRetention([], policy, NOW)).toMatchObject({ rows: [], totals: { events: 0, beyond_window: 0, moves_share: 0 } });
	});

	test("a per-kind window is used for that kind's row", () => {
		const custom = retentionFromEnv({ SUBSTRATE_RETENTION_PLAN_KINDS: '{"tool.call": 7}' });
		expect(planRetention([{ kind: "tool.call", total: 4, oldestMs: NOW - DAY, beyondWindow: 1 }], custom, NOW).rows[0]?.window_days).toBe(7);
	});
});
