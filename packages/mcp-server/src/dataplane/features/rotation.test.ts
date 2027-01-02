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
function fakeSql(rows: Map<string, CursorRow>, options: { breakSelect?: boolean; failFirstSelect?: boolean; breakInsert?: boolean; breakDelete?: boolean } = {}): SQL {
	let selectCalls = 0;
	return (async (strings: TemplateStringsArray, ...values: unknown[]) => {
		const query = strings.join("?");
		if (query.includes("select record_key, record_updated_at from dataplane_sweep_cursors")) {
			selectCalls += 1;
			if (options.breakSelect || (options.failFirstSelect && selectCalls === 1)) throw new Error("cursor read unavailable");
			const row = rows.get(String(values[0]));
			return row === undefined ? [] : [{ ...row }];
		}
		if (query.includes("insert into dataplane_sweep_cursors")) {
			if (options.breakInsert) throw new Error("cursor write unavailable");
			rows.set(String(values[0]), { record_key: String(values[1]), record_updated_at: String(values[2]) });
			return [];
		}
		if (query.includes("delete from dataplane_sweep_cursors")) {
			if (options.breakDelete) throw new Error("cursor delete unavailable");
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

	test("a durable cursor keeps the exact ISO timestamp including microseconds", async () => {
		const micros = "2026-01-01T00:00:00.123456Z";
		const all = [
			{ key: "a", updatedAt: "2026-01-01T00:00:00.123455Z" },
			{ key: "b", updatedAt: micros },
			{ key: "c", updatedAt: "2026-01-01T00:00:00.123457Z" },
			{ key: "d", updatedAt: "2026-01-01T00:00:00.123458Z" },
			{ key: "e", updatedAt: "2026-01-01T00:00:00.123459Z" },
		] as FeatureRecord[];
		const config = { host: "test-host", port: 7410 };
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
		const rows = new Map<string, CursorRow>([[cursorName, { record_key: "b", record_updated_at: micros }]]);
		const seenAfter: Array<Pick<FeatureRecord, "updatedAt" | "key"> | undefined> = [];
		const context = {
			deps: { sql: fakeSql(rows), config },
			features: {
				list: async (_feature: string, filter: { limit: number; after?: Pick<FeatureRecord, "updatedAt" | "key"> }) => {
					seenAfter.push(filter.after);
					return all.filter((record) => filter.after === undefined || record.updatedAt > filter.after.updatedAt).slice(0, filter.limit);
				},
			},
		} as unknown as Pick<ServerContext, "features" | "deps">;
		let left = 2;
		await budgetedRotation("CF-LEDGER-01", {}, 4)(context, () => left <= 0, async () => {
			left -= 1;
		});
		// The microsecond timestamp read back from the durable row reaches the feature list untouched.
		expect(seenAfter[0]).toEqual({ key: "b", updatedAt: micros });
		expect(rows.get(cursorName)).toEqual({ record_key: "d", record_updated_at: "2026-01-01T00:00:00.123458Z" });
	});

	test("a durable cursor resumes a rotation in a new context after a restart", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const rows = new Map<string, CursorRow>();
		const config = { host: "test-host", port: 7410 };
		const context = (sql: SQL) => ({ deps: { sql, config }, features: { list: listing(all) } }) as unknown as Pick<ServerContext, "features" | "deps">;
		const handled: string[] = [];

		let left = 2;
		await budgetedRotation("CF-LEDGER-01", {}, 4)(context(fakeSql(rows)), () => left <= 0, async (record) => {
			left -= 1;
			handled.push(record.key);
		});
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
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
		const context = { deps: { sql: failing, config: { host: "test-host", port: 7410 } }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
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

	test("a failed cursor write keeps the in-memory cursor ahead of a stale or absent durable row", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const config = { host: "test-host", port: 7410 };
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
		for (const seed of [undefined, "a"] as const) {
			const rows = new Map<string, CursorRow>();
			if (seed !== undefined) rows.set(cursorName, { record_key: seed, record_updated_at: "2026-01-01T00:00:00.000Z" });
			const context = { deps: { sql: fakeSql(rows, { breakInsert: true }), config }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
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
			// The write failed, so the durable row is still absent or stale; the in-memory cursor must still continue after "b".
			await once(9);
			expect(handled).toEqual(seed === undefined ? ["a", "b", "c", "d", "e"] : ["b", "c", "d", "e"]);
		}
	});

	test("a failed end-of-cycle cursor delete wraps to the start and moves the durable row to the last handled record", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const config = { host: "test-host", port: 7410 };
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
		const rows = new Map<string, CursorRow>();
		const context = { deps: { sql: fakeSql(rows, { breakDelete: true }), config }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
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
		expect(rows.get(cursorName)?.record_key).toBe("b");
		// The completing pass over c, d, e cannot delete the durable row, yet moving it to "e" keeps a fresh context at the end.
		await once(9);
		expect(handled).toEqual(["a", "b", "c", "d", "e"]);
		expect(rows.get(cursorName)).toEqual({ record_key: "e", record_updated_at: "2026-01-01T00:00:04.000Z" });
		// The same context resumes after "e", finds an empty page and wraps to "a" instead of repeating from "b".
		await once(1);
		expect(handled).toEqual(["a", "b", "c", "d", "e", "a"]);
	});

	test("two deployments with different host and port use distinct durable cursor rows", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const rows = new Map<string, CursorRow>();
		const context = (config: { host: string; port: number }) => ({ deps: { sql: fakeSql(rows), config }, features: { list: listing(all) } }) as unknown as Pick<ServerContext, "features" | "deps">;
		const handled: string[] = [];
		for (const config of [{ host: "alpha", port: 7410 }, { host: "beta", port: 7411 }]) {
			let left = 2;
			await budgetedRotation("CF-LEDGER-01", {}, 4)(context(config), () => left <= 0, async (record) => {
				left -= 1;
				handled.push(record.key);
			});
		}
		expect(handled).toEqual(["a", "b", "a", "b"]);
		expect(rows.size).toBe(2);
		expect(rows.get(JSON.stringify(["CF-LEDGER-01", 4, null, null, "alpha", 7410]))?.record_key).toBe("b");
		expect(rows.get(JSON.stringify(["CF-LEDGER-01", 4, null, null, "beta", 7411]))?.record_key).toBe("b");
	});

	test("a failed cursor read never writes or deletes the durable row and advances in memory", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const config = { host: "test-host", port: 7410 };
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
		const rows = new Map<string, CursorRow>([[cursorName, { record_key: "b", record_updated_at: "2026-01-01T00:00:01.000Z" }]]);
		const context = { deps: { sql: fakeSql(rows, { breakSelect: true }), config }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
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
		expect(handled).toEqual(["a", "b"]);
		expect(rows.get(cursorName)?.record_key).toBe("b");
		// The in-memory cursor still continues after "b", and the completing pass must not delete the unreadable row.
		await once(9);
		expect(handled).toEqual(["a", "b", "c", "d", "e"]);
		expect(rows.get(cursorName)?.record_key).toBe("b");
	});

	test("a failed cursor read is retried on the next run and durable writes and deletes resume", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const config = { host: "test-host", port: 7410 };
		const cursorName = JSON.stringify(["CF-LEDGER-01", 4, null, null, "test-host", 7410]);
		const rows = new Map<string, CursorRow>([[cursorName, { record_key: "b", record_updated_at: "2026-01-01T00:00:01.000Z" }]]);
		const context = { deps: { sql: fakeSql(rows, { failFirstSelect: true }), config }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
		const run = budgetedRotation("CF-LEDGER-01", {}, 4);
		const handled: string[] = [];
		const once = async (allowed: number): Promise<void> => {
			let left = allowed;
			await run(context, () => left <= 0, async (record) => {
				left -= 1;
				handled.push(record.key);
			});
		};
		// The first run cannot read the durable row, advances in memory after "b", and leaves the row untouched.
		await once(2);
		expect(handled).toEqual(["a", "b"]);
		expect(rows.get(cursorName)?.record_key).toBe("b");
		// The next run retries the read, clears the unreadable state, keeps the in-memory cursor ahead, and writes the next position.
		await once(2);
		expect(handled).toEqual(["a", "b", "c", "d"]);
		expect(rows.get(cursorName)?.record_key).toBe("d");
		// Once the read succeeded, the completing pass deletes the durable row instead of leaving it stuck.
		await once(9);
		expect(handled).toEqual(["a", "b", "c", "d", "e"]);
		expect(rows.size).toBe(0);
	});

	test("without a configured host and port the durable cursor table is never touched", async () => {
		const all = ["a", "b", "c", "d", "e"].map((key, at) => ({ key, updatedAt: `2026-01-01T00:00:0${at}.000Z` }) as FeatureRecord);
		const untouched = (async () => {
			throw new Error("durable cursor table must not be touched without a scope");
		}) as unknown as SQL;
		const configs = [undefined, {}, { host: "", port: 7410 }, { host: "test-host" }, { host: 42, port: 7410 }, { host: "test-host", port: Number.NaN }] as unknown[];
		for (const config of configs) {
			const context = { deps: { sql: untouched, config }, features: { list: listing(all) } } as unknown as Pick<ServerContext, "features" | "deps">;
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
		}
	});
});
