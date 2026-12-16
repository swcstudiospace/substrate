import { describe, expect, test } from "bun:test";
import { CALIBRATION_MIN_SAMPLES, CalibrationTracker, armBelief } from "./confidence-calibration.ts";

describe("CalibrationTracker (NF19)", () => {
	test("no verdict means no row at all, never a zero score", () => {
		expect(new CalibrationTracker().report()).toEqual([]);
	});
	test("Brier is the mean squared gap and a thin sample is unknown", () => {
		const t = new CalibrationTracker();
		t.observe("lightrag", 0.8, 1);
		t.observe("lightrag", 0.8, 0);
		const [r] = t.report();
		expect(r?.brier).toBeCloseTo((0.04 + 0.64) / 2, 12);
		expect(r).toMatchObject({ samples: 2, meanBelief: 0.8, meanOutcome: 0.5, verdict: "unknown" });
	});
	test("a calibrated source and an overconfident one are told apart once there is enough evidence", () => {
		const t = new CalibrationTracker();
		for (let i = 0; i < CALIBRATION_MIN_SAMPLES; i++) {
			t.observe("good", 0.9, i % 10 === 0 ? 0 : 1);
			t.observe("bad", 0.9, 0);
		}
		const byName = Object.fromEntries(t.report().map((r) => [r.source, r]));
		expect(byName.good?.verdict).toBe("well-calibrated");
		expect(byName.bad?.verdict).toBe("poor");
		expect(t.report().map((r) => r.source)).toEqual(["bad", "good"]);
	});
	test("out-of-range or non-finite beliefs are ignored; the arm mean is alpha over alpha+beta", () => {
		const t = new CalibrationTracker();
		t.observe("s", 1.2, 1);
		t.observe("s", Number.NaN, 1);
		t.observe("s", -0.1, 0);
		expect(t.report()).toEqual([]);
		expect(armBelief({ alpha: 3, beta: 1 })).toBe(0.75);
	});
});
