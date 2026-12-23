/**
 * The index statements of the phase 132 checks, against a real Postgres. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test consistency-live.pg
 *
 * Every row carries `RUN` in its id; `afterAll` removes them.
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "../index-store.ts";
import { forgetMarker } from "../memory-forget.ts";
import { defined } from "../test-support.ts";
import { forgottenEntries, paritySample, planeClocks, planeReaders } from "./consistency-live.ts";
import { planeReport } from "./reconcile-rows.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = `ut-xfd132-${Date.now().toString(36)}`;
const FORGET = `fg_${[...RUN].map((char) => char.charCodeAt(0).toString(16)).join("").padEnd(26, "0").slice(-26)}`;
const OFF = { configured: false, query: async () => ({ ok: false as const, reason: "not-configured" as const }), snapshot: () => ({ version: null, database: "wh", latencyMs: null }) };

const describeLive = PG_URL ? describe : describe.skip;

describeLive("phase 132 index reads against a live index", () => {
	let index: IndexStore;
	let sql: SQL;
	const put = (label: string, created: string, supersededBy: string | null, hash: string | null = `${RUN}-${label}`) => sql`
		insert into memory_entries (id, scope, kind, body, writer, ttl, source_event, created, superseded_by, entry_hash)
		values (${`${RUN}-${label}`}, ${RUN}, 'fact', ${`${RUN} ${label}`}, 'cursor', 'permanent', 'evt_proof', ${created}::timestamptz, ${supersededBy}, ${hash})`;

	beforeAll(async () => {
		const url = defined(PG_URL, "SUBSTRATE_TEST_PG_URL");
		index = new IndexStore(url);
		await index.migrate();
		sql = new SQL(url, { max: 2 });
		await put("a", "2026-01-01T00:00:00Z", null);
		await put("unhashed", "2026-01-01T00:00:00Z", null, null);
		await put("young", new Date().toISOString(), null);
		await put("gone", "2026-01-01T00:00:00Z", forgetMarker(FORGET));
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await sql`delete from memory_entries where scope = ${RUN}`.catch(() => undefined);
		await sql.close({ timeout: 1 }).catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("the parity sample is repeatable and holds settled, hashed entries in force", async () => {
		const mine = (await paritySample(sql, null, 100_000, "seed")).filter((item) => item.id.startsWith(RUN));
		expect(mine).toEqual([{ id: `${RUN}-a`, cls: "memory", kind: "fact", contentHash: `${RUN}-a` }]);
		const few = await paritySample(sql, null, 1, "seed");
		expect(await paritySample(sql, null, 1, "seed")).toEqual(few);
	});

	test("unhashed entries do not consume the parity sample limit", async () => {
		for (let i = 0; i < 5; i++) await put(`h${i}`, "2026-01-01T00:00:00Z", null);
		for (let i = 0; i < 20; i++) await put(`u${i}`, "2026-01-01T00:00:00Z", null, null);
		for (const seed of ["seed-a", "seed-b", "seed-c"]) {
			const sample = await paritySample(sql, null, 3, seed);
			expect(sample).toHaveLength(3);
			expect(sample.every((item) => item.contentHash !== undefined && item.contentHash !== "")).toBe(true);
		}
	});

	test("a forget id names exactly the entries it tombstoned", async () => {
		expect([...(await forgottenEntries(sql, index, FORGET)).keys()]).toEqual([`${RUN}-gone`]);
		expect((await forgottenEntries(sql, index, `fg_${"f".repeat(26)}`)).size).toBe(0);
	});

	test("the index and outbox rows and the index clock read back", async () => {
		const report = await planeReport(planeReaders({ greptime: null, sql, databend: OFF, planes: null, cdcRelay: false }), Date.now());
		const row = (plane: string) => report.rows.find((entry) => entry.plane === plane);
		expect(row("index")?.count).toBeGreaterThanOrEqual(3);
		expect(row("outbox")).toMatchObject({ state: "read", count: expect.any(Number), dlqDepth: expect.any(Number) });
		expect(row("databend")?.state).toBe("off");
		expect(await planeClocks({ sql, databend: OFF, clickhouse: null })).toEqual([{ plane: "index", state: "ok", skewMs: expect.any(Number) }]);
	});
});
