import { describe, expect, test } from "bun:test";
import { gatherLagRows } from "./gather.ts";
import { LAG_BUDGET_S, LAG_PLANES, lagRow, outboxFreshAt, warehouseFreshAt } from "./lag.ts";

const CHECKED = "2026-12-22T00:00:00.000Z";
const NOW = Date.parse(CHECKED);

describe("per-plane lag rows (XFD-32)", () => {
	test("each derived plane is judged against its own budget: at it ok, past it stale", () => {
		for (const plane of LAG_PLANES) {
			const budget = plane === "databend" ? 86_400 : LAG_BUDGET_S[plane];
			expect(lagRow(plane, NOW - budget * 1000, CHECKED, budget)).toEqual({ resource: plane, state: "ok", lagS: budget, budgetS: budget, source: `${plane}.sync`, checkedAt: CHECKED });
			expect(lagRow(plane, NOW - (budget + 1) * 1000, CHECKED, budget)).toMatchObject({ state: "stale", lagS: budget + 1 });
		}
	});

	test("no reading is unknown, and a stamp from the future is degraded-skew, never a lag of zero", () => {
		expect(lagRow("qdrant", null, CHECKED, 900)).toMatchObject({ state: "unknown", lagS: null });
		expect(lagRow("qdrant", Number.NaN, CHECKED, 900)).toMatchObject({ state: "unknown", lagS: null });
		expect(lagRow("databend", NOW + 3_600_000, CHECKED, 86_400)).toMatchObject({ state: "degraded-skew", lagS: null });
		// Skew under the threshold is ordinary jitter.
		expect(lagRow("databend", NOW + 1000, CHECKED, 86_400)).toMatchObject({ state: "ok", lagS: 0 });
	});

	test("the outbox backlog as a relay-fed plane's freshness", () => {
		expect(outboxFreshAt({ pending: 0, oldestCreatedAt: null, relayDrained: true }, NOW)).toBe(NOW);
		expect(outboxFreshAt({ pending: 2, oldestCreatedAt: "2026-12-21T23:58:00.000Z", relayDrained: true }, NOW)).toBe(NOW - 120_000);
		expect(outboxFreshAt({ pending: 2, oldestCreatedAt: null, relayDrained: true }, NOW)).toBeNull();
		expect(outboxFreshAt({ pending: 0, oldestCreatedAt: null, relayDrained: false }, NOW)).toBeNull();
	});

	test("warehouseFreshAt refuses crafted database identifiers instead of interpolating them", async () => {
		for (const database of ["x; DROP TABLE y", "x`", "db-name", "a.b"]) {
			const fake = { snapshot: () => ({ database }), query: async () => ({ ok: true as const, rows: [{ fresh_us: "0" }] }) };
			expect(warehouseFreshAt(fake as never)).rejects.toThrow("invalid database identifier");
		}
	});

	test("the gather gives every configured plane a row and bounds each read by itself", async () => {
		const rows = await gatherLagRows(
			{
				databend: async () => NOW - 1000,
				redpanda: async () => {
					throw new Error("postgres://user:secret@host refused");
				},
				qdrant: () => new Promise<never>(() => {}),
			},
			{ checkedAt: CHECKED, databendBudgetS: 86_400, deadlineMs: 10 },
		);
		expect(rows.map((row) => [row.resource, row.state])).toEqual([["databend", "ok"], ["redpanda", "unknown"], ["qdrant", "unknown"]]);
		expect(JSON.stringify(rows)).not.toContain("secret");
	});
});
