/**
 * Migration step 48 recovers from a failed concurrent build. `migrate()` drops an INVALID
 * `memory_forgotten_at_idx` before the step runs, so the step builds it again. A valid index
 * is never dropped. Live Postgres only:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.invalid-index
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const describeLive = PG_URL ? describe : describe.skip;

interface IndexState {
	oid: string;
	valid: boolean;
}

describeLive("migration step 48 recovers an invalid forgotten-at index", () => {
	let store: IndexStore;
	let raw: SQL;

	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
	});

	afterAll(async () => {
		await raw.close();
	});

	async function indexState(): Promise<IndexState | null> {
		const rows = (await raw`
			select pg_class.oid::text as oid, pg_index.indisvalid as valid
			from pg_class
			join pg_index on pg_index.indexrelid = pg_class.oid
			where pg_class.relname = 'memory_forgotten_at_idx'`) as Array<IndexState>;
		return rows[0] ?? null;
	}

	test("an INVALID index is dropped and built again when step 48 runs", async () => {
		await raw`delete from schema_migrations where version = 48`;
		await raw.unsafe("update pg_index set indisvalid = false where indexrelid = 'memory_forgotten_at_idx'::regclass");
		const invalid = await indexState();
		expect(invalid?.valid).toBe(false);

		await store.migrate();

		const rebuilt = await indexState();
		expect(rebuilt?.valid).toBe(true);
		expect(rebuilt?.oid).not.toBe(invalid?.oid);
		const ledger = await raw`select version from schema_migrations where version = 48`;
		expect(ledger).toHaveLength(1);
	});

	test("a valid index is left alone when step 48 runs again", async () => {
		await raw`delete from schema_migrations where version = 48`;
		const before = await indexState();
		expect(before?.valid).toBe(true);

		await store.migrate();

		expect(await indexState()).toEqual(before);
	});
});
