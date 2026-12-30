/**
 * XFD-43: the `trace_id` expand step on the Timescale mirror, up and down, against a real Postgres. Skipped unless a database is
 * given; the test makes a scratch database of its own and drops it.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test timescale-ledger.pg
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eventHash, normalizeEvent } from "./event.ts";
import { TimescaleLedger, TRACE_ID_MIGRATION } from "./timescale-ledger.ts";
import { defined } from "./test-support.ts";
import type { SubstrateEvent } from "./types.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const describeLive = PG_URL ? describe : describe.skip;
const DATABASE = `ut_xfd133_${Date.now().toString(36)}`;

/** The mirror as it stood before the step. */
const BEFORE = [
	`CREATE TABLE "agent_events" ("ts" timestamptz NOT NULL, "id" text NOT NULL, "surface" text, "session_id" text, "graph_id" text, "node_id" text, "linear_identifier" text, "step" bigint, "repo" text, "branch" text, "actor" text, "kind" text, "summary" text, "payload" text, "hash" text, "prev" text, PRIMARY KEY ("ts", "id"))`,
	`CREATE TABLE "event_ingest" ("ingested_at" timestamptz NOT NULL, "event_id" text NOT NULL, "event_ts" timestamptz, "graph_id" text)`,
];

function event(session: string, traceId?: string): SubstrateEvent {
	return normalizeEvent({ surface: "omp", kind: "note", summary: "x", session_id: session, ...(traceId === undefined ? {} : { trace_id: traceId }) }, null, undefined, { typedFields: traceId !== undefined });
}

test("the step is expand-only and its down is a separate contract statement", () => {
	expect(TRACE_ID_MIGRATION.phase).toBe("expand");
	expect(TRACE_ID_MIGRATION.sql).not.toMatch(/\b(drop|delete|update|not null)\b/i);
	expect(TRACE_ID_MIGRATION.down).toContain("DROP COLUMN IF EXISTS");
});

describeLive("trace_id on agent_events", () => {
	let admin: SQL;
	let sql: SQL;
	const ledgers: TimescaleLedger[] = [];
	let url = "";
	const ledger = (): TimescaleLedger => {
		const created = new TimescaleLedger(url);
		ledgers.push(created);
		return created;
	};
	const hasColumn = async (): Promise<boolean> => ((await sql`select 1 from information_schema.columns where table_name = 'agent_events' and column_name = 'trace_id'`) as unknown[]).length > 0;

	beforeAll(async () => {
		const base = new URL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		admin = new SQL(base.toString(), { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${DATABASE}`);
		base.pathname = `/${DATABASE}`;
		url = base.toString();
		sql = new SQL(url, { max: 1 });
		for (const statement of BEFORE) await sql.unsafe(statement);
	});

	afterAll(async () => {
		for (const entry of ledgers) await entry.close();
		await sql.close();
		await admin.unsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
		await admin.close();
	});

	test("hourLeaves on a database without the mirror tables resolves no leaves", async () => {
		const empty = `${DATABASE}_empty`;
		await admin.unsafe(`CREATE DATABASE ${empty}`);
		const base = new URL(url);
		base.pathname = `/${empty}`;
		const bare = new TimescaleLedger(base.toString());
		try {
			expect(await bare.hourLeaves(0)).toEqual([]);
		} finally {
			await bare.close();
			await admin.unsafe(`DROP DATABASE IF EXISTS ${empty} WITH (FORCE)`);
		}
	});

	test("before, up twice, and down: every insert lands, the id is stamped only when the event has one, and no row is lost", async () => {
		const early = event("before", "trace-early");
		await ledger().insertEvent(early);
		expect(await hasColumn()).toBe(false);

		const after = ledger();
		await after.expandTraceId();
		await after.expandTraceId();
		const traced = event("traced", "trace-1");
		const plain = event("plain");
		await after.insertEvent(traced);
		await after.insertEvent(plain);
		const rows = (await sql`select id, trace_id from agent_events`) as Array<{ id: string; trace_id: string | null }>;
		expect(Object.fromEntries(rows.map((row) => [row.id, row.trace_id]))).toEqual({ [early.id]: null, [traced.id]: "trace-1", [plain.id]: null });

		// Reads carry the trace_id the hash was computed with, so a recomputed hash matches the stored one.
		const read = await after.queryEvents({ match: { session_id: "traced" }, includePayload: true });
		expect(read).toHaveLength(1);
		expect(read[0]?.trace_id).toBe("trace-1");
		const { hash, ...unhashed } = plain;
		expect(eventHash(unhashed)).toBe(hash);

		await sql.unsafe(TRACE_ID_MIGRATION.down);
		expect(await hasColumn()).toBe(false);
		await ledger().insertEvent(event("contracted", "trace-2"));
		expect(((await sql`select count(*)::int as n from agent_events`) as Array<{ n: number }>)[0]?.n).toBe(4);
	});

	test("the expand and contract steps applied directly in SQL under a warm cache: traced inserts land the id, and none names the dropped column", async () => {
		const writer = ledger();
		const before = event("ext-before", "trace-ext-0");
		await writer.insertEvent(before);
		await sql.unsafe(TRACE_ID_MIGRATION.sql);
		const traced = event("ext-traced", "trace-ext-1");
		await writer.insertEvent(traced);
		const stamped = (await sql`select trace_id from agent_events where id = ${traced.id}`) as Array<{ trace_id: string | null }>;
		expect(stamped[0]?.trace_id).toBe("trace-ext-1");

		await sql.unsafe(TRACE_ID_MIGRATION.down);
		await writer.insertEvent(event("ext-contracted", "trace-ext-2"));
		await writer.queryEvents({ match: { session_id: "ext-contracted" } });
	});
});
