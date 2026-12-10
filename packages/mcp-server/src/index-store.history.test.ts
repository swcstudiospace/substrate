/**
 * F31/F32 read paths against a real Postgres: `rollupFreshness` (v51) and
 * `graphHistorySpan` (v50) must answer after the real migration without a
 * 42P01 burning the index breaker. These tests skip unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.history
 *
 * No rows are assumed: after migrate the tables may be empty, so each test
 * asserts null-or-shape — the guard's null, or the reading's exact shape.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
let store: IndexStore;

const describeLive = PG_URL ? describe : describe.skip;

describeLive("rollup freshness and graph history span against a live index", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await store.close().catch(() => undefined);
	});

	test("rollupFreshness answers null or at most three per-layer ages", async () => {
		const reading = await store.rollupFreshness();
		if (reading === null) return;
		expect(Array.isArray(reading)).toBe(true);
		expect(reading.length).toBeLessThanOrEqual(3);
		for (const row of reading) {
			expect(["ledger", "index", "cache"]).toContain(row.layer);
			expect(Number.isFinite(row.ageSeconds)).toBe(true);
		}
	});

	test("graphHistorySpan answers null or an estimate/newest-age shape without scanning", async () => {
		const span = await store.graphHistorySpan();
		if (span === null) return;
		expect(span.rowsEstimate === null || (Number.isFinite(span.rowsEstimate) && span.rowsEstimate >= 0)).toBe(true);
		expect(span.newestAgeSeconds === null || Number.isFinite(span.newestAgeSeconds)).toBe(true);
	});
});
