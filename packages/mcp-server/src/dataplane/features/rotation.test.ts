import { describe, expect, test } from "bun:test";
import type { FeatureRecord, ServerContext } from "../engine/types.ts";
import { budgetedRotation } from "./rotation.ts";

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
});
