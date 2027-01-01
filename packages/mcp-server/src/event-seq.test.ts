import { describe, expect, test } from "bun:test";
import { eventSeqFromEnv, nextSeq, seqOf, seqReport, withSeq } from "./event-seq.ts";

const ev = (id: string, seq?: unknown) => ({ id, payload: seq === undefined ? { a: 1 } : { a: 1, _seq: seq } });

describe("withSeq and seqOf", () => {
	test("the stamp overwrites whatever the caller sent under _seq, and a scalar payload is kept", () => {
		expect(withSeq({ _seq: 99, a: 1 }, 3)).toEqual({ a: 1, _seq: 3 });
		expect(withSeq("scalar" as unknown as Record<string, unknown>, 0)).toEqual({ _payload: "scalar", _seq: 0 });
		expect(withSeq([1] as unknown as Record<string, unknown>, 1)).toEqual({ _payload: [1], _seq: 1 });
	});

	test("seqOf reads only a non-negative integer", () => {
		expect(seqOf(ev("a", 4))).toBe(4);
		expect(seqOf(ev("a"))).toBeNull();
		for (const bad of [-1, 1.5, "2", null, Number.NaN]) expect(seqOf(ev("a", bad))).toBeNull();
		expect(seqOf({ payload: "x" })).toBeNull();
	});

	test("the next number is one more than the tip's, or 0 when there is no numbered tip", () => {
		expect(nextSeq(null)).toBe(0);
		expect(nextSeq(0)).toBe(1);
		expect(nextSeq(41)).toBe(42);
	});

	test("on for 1, true, yes or on; off for anything else", () => {
		expect(eventSeqFromEnv(undefined)).toBe(false);
		for (const on of ["1", "true", "yes"]) expect(eventSeqFromEnv(on)).toBe(true);
		for (const off of ["onn", "enabled", "2", "", "off", "0"]) expect(eventSeqFromEnv(off)).toBe(false);
		expect(eventSeqFromEnv(" ON ")).toBe(true);
	});
});

describe("seqReport", () => {
	test("an unbroken run reports no gap and its head", () => {
		expect(seqReport([ev("a", 0), ev("b", 1), ev("c", 2)])).toEqual({ numbered: 3, first: 0, last: 2, runs: 1, gaps: [] });
	});

	test("a missing number is a gap naming the event that proves it", () => {
		const report = seqReport([ev("a", 0), ev("b", 1), ev("d", 3), ev("e", 4)]);
		expect(report.gaps).toEqual([{ expected: 2, got: 3, event_id: "d" }]);
		expect(report.last).toBe(4);
	});

	test("a run that does not begin at 0 is a gap from the start", () => {
		expect(seqReport([ev("x", 5), ev("y", 6)]).gaps).toEqual([{ expected: 0, got: 5, event_id: "x" }]);
	});

	test("an unnumbered event ends a run and a later 0 begins another without a gap", () => {
		const report = seqReport([ev("a", 0), ev("b", 1), ev("legacy"), ev("c", 0), ev("d", 1)]);
		expect(report).toEqual({ numbered: 4, first: 0, last: 1, runs: 2, gaps: [] });
	});

	test("a repeated number is a gap, and an empty or unnumbered session reports nothing", () => {
		expect(seqReport([ev("a", 0), ev("b", 1), ev("c", 1)]).gaps).toEqual([{ expected: 2, got: 1, event_id: "c" }]);
		expect(seqReport([])).toEqual({ numbered: 0, first: null, last: null, runs: 0, gaps: [] });
		expect(seqReport([ev("a"), ev("b")]).numbered).toBe(0);
	});
});
