// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 SWC Studio
import { describe, expect, test } from "bun:test";
import type { AndaRecallRunRow } from "../greptime.ts";
import { summarizeRecallRuns } from "./recall-summary.ts";

function row(parity: string | null): AndaRecallRunRow {
	return {
		run_id: "run-1",
		at: "2026-10-21T00:00:00.000Z",
		query_hash: "abc",
		space: "sub-x",
		state: "ok",
		hit_count: 3,
		sources_used: "index",
		cache: "miss",
		nexus: "hit",
		parity,
	};
}

function parityJson(stores: Array<{ store: string; total: number; recallAtK: number }>): string {
	return JSON.stringify({
		stores: stores.map((s) => ({ hits: 1, missingQueries: 0, ...s })),
		queries: 4,
		totalExpected: 4,
	});
}

describe("summarizeRecallRuns (F38)", () => {
	test("mean is over each scored run's worst store with expectations", () => {
		const summary = summarizeRecallRuns([
			row(parityJson([
				{ store: "anda", total: 4, recallAtK: 0.5 },
				{ store: "lightrag", total: 4, recallAtK: 0.25 },
			])),
			row(parityJson([{ store: "anda", total: 4, recallAtK: 0.75 }])),
		]);
		expect(summary).toEqual({ runs: 2, scored: 2, meanRecallAtK: 0.5 });
	});

	test("null, malformed and unscored parity rows are unscored, never a throw", () => {
		const summary = summarizeRecallRuns([
			row(null),
			row("not json"),
			row(JSON.stringify({ stores: [{ store: "anda", total: 0, recallAtK: 0.9 }], queries: 0, totalExpected: 0 })),
			row(JSON.stringify({ nope: true })),
		]);
		expect(summary).toEqual({ runs: 4, scored: 0, meanRecallAtK: null });
	});

	test("an empty row set summarizes to zeroes", () => {
		expect(summarizeRecallRuns([])).toEqual({ runs: 0, scored: 0, meanRecallAtK: null });
	});
});
