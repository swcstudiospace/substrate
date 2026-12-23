/**
 * `memoryEntriesAfterCursor` pages in raw `(created, id)` order: the cursor carries `created` at the column's
 * microsecond precision, so paging neither repeats a row nor reorders sub-millisecond entries by id.
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = `ut-memcursor-${Date.now().toString(36)}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("memoryEntriesAfterCursor", () => {
	let raw: SQL;
	let index: IndexStore;
	// Two rows share a millisecond with id order opposite to their microsecond order; the far-future instant keeps other suites' rows out.
	const rows = [
		[`${RUN}-b`, "2999-01-01 00:00:00.000100+00"],
		[`${RUN}-a`, "2999-01-01 00:00:00.000900+00"],
		[`${RUN}-c`, "2999-01-01 00:00:00.001500+00"],
	] as const;

	beforeAll(async () => {
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		for (const [id, created] of rows) {
			await raw`insert into memory_entries (id, scope, kind, body, writer, entry_hash, created)
				values (${id}, ${`repo:${RUN}`}, 'fact', ${id}, 'test', ${id}, ${created}::text::timestamptz)`;
		}
	});

	afterAll(async () => {
		await raw`delete from memory_entries where id like ${`${RUN}-%`}`;
		await raw.close();
		await index.close();
	});

	test("batch-1 paging returns every row exactly once and then ends", async () => {
		const seen: string[] = [];
		let cursor: string | null = "2999-01-01T00:00:00.000000Z|";
		for (let page = 0; page <= rows.length && cursor !== null; page += 1) {
			const result: { entries: Array<{ id: string }>; nextCursor: string | null } = await index.memoryEntriesAfterCursor(cursor, 1);
			seen.push(...result.entries.map((entry) => entry.id));
			cursor = result.nextCursor;
		}
		expect(seen).toEqual([`${RUN}-b`, `${RUN}-a`, `${RUN}-c`]);
		expect(cursor).toBeNull();
	});
});
