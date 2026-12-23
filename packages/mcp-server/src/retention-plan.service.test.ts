/**
 * The retention plan (G18, SPE-52835) at the service seam: operators only, off refused typed, a ledger that fails is 503, and nothing is ever written. Over a fake ledger with a census.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const DAY = 86_400_000;

class CensusLedger extends FakeLedger {
	fail: string | null = null;
	asked: number[] = [];
	async eventKindCensus(cutoffMs: (kind: string) => number | null) {
		if (this.fail !== null) throw new Error(this.fail);
		const now = Date.now();
		const rows = [
			{ kind: "note", total: 10, oldestMs: now - 200 * DAY, beyondWindow: 0 },
			{ kind: "tool.call", total: 4, oldestMs: now - 20 * DAY, beyondWindow: 0 },
		];
		for (const row of rows) {
			const cutoff = cutoffMs(row.kind);
			if (cutoff !== null) this.asked.push(Math.round((now - cutoff) / DAY));
			row.beyondWindow = row.kind === "note" ? 6 : 3;
		}
		return rows;
	}
}

function make(env: Record<string, string>) {
	const ledger = new CensusLedger();
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

describe("retention_plan", () => {
	test("off is refused typed; on needs an operator", async () => {
		expect((await make({}).substrate.retentionPlanReply(true)).body).toMatchObject({ error: "retention-plan.disabled" });
		const { substrate } = make({ SUBSTRATE_RETENTION_PLAN: "on" });
		expect(await substrate.retentionPlanReply(false)).toMatchObject({ status: 403, body: { error: "operator-required" } });
	});

	test("an operator gets the plan, with each kind's own window asked of the ledger, and nothing is written", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_RETENTION_PLAN: "on", SUBSTRATE_RETENTION_PLAN_DAYS: "30", SUBSTRATE_RETENTION_PLAN_KINDS: '{"tool.call": 7}' });
		const before = ledger.events.length;
		const reply = await substrate.retentionPlanReply(true);
		expect(reply.status).toBe(200);
		expect(reply.body).toMatchObject({ ok: true, destructive: false, default_days: 30, totals: { events: 14, beyond_window: 9 } });
		const rows = reply.body["rows"] as Array<{ kind: string; window_days: number; beyond_window: number }>;
		expect(rows.map((row) => [row.kind, row.window_days, row.beyond_window])).toEqual([["note", 30, 6], ["tool.call", 7, 3]]);
		expect(ledger.asked.sort((a, b) => a - b)).toEqual([7, 30]);
		expect(ledger.events.length).toBe(before);
	});

	test("a ledger that fails is 503, never an empty plan", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_RETENTION_PLAN: "on" });
		ledger.fail = "ledger down";
		const reply = await substrate.retentionPlanReply(true);
		expect(reply).toMatchObject({ status: 503, body: { ok: false, error: "retention-plan.unavailable" } });
		expect(reply.body).not.toHaveProperty("rows");
	});
});
