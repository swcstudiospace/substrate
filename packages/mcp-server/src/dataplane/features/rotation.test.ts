import { describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import type { FeatureRecord, ServerContext } from "../engine/types.ts";
import { budgetedRotation } from "./rotation.ts";

type CursorRow = { record_key: string; record_updated_at: string };

/** A feature list that pages by `after`, oldest first, capped by `limit`. */
function listing(all: readonly FeatureRecord[]) {
	return async (_feature: string, filter: { limit: number; after?: Pick<FeatureRecord, "updatedAt" | "key"> }) =>
		all.filter((record) => filter.after === undefined || record.updatedAt > filter.after.updatedAt).slice(0, filter.limit);
}

/** A tagged-template SQL double over one cursor table. */
function fakeSql(rows: Map<string, CursorRow>): SQL {
	return (async (strings: TemplateStringsArray, ...values: unknown[]) => {
		const query = strings.join("?");
		if (query.includes("select record_key, record_updated_at from dataplane_sweep_cursors")) {
			const row = rows.get(String(values[0]));
			return row === undefined ? [] : [{ ...row }];
		}
		if (query.includes("insert into dataplane_sweep_cursors")) {
			rows.set(String(values[0]), { record_key: String(values[1]), record_updated_at: String(values[2]) });
			return [];
		}
		if (query.includes("delete from dataplane_sweep_cursors")) {
			rows.delete(String(values[0]));
			return [];
		}
		throw new Error(`unexpected statement: ${query}`);
	}) as unknown as SQL;
}

describe("budgetedRotation", () => {
	test("a run cut short by its budget is continued from the first record it did not handle", async () => {
		const records = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const context = {
			deps: {},
			features: { list: async (_feature: string, filter: { limit: number; after?: FeatureRecord }) => records.filter((record) => filter.after === undefined || record.updatedAt > filter.after.updatedAt).slice(0, filter.limit) },
		} as unknown as Pick<ServerContext, "features" | "deps">;
		const run = budgetedRotation("CF-LEDGER-01", {}, 4);
		const handled: string[] = [];
		const once = async (allowed: number): Promise<void> => {
			let left = allowed;
			await run(context, () => left <= 0, async (record) => {
				left -= 1;
				handled.push(record.key);
			});
		};
		// Even an already spent budget handles one record, so every run makes progress.
		await once(0);
		await once(2);
		await once(9);
		await once(1);
		expect(handled).toEqual(["a", "b", "c", "d", "e", "a"]);
	});

	test("a durable cursor resumes a rotation in a new context after a restart", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const rows = new Map<string, CursorRow>();
		const context = (sql: SQL) => ({ deps: { sql }, features: { list: listing(all) } }) as unknown as Pick<ServerContext, "features" | "deps">;
		const handled: string[] = [];

		let left = 2;
		await budgetedRotation("CF-LEDGER-01", {}, 4)(context(fakeSql(rows)), () => left <= 0, async (record) => {
			left -= 1;
			handled.push(record.key);
		});
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null]);
		expect(rows.get(cursorName)?.record_key).toBe("b");

		// A fresh rotation over a fresh FeatureDeps stands in for a restarted process; only Postgres carries the cursor.
		left = 9;
		await budgetedRotation("CF-LEDGER-01", {}, 4)(context(fakeSql(rows)), () => left <= 0, async (record) => {
			left -= 1;
			handled.push(record.key);
		});
		expect(handled).toEqual(["a", "b", "c", "d", "e"]);
		expect(rows.size).toBe(0);
	});

	test("a failing cursor table falls back to in-memory rotation without throwing", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const failing = (async () => {
			throw new Error("cursor table unavailable");
		}) as unknown as SQL;
		const context = { deps: { sql: failing }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
		const run = budgetedRotation("CF-LEDGER-01", {}, 4);
		const handled: string[] = [];
		const once = async (allowed: number): Promise<void> => {
			let left = allowed;
			await run(context, () => left <= 0, async (record) => {
				left -= 1;
				handled.push(record.key);
			});
		};
		await once(2);
		await once(9);
		expect(handled).toEqual(["a", "b", "c", "d", "e"]);
	});
});
