import { describe, expect, test } from "bun:test";
import { memoryHealthScorecard } from "./memory-health.ts";
import { type BankHealthSource, indexHealthPort, writerOfBank } from "./memory-health-port.ts";

const NOW = Date.parse("2026-12-16T00:00:00Z");
const DAY = 86_400_000;
const counts = (over: Partial<Awaited<ReturnType<BankHealthSource["bankCounts"]>>> = {}) => ({ entryCount: 10, newestMs: NOW - 2 * DAY, recallsIssued: 8, recallHits: 6, feedbackTotal: 10, feedbackUseful: 7, contradicted: 1, ...over });

describe("indexHealthPort (NF27 / MF27)", () => {
	test("strips the bank prefix to the writer and maps the counts to the scorecard's inputs", async () => {
		const asked: string[] = [];
		const port = indexHealthPort({ bankCounts: async (w) => {
					asked.push(w);
					return counts();
				},
			}, { bankPrefix: "sub-", now: () => NOW });
		const card = await memoryHealthScorecard(port, ["sub-omp"], 500, true);
		expect(asked).toEqual(["omp"]);
		expect(card).toEqual({ state: "ok", unavailable: [], banks: [{ bank: "sub-omp", state: "ok", staleness_days: 2, contradiction_rate: 0.1, hit_rate: 0.75, utility: 0.7, write_rejection_rate: null }] });
		expect(writerOfBank("other", "sub-")).toBe("other");
	});
	test("an empty bank is no-data and an unmeasured write rate is null, never zero", async () => {
		const port = indexHealthPort({ bankCounts: async () => counts({ entryCount: 0, newestMs: null, recallsIssued: 0, recallHits: 0, feedbackTotal: 0, feedbackUseful: 0, contradicted: 0 }) }, { bankPrefix: "sub-", now: () => NOW });
		const card = await memoryHealthScorecard(port, ["sub-x"], 500, true);
		expect(card).toMatchObject({ state: "ok", banks: [{ state: "no-data", write_rejection_rate: null, hit_rate: null }] });
	});
	test("counts that disagree are clamped to what the contract allows rather than invalidating the read", async () => {
		const port = indexHealthPort({ bankCounts: async () => counts({ contradicted: 99, recallHits: 99, feedbackUseful: 99 }) }, { bankPrefix: "sub-", now: () => NOW });
		const card = await memoryHealthScorecard(port, ["sub-omp"], 500, true);
		expect(card).toMatchObject({ state: "ok", banks: [{ contradiction_rate: 1, hit_rate: 1, utility: 1 }], unavailable: [] });
	});
	test("a failing or hanging index is unavailable for that bank only; the flag off reads nothing", async () => {
		const port = indexHealthPort({ bankCounts: async (w) => { if (w === "bad") throw new Error("pg down"); return counts(); } }, { bankPrefix: "sub-", now: () => NOW });
		const card = await memoryHealthScorecard(port, ["sub-bad", "sub-omp"], 500, true);
		expect(card).toMatchObject({ state: "ok", unavailable: [{ bank: "sub-bad", reason: "error" }] });
		let calls = 0;
		expect(await memoryHealthScorecard(indexHealthPort({ bankCounts: async () => {
						calls++;
						return counts();
					},
				}, { bankPrefix: "sub-", now: () => NOW }), ["sub-omp"], 500, false)).toEqual({ state: "disabled" });
		expect(calls).toBe(0);
	});
});
