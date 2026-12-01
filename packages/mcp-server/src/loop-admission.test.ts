/**
 * `loop-admission`: loop write-path admission under host pressure.
 *
 * Proved here: normal pressure allows every operation; high pressure allows
 * `record` (transitions recorded) but turns `recall`/`anchor` record-only with
 * recall and anchor paused; mode `off` allows everything with nothing paused;
 * mode `shadow` allows everything but marks `shadow: true`; and the pressure
 * thresholds treat boundary values (10% disk free, load 8) as normal.
 */
import { describe, expect, test } from "bun:test";
import {
	HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD,
	HOST_PRESSURE_LOAD_AVG_THRESHOLD,
	hostPressure,
	loopAdmission,
	recordOnlyReason,
} from "./loop-admission.ts";

describe("loopAdmission", () => {
	test("normal pressure allows record, recall and anchor", () => {
		for (const operation of ["record", "recall", "anchor"] as const) {
			expect(loopAdmission({ pressure: "normal", operation, mode: "enforce" })).toEqual({
				decision: "allow",
				pauseRecall: false,
				pauseAnchor: false,
			});
		}
	});

	test("high pressure allows record so transitions are still recorded", () => {
		expect(loopAdmission({ pressure: "high", operation: "record", mode: "enforce" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("high pressure turns recall record-only and pauses recall and anchor", () => {
		expect(loopAdmission({ pressure: "high", operation: "recall", mode: "enforce" })).toEqual({
			decision: "record-only",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("high pressure turns anchor record-only and pauses recall and anchor", () => {
		expect(loopAdmission({ pressure: "high", operation: "anchor", mode: "enforce" })).toEqual({
			decision: "record-only",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("mode off allows everything, even under high pressure", () => {
		for (const pressure of ["normal", "high"] as const) {
			for (const operation of ["record", "recall", "anchor"] as const) {
				expect(loopAdmission({ pressure, operation, mode: "off" })).toEqual({
					decision: "allow",
					pauseRecall: false,
					pauseAnchor: false,
				});
			}
		}
	});

	test("mode shadow allows everything but marks shadow:true", () => {
		expect(loopAdmission({ pressure: "high", operation: "recall", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
			shadow: true,
		});
		expect(loopAdmission({ pressure: "high", operation: "anchor", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
			shadow: true,
		});
		expect(loopAdmission({ pressure: "normal", operation: "record", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: false,
			pauseAnchor: false,
			shadow: true,
		});
	});
});

describe("recordOnlyReason", () => {
	test("names the paused operation under high pressure", () => {
		expect(recordOnlyReason("high", "recall")).toBe(
			"high host pressure: recall is paused (record-only); transitions are still recorded",
		);
		expect(recordOnlyReason("high", "anchor")).toBe(
			"high host pressure: anchor is paused (record-only); transitions are still recorded",
		);
	});

	test("says record continues under high pressure and all operations under normal", () => {
		expect(recordOnlyReason("high", "record")).toBe(
			"high host pressure: record continues; transitions are still recorded",
		);
		for (const operation of ["record", "recall", "anchor"] as const) {
			expect(recordOnlyReason("normal", operation)).toBe(
				"normal host pressure: no record-only degradation",
			);
		}
	});
});

describe("hostPressure", () => {
	test("boundary values are normal: 10% disk free and load 8", () => {
		expect(HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD).toBe(10);
		expect(HOST_PRESSURE_LOAD_AVG_THRESHOLD).toBe(8);
		expect(hostPressure({ diskFreePct: 10, loadAvg: 8 })).toBe("normal");
		expect(hostPressure({ diskFreePct: 100, loadAvg: 0 })).toBe("normal");
	});

	test("just past the boundary is high", () => {
		expect(hostPressure({ diskFreePct: 9.9, loadAvg: 8 })).toBe("high");
		expect(hostPressure({ diskFreePct: 10, loadAvg: 8.1 })).toBe("high");
	});

	test("either signal alone can raise high pressure", () => {
		expect(hostPressure({ diskFreePct: 0, loadAvg: 0 })).toBe("high");
		expect(hostPressure({ diskFreePct: 100, loadAvg: 9 })).toBe("high");
	});
});
