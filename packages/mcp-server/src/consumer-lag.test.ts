import { describe, expect, test } from "bun:test";
import { type ConsumerLag, lagState, summarizeLags } from "./consumer-lag.ts";

const lag = (name: string, state: ConsumerLag["state"], events: number | null, seconds: number | null): ConsumerLag => ({ surface: "omp", name, programme: "search", state, lag_events: events, lag_seconds: seconds });

describe("lagState", () => {
	test("retired and no-position come first; nothing waiting is caught up; the wait decides behind and stalled", () => {
		expect(lagState({ cursor: "x" }, true, 5, 9999)).toBe("retired");
		expect(lagState({ cursor: null }, false, 0, 0)).toBe("no-position");
		expect(lagState({ cursor: "x" }, false, 0, 0)).toBe("caught-up");
		expect(lagState({ cursor: "x" }, false, 3, 10)).toBe("caught-up");
		expect(lagState({ cursor: "x" }, false, 3, 61)).toBe("behind");
		expect(lagState({ cursor: "x" }, false, 3, 3600)).toBe("behind");
		expect(lagState({ cursor: "x" }, false, 3, 3601)).toBe("stalled");
	});
});

describe("summarizeLags", () => {
	test("counts by state, the worst lag, and the not-caught-up consumers worst first; retired ones are left out", () => {
		const summary = summarizeLags([lag("a", "caught-up", 0, 0), lag("b", "behind", 40, 120), lag("c", "stalled", 900, 7200), lag("d", "no-position", null, null), lag("e", "retired", 5, 99999), lag("f", "stalled", 10, 4000)]);
		expect(summary).toMatchObject({ consumers: 5, caught_up: 1, behind: 1, stalled: 2, no_position: 1, max_lag_events: 900, max_lag_seconds: 7200 });
		expect(summary.worst.map((entry) => entry.name)).toEqual(["c", "f", "b", "d"]);
	});

	test("no consumers is an empty summary", () => {
		expect(summarizeLags([])).toEqual({ consumers: 0, caught_up: 0, behind: 0, stalled: 0, no_position: 0, max_lag_events: 0, max_lag_seconds: 0, worst: [] });
	});
});
