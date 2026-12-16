import { describe, expect, test } from "bun:test";
import { parseRecallRecord, rankUnder, replayRecalls } from "./recall-replay.ts";

const rec = (id: string, hits: { key: string; ranks: Record<string, number>; outcome?: number }[]) => ({ recallId: id, hits });

describe("parseRecallRecord", () => {
	test("accepts a well-formed record and refuses anything else without guessing", () => {
		expect(parseRecallRecord(rec("r", [{ key: "a", ranks: { index: 1 }, outcome: 1 }]))).toEqual({ recallId: "r", hits: [{ key: "a", ranks: { index: 1 }, outcome: 1 }] });
		for (const bad of [null, 3, {}, { recallId: "", hits: [] }, { recallId: "r", hits: [{ key: "a", ranks: {} }] }, { recallId: "r", hits: [{ key: "a", ranks: { s: 0 } }] }, { recallId: "r", hits: [{ key: "a", ranks: { s: 1.5 } }] }, { recallId: "r", hits: [null] }]) {
			expect(parseRecallRecord(bad)).toBeNull();
		}
		expect(parseRecallRecord(rec("r", [{ key: "a", ranks: { s: 1 }, outcome: 7 }]))?.hits[0]).toEqual({ key: "a", ranks: { s: 1 } });
	});
});

describe("replayRecalls (NF21)", () => {
	const log = [
		rec("r1", [{ key: "x", ranks: { index: 1 }, outcome: 0 }, { key: "y", ranks: { vector: 1 }, outcome: 1 }]),
		rec("r2", [{ key: "x", ranks: { index: 1, vector: 1 }, outcome: 1 }, { key: "y", ranks: { index: 2 }, outcome: 0 }]),
		"garbage",
	];
	test("equal weights change nothing; a vector-heavy candidate flips r1's top and raises the judged hit rate", () => {
		const same = replayRecalls(log, { index: 1, vector: 1 }, { index: 1, vector: 1 }, { k: 1 });
		expect(same).toMatchObject({ recalls: 2, skipped: 1, topChanged: 0 });
		const r = replayRecalls(log, { index: 1, vector: 1 }, { index: 0.5, vector: 2 }, { k: 1 });
		expect(r.topChanged).toBe(1);
		expect(r.hitRate.judged).toBe(2);
		expect(r.hitRate.candidate).toBeGreaterThan(r.hitRate.baseline ?? 1);
	});
	test("deterministic for a fixed log; no verdicts means a null hit rate, not zero", () => {
		const a = replayRecalls(log, { index: 1 }, { vector: 3 });
		expect(replayRecalls(log, { index: 1 }, { vector: 3 })).toEqual(a);
		const none = replayRecalls([rec("r", [{ key: "a", ranks: { s: 1 } }])], {}, {});
		expect(none.hitRate).toEqual({ baseline: null, candidate: null, judged: 0 });
		expect(rankUnder([{ key: "b", ranks: { s: 1 } }, { key: "a", ranks: { s: 1 } }], {})).toEqual(["a", "b"]);
	});
});
