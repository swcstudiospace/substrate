import { describe, expect, test } from "bun:test";
import { BATCH4 } from "./batch4.ts";
import type { EventFacts, EventWindow } from "./sources.ts";
import { gone, NOW, ok, run } from "./testkit.ts";

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

const event = (over: Partial<EventFacts>): EventFacts => ({
	ts: "2026-03-01T11:00:00.000Z", surface: "omp", kind: "note", session_id: null, graph_id: null, node_id: null, repo: null,
	summary: "", action: null, outcome: null, tool: null, duration_ms: null, recall5: null, ...over,
});

const jobs = (uncovered_hours: number) => () => ok({ anchor_lag_hours: 4, uncovered_hours, more: false, newest_anchored_hour: "2026-03-01T08:00:00.000Z", last_archive_day: "2026-02-28" });
const outbox = () => ok({ pending: 5, oldest_created_at: "2026-03-01T11:59:00.000Z", relay_drained: false });
const census = () => ok({ rows: [{ kind: "note", window_days: 30, total: 60, beyond_window: 30, oldest_age_days: 90, moves_share: 0.5 }, { kind: "tool.call", window_days: 7, total: 40, beyond_window: 35, oldest_age_days: 50, moves_share: 0.875 }] });

describe("batch 4 insights", () => {
	test("the eight ids are exported once each", () => {
		expect(new Set(BATCH4.map((insight) => insight.id)).size).toBe(8);
	});

	test("the gap forecast counts the active hours after the newest anchor", async () => {
		let asked: EventWindow | undefined;
		const result = await answer("ledger-gap-forecast", {
			ledgerJobs: jobs(2),
			events: (window) => {
				asked = window;
				return ok([event({ ts: "2026-03-01T11:10:00.000Z" }), event({ ts: "2026-03-01T11:00:00.000Z" }), event({ ts: "2026-03-01T10:00:00.000Z" })]);
			},
		});
		expect(asked?.sinceMs).toBe(Date.parse("2026-03-01T09:00:00.000Z"));
		expect(result.rows).toEqual([{ newest_anchored_hour: "2026-03-01T08:00:00.000Z", anchor_lag_hours: 4, uncovered_hours: 2, last_archive_day: "2026-02-28", events_since_anchor: 3, unanchored_active_hours: 2, events_per_hour: 1.5, forecast: "gap-growing" }]);
	});

	test("the gap forecast is partial without events and unavailable without ledger jobs", async () => {
		const partial = await answer("ledger-gap-forecast", { ledgerJobs: jobs(0), events: () => gone("all-repos-not-granted") });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]).toMatchObject({ events_since_anchor: null, forecast: "lagging" });
		expect((await answer("ledger-gap-forecast")).state).toBe("unavailable");
	});

	test("consumers older than the outbox's oldest row are marked behind it", async () => {
		const consumer = (name: string, lag_seconds: number) => ({ surface: "omp", name, programme: "p", state: "lagging", lag_events: 2, lag_seconds });
		const result = await answer("outbox-vs-consumer-lag", { outboxLag: outbox, consumerLags: () => ok([consumer("fast", 10), consumer("slow", 600)]) });
		expect(result.rows.map((row) => [row["name"], row["lag_seconds"], row["behind_outbox"]])).toEqual([["relay", 60, null], ["slow", 600, true], ["fast", 10, false]]);
		const partial = await answer("outbox-vs-consumer-lag", { consumerLags: () => ok([consumer("fast", 10)]) });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]?.["behind_outbox"]).toBeNull();
	});

	test("dead letters differing only in ids are one root cause", async () => {
		const letter = (session_id: string, last_reason: string, attempts: number, dead_at: string) => ({ cause: "exhausted", attempts, last_reason, dead_at, session_id });
		const result = await answer("dead-letter-root-cause", {
			deadLetters: () => ok([letter("s1", "timeout after 1500 ms", 3, "2026-02-02T00:00:00.000Z"), letter("s2", "timeout after 900 ms", 5, "2026-02-01T00:00:00.000Z")]),
		});
		expect(result.rows).toEqual([{ cause: "exhausted", reason: "timeout after # ms", letters: 2, share: 1, sessions: 2, max_attempts: 5, first_dead_at: "2026-02-01T00:00:00.000Z", last_dead_at: "2026-02-02T00:00:00.000Z" }]);
		expect((await answer("dead-letter-root-cause", { deadLetters: () => gone("operator-required") })).state).toBe("unavailable");
	});

	test("the scoreboard ranks down planes above backlogs", async () => {
		const planes = () => ok([{ plane: "index", ok: true, breaker: null, last_error_at: null }, { plane: "cache", ok: false, breaker: "open", last_error_at: NOW - 30_000 }]);
		const result = await answer("plane-drift-scoreboard", { planes, outboxLag: outbox, ledgerJobs: jobs(0) });
		expect(result.rows.map((row) => [row["plane"], row["status"], row["backlog"]])).toEqual([["cache", "down", null], ["outbox", "behind", 5], ["anchors", "ok", 0], ["index", "ok", null]]);
		expect(result.rows[0]?.["last_error_age_s"]).toBe(30);
		const partial = await answer("plane-drift-scoreboard", { planes });
		expect(partial.state).toBe("partial");
		expect(partial.rows).toHaveLength(2);
	});

	test("warehouse event rows are set against the ledger census", async () => {
		const warehouse = () => ok({ tables: [{ table: "wh_docs", rows: 3, newest_ingested_at: null }, { table: "wh_events", rows: 90, newest_ingested_at: "2026-03-01T11:00:00.000Z" }], docs_stale: 0, total_rows: 93 });
		const result = await answer("warehouse-parity", { warehouse, retentionPlan: census });
		expect(result.rows[0]).toEqual({ table: "wh_events", warehouse_rows: 90, ledger_rows: 100, missing_rows: 10, parity: 0.9, newest_ingest_age_s: 3600 });
		expect(result.rows[1]?.["ledger_rows"]).toBeNull();
		const partial = await answer("warehouse-parity", { warehouse });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]?.["parity"]).toBeNull();
	});

	test("a suggested cut is argued against while the SLO burns", async () => {
		let asked: string[] = [];
		const scaleSuggestion = (environment: string, service: string) => {
			asked = [environment, service];
			return ok({ status: "ok", current: { vCPUs: 2, memoryGB: 4 }, p95: { vCPUs: 0.5, memoryGB: 6 }, suggested: { vCPUs: 1, memoryGB: 8 }, samples: 100 });
		};
		const sloBurn = () => ok({ state: "derived" as const, spent: 0.5, ratePerHour: 0, currentRate: 0.02, hoursToExhaustion: 12, verdict: "burning" as const });
		const result = await answer("scale-suggestion-slo-evidence", { scaleSuggestion, sloBurn }, { ref: "env1:svc1" });
		expect(asked).toEqual(["env1", "svc1"]);
		expect(result.rows.map((row) => [row["resource"], row["change"], row["evidence"]])).toEqual([["vCPUs", -1, "slo-argues-against-cut"], ["memoryGB", 4, "slo-supports-increase"]]);
		const unnamed = await answer("scale-suggestion-slo-evidence", { scaleSuggestion });
		expect(unnamed.state).toBe("unavailable");
		expect(unnamed.reason).toContain("ref");
	});

	test("the timeline merges warnings with SLO transitions without listing a breach twice", async () => {
		const breach = event({ ts: "2026-03-01T10:00:00.000Z", kind: "warning", session_id: "slo:notify", action: "slo.transition", summary: "slo breached" });
		const warning = event({ ts: "2026-03-01T11:00:00.000Z", kind: "warning", session_id: "s1", summary: "anchor failed" });
		const recovery = event({ ts: "2026-03-01T11:30:00.000Z", session_id: "slo:notify", action: "slo.transition", summary: "slo recovered" });
		const events = (window: EventWindow) => ok(window.sessionId === undefined ? [warning, breach] : [recovery, breach]);
		const result = await answer("incident-timeline", { events });
		expect(result.rows.map((row) => [row["type"], row["summary"]])).toEqual([["slo-recovery", "slo recovered"], ["warning", "anchor failed"], ["slo-breach", "slo breached"]]);
		expect(result.state).toBe("partial");
		expect(result.reason).toContain("slo-burn");
		expect((await answer("incident-timeline", { events: () => gone("all-repos-not-granted") })).state).toBe("unavailable");
	});

	test("the retention what-if ranks kinds by events moved", async () => {
		const result = await answer("retention-what-if", { retentionPlan: census });
		expect(result.rows.map((row) => [row["kind"], row["share_of_all_moved"]])).toEqual([["tool.call", 0.35], ["note", 0.3]]);
		expect(result.summary).toBe("65 of 100 events are beyond their window; nothing was moved.");
		expect((await answer("retention-what-if")).state).toBe("unavailable");
	});
});
