import { describe, expect, test } from "bun:test";
import { auditPosition, diffNodeStates, DivergenceThrottle, drillsFromEnv, notApplicable, signatureOf, windowSeqGaps, type DrillResult } from "./drills.ts";

describe("settings", () => {
	test("on for 1/true/yes/on, off otherwise; the interval defaults to 15 minutes and is clamped to a minute..a day", () => {
		expect(drillsFromEnv({})).toEqual({ enabled: false, intervalS: 900 });
		for (const spelling of [" ON ", "1", "true", "yes"]) expect(drillsFromEnv({ SUBSTRATE_DRILLS: spelling }).enabled).toBe(true);
		for (const other of ["onn", "enabled", "2", "", "off", "0"]) expect(drillsFromEnv({ SUBSTRATE_DRILLS: other }).enabled).toBe(false);
		expect(drillsFromEnv({ SUBSTRATE_DRILLS_INTERVAL_S: "5" }).intervalS).toBe(60);
		expect(drillsFromEnv({ SUBSTRATE_DRILLS_INTERVAL_S: "999999" }).intervalS).toBe(86_400);
		expect(drillsFromEnv({ SUBSTRATE_DRILLS_INTERVAL_S: "x" }).intervalS).toBe(900);
	});
});

describe("diffNodeStates", () => {
	test("agreement is no divergence; a different state, a node missing from either side are each one, in node order", () => {
		const same = new Map([["a", "running"], ["b", "done"]]);
		expect(diffNodeStates(same, new Map(same))).toEqual([]);
		const diffs = diffNodeStates(new Map([["a", "running"], ["c", "new"]]), new Map([["a", "done"], ["b", "running"]]));
		expect(diffs.map((d) => d.ref)).toEqual(["a", "b", "c"]);
		expect(diffs[0]?.detail).toContain("snapshot says running, a full fold says done");
		expect(diffs[1]?.detail).toContain("snapshot says absent");
	});
});

describe("auditPosition", () => {
	test("a checkpoint later than anything in the ledger, or naming a vanished event, diverges; a normal one does not", () => {
		const newest = Date.parse("2026-12-20T00:00:00.000Z");
		expect(auditPosition("indexer", newest - 5000, newest, true)).toEqual([]);
		expect(auditPosition("indexer", newest + 2 * 3_600_000, newest, true)).toHaveLength(1);
		expect(auditPosition("indexer", newest - 5000, newest, false)).toHaveLength(1);
		expect(auditPosition("indexer", newest - 5000, null, null)).toEqual([]);
	});
});

describe("windowSeqGaps", () => {
	const ev = (id: string, seq: number) => ({ id, payload: { _seq: seq } });
	test("a window that starts mid-chain is not a gap, but a skipped number inside it is", () => {
		expect(windowSeqGaps("s-1", [ev("a", 41), ev("b", 42), ev("c", 43)])).toEqual([]);
		expect(windowSeqGaps("s-1", [ev("a", 41), ev("b", 42), ev("d", 44)])).toEqual([{ ref: "s-1", detail: "expected 43, got 44 at d" }]);
		expect(windowSeqGaps("s-1", [])).toEqual([]);
	});
});

describe("the throttle and signatures", () => {
	test("a finding is reported once per window and again after it", () => {
		const throttle = new DivergenceThrottle(1000);
		expect(throttle.shouldReport("a", 0)).toBe(true);
		expect(throttle.shouldReport("a", 500)).toBe(false);
		expect(throttle.shouldReport("b", 500)).toBe(true);
		expect(throttle.shouldReport("a", 1000)).toBe(true);
	});

	test("the signature names the drill and the divergent refs, order-independent", () => {
		const base: DrillResult = { drill: "loop-snapshot", ok: false, applicable: true, checked: 2, divergences: [{ ref: "n2", detail: "x" }, { ref: "n1", detail: "y" }], at: "t" };
		expect(signatureOf(base)).toBe("loop-snapshot|n1,n2|");
		expect(notApplicable("event-outbox", "t", "off")).toMatchObject({ ok: true, applicable: false, checked: 0 });
	});
});
