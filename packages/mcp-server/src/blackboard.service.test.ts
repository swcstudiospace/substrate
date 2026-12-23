/**
 * Programme blackboards (F2, SPE-51528) through the real memory gate against a live index: the board is an F14 programme scope over `memory_entries`,
 * its entries are `ttl: graph`, and close-out promotes through the ordinary write gate, so a fake would test none of it. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test blackboard.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const BOARD_ID = `bb-${RUN}`;
const BOARD = `graph:${BOARD_ID}`;
const DEST = `repo:swcstudiospace/bb-${RUN}`;
const NOW = "2026-12-19T00:00:00.000Z";
const describeLive = PG_URL ? describe : describe.skip;

describeLive("blackboards against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	let ledger: FakeLedger;
	const make = (mode: string, grants: unknown[] = [{ scope: BOARD, grantee: "muse", access: "read-write", granted_by: "claude-code", granted_at: NOW }]) =>
		new Substrate(
			loadConfig({ SUBSTRATE_BLACKBOARD: mode, SUBSTRATE_PG_URL: PG_URL as string, SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ [BOARD]: { kind: "programme", owner: "omp" } }), SUBSTRATE_MEMORY_SCOPE_GRANTS: JSON.stringify(grants) }),
			{ index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } },
		);
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		ledger = new FakeLedger();
		await index.migrate();
		await index.registerGraph({ graph_id: BOARD_ID, status: "running" });
	}, 120_000);
	afterAll(async () => {
		await raw`delete from memory_entries where scope in (${BOARD}, ${DEST})`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`%${BOARD_ID}%`}`.catch(() => undefined);
		await raw`delete from graph_index where graph_id = ${BOARD_ID}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("off refuses every tool; an unregistered or non-programme scope is not-found", async () => {
		const off = make("off");
		expect((await off.blackboardPost("omp", { board: BOARD, kind: "fact", text: "x" })).body).toMatchObject({ error: "blackboard-disabled" });
		expect((await off.blackboardRead("omp", { board: BOARD })).status).toBe(503);
		const on = make("enforce");
		expect((await on.blackboardRead("omp", { board: "graph:not-registered" })).status).toBe(404);
		expect((await on.blackboardPost("omp", { board: "agent:omp", kind: "fact", text: "x" })).status).toBe(404);
		expect((await on.blackboardPost(null, { board: BOARD, kind: "fact", text: "x" })).status).toBe(401);
	});

	test("the owner and a granted surface post; an ungranted surface is refused at post and read; provenance is intact on read", async () => {
		const on = make("enforce");
		expect((await on.blackboardPost("omp", { board: BOARD, kind: "decision", subject: "api", text: "use REST" })).status).toBe(200);
		expect((await on.blackboardPost("muse", { board: BOARD, kind: "fact", subject: "latency", text: "p95 is 80ms v1" })).status).toBe(200);
		expect((await on.blackboardPost("muse", { board: BOARD, kind: "fact", subject: "latency", text: "p95 is 60ms v2" })).status).toBe(200);
		expect((await on.blackboardPost("muse", { board: BOARD, kind: "todo", text: "write the docs" })).status).toBe(200);
		expect((await on.blackboardPost("hermes", { board: BOARD, kind: "fact", text: "I am not granted" })).status).toBe(403);
		expect((await on.blackboardRead("hermes", { board: BOARD })).status).toBe(403);
		const read = await on.blackboardRead("omp", { board: BOARD });
		expect(read.body).toMatchObject({ ok: true, closed: false, owner: "omp" });
		const entries = read.body.entries as Array<{ subject: string | null; writer: string; text: string; kind: string }>;
		expect(entries.find((e) => e.subject === "api")).toMatchObject({ writer: "omp", kind: "decision" });
		expect(entries.some((e) => e.text === "I am not granted")).toBe(false);
	});

	test("a bad kind, empty text and the reserved subject are refused", async () => {
		const on = make("enforce");
		expect((await on.blackboardPost("omp", { board: BOARD, kind: "handoff", text: "x" })).status).toBe(400);
		expect((await on.blackboardPost("omp", { board: BOARD, kind: "fact", text: " " })).status).toBe(400);
		expect((await on.blackboardPost("omp", { board: BOARD, kind: "fact", subject: "blackboard:closed", text: "x" })).status).toBe(400);
	});

	test("only the owner or an operator closes; shadow and dry_run plan and write nothing", async () => {
		const on = make("enforce");
		expect((await on.blackboardClose("muse", false, { board: BOARD, destination: DEST })).body).toMatchObject({ error: "blackboard-owner-required" });
		expect((await on.blackboardClose("omp", false, { board: BOARD, destination: BOARD })).status).toBe(400);
		expect((await on.blackboardClose("omp", false, { board: BOARD, destination: "global" })).status).toBe(400);
		const shadow = await make("shadow").blackboardClose("omp", false, { board: BOARD, destination: DEST });
		expect(shadow.body).toMatchObject({ ok: true, wrote: false, mode: "shadow" });
		const dry = await on.blackboardClose("omp", false, { board: BOARD, destination: DEST, dry_run: true });
		expect(dry.body).toMatchObject({ ok: true, wrote: false });
		expect(((dry.body.promotions as unknown[]) ?? []).length).toBe(2);
		expect(dry.body.skipped).toMatchObject({ todo: 1 });
		expect((await raw`select count(*)::int as n from memory_entries where scope = ${DEST}`)[0]?.n).toBe(0);
	});

	test("enforce close promotes the newest of each subject with a source footer, marks the board closed, and refuses further posts and a second close", async () => {
		const on = make("enforce");
		const closed = await on.blackboardClose("omp", false, { board: BOARD, destination: DEST });
		expect(closed).toMatchObject({ status: 200, body: { ok: true, wrote: true, closed_marked: true } });
		const promoted = (closed.body.promotions as Array<{ outcome: string }>).map((p) => p.outcome);
		expect(promoted).toEqual(["promoted", "promoted"]);
		const rows = (await raw`select subject, body, ttl from memory_entries where scope = ${DEST} order by subject`) as Array<{ subject: string; body: string; ttl: string }>;
		expect(rows.map((r) => r.subject)).toEqual([`bb:${BOARD_ID}:api`, `bb:${BOARD_ID}:latency`]);
		expect(rows.every((r) => r.ttl === "permanent")).toBe(true);
		expect(rows.find((r) => r.subject.endsWith(":latency"))?.body).toContain("60ms v2");
		expect(rows.find((r) => r.subject.endsWith(":latency"))?.body).toContain(`from blackboard ${BOARD}, entry `);
		expect((await on.blackboardPost("omp", { board: BOARD, kind: "fact", text: "late" })).body).toMatchObject({ error: "blackboard-closed" });
		expect((await on.blackboardClose("omp", false, { board: BOARD, destination: DEST })).body).toMatchObject({ error: "blackboard-closed" });
		expect(ledger.byAction("blackboard.closed")).toHaveLength(1);
		expect((await on.blackboardRead("omp", { board: BOARD })).body).toMatchObject({ closed: true });
	});
});
