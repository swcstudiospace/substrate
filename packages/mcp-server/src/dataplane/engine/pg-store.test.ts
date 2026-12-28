import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { IndexStore } from "../../index-store.ts";
import type { Transition } from "./store.ts";
import type { FeatureRecord } from "./types.ts";

const url = process.env.SUBSTRATE_TEST_PG_URL;

describe.skipIf(!url)("the data plane store in Postgres", () => {
	test("inserts once, swaps only from the read version, and lists within the visible repositories", async () => {
		const index = new IndexStore(url as string, { migrationOptIns: { dataplane: true } });
		const sql = new SQL(url as string);
		const prefix = `test-${process.pid}-${Date.now()}-`;
		const feature = "CF-CORE-01";
		const at = "2026-12-28T11:00:00.000Z";
		const record: FeatureRecord = { feature, key: `${prefix}a`, state: "issued", version: 1, owner: "cursor", repo: "Acme/A", data: { note: "one" }, createdAt: at, updatedAt: at };
		const row: Transition = { feature, key: record.key, version: 1, action: "create", from: null, to: "issued", actor: "cursor", inputDigest: null, event: null, at };
		const moved: FeatureRecord = { ...record, state: "delivered", version: 2, data: { note: "two" }, updatedAt: "2026-12-28T11:00:01.000Z" };
		const move: Transition = { ...row, version: 2, action: "deliver", from: "issued", to: "delivered", inputDigest: "d", at: moved.updatedAt };
		try {
			await index.migrate();
			const store = index.featureStore();
			expect(await store.insert(record, row)).toBe(true);
			expect(await store.insert(record, row)).toBe(false);
			expect(await store.swap(moved, move)).toBe(true);
			expect(await store.swap(moved, move)).toBe(false);
			expect(await store.get(feature, record.key)).toEqual(moved);
			expect(await store.lastTransition(feature, record.key)).toEqual(move);
			const listed = async (visibleRepos: readonly string[] | null) => (await store.list(feature, { keyPrefix: prefix, state: "delivered", limit: 10, visibleRepos })).map((found) => found.key);
			expect(await listed(["acme/a"])).toEqual([record.key]);
			expect(await listed([])).toEqual([]);
			expect(await listed(null)).toEqual([record.key]);
		} finally {
			await sql`delete from dataplane_transitions where record_key = ${record.key}`.catch(() => undefined);
			await sql`delete from dataplane_records where record_key = ${record.key}`.catch(() => undefined);
			await sql.close();
			await index.close();
		}
	});
});
