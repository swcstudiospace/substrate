// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "bun:test";
import { LIST_SESSIONS_SQL, parseIntervalMs, parseRows } from "./spacetime-presence-subscribe.ts";

describe("parseRows", () => {
	test("falls back to trailing cell text when the timestamp is not RFC3339", () => {
		const rows = parseRows('"sess-1" | "omp" | "omp" | "open" | 2026/12/25 00:00:00\n');
		expect(rows).toEqual([{ session_id: "sess-1", principal: "omp", surface: "omp", state: "open", last_seen_at: "2026/12/25 00:00:00" }]);
	});
	test("parses RFC3339 timestamps", () => {
		const rows = parseRows('"sess-1" | "omp" | "omp" | "open" | 2026-12-25T00:00:00.000Z\n');
		expect(rows[0]?.last_seen_at).toBe("2026-12-25T00:00:00.000Z");
	});
});

describe("LIST_SESSIONS_SQL", () => {
	test("bounds the poll to open plus recent-closed rows", () => {
		expect(LIST_SESSIONS_SQL).toContain("WHERE state = 'open'");
		expect(LIST_SESSIONS_SQL).toContain("ORDER BY last_seen_at DESC");
		expect(LIST_SESSIONS_SQL).toContain("LIMIT 1000");
	});
});

describe("parseIntervalMs", () => {
	test("negative and tiny values fall back to the default", () => {
		expect(parseIntervalMs("-5", 5_000)).toBe(5_000);
		expect(parseIntervalMs("10", 5_000)).toBe(5_000);
		expect(parseIntervalMs("abc", 5_000)).toBe(5_000);
		expect(parseIntervalMs(undefined, 5_000)).toBe(5_000);
		expect(parseIntervalMs("60000", 5_000)).toBe(60_000);
	});
});
