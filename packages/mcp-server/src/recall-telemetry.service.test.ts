/**
 * Telemetry and lineage through the real service and a real Postgres index (v1.18 phase 122): a memory search publishes one event
 * that holds a hash and counts and never the query text; the answer is the same with telemetry on or off; a Redpanda that
 * is down changes nothing; lineage reports the entry and names every gap.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test recall-telemetry.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { ExtraPlanes } from "./extra-planes.ts";
import { IndexStore } from "./index-store.ts";
import { loadExtraPlaneSettings } from "./planes/plane-settings.ts";
import { loadAnalyticsSettings } from "./analytics-settings.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const MARKER = `ut-telemetry-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;
let store: IndexStore;
let raw: SQL;

async function substrate(env: Record<string, string>, produced: string[], redpandaDown = false): Promise<Substrate> {
	const fetchImpl = (async (url: string, init?: RequestInit) => {
		if (url.includes("/topics/")) {
			if (redpandaDown) throw new Error("redpanda down");
			produced.push(String(init?.body));
			return new Response("{}", { status: 200 });
		}
		return new Response("{}", { status: 200 });
	}) as unknown as typeof fetch;
	const analytics = loadAnalyticsSettings(env);
	const planes = await ExtraPlanes.start(loadExtraPlaneSettings({ SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082" }), { fetchImpl, analytics });
	return new Substrate(loadConfig(env), { index: store, greptime: null, cache: new ReadThroughCache({ redis: null, enabled: false, log: () => {} }), extraPlanes: planes });
}

describeLive("recall telemetry and lineage", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
		await raw`insert into memory_entries (id, scope, kind, body, subject, writer, entry_hash, version, created) values (${`${MARKER}-a`}, 'global', 'fact', ${`secret deployment ritual ${MARKER}`}, null, 'omp', 'h-a', 1, now())`;
		await raw`insert into memory_entries (id, scope, kind, body, subject, writer, entry_hash, version, supersedes, created) values (${`${MARKER}-b`}, 'global', 'fact', ${`secret deployment ritual v2 ${MARKER}`}, null, 'omp', 'h-b', 2, ${`${MARKER}-a`}, now())`;
		await raw`update memory_entries set superseded_by = ${`${MARKER}-b`} where id = ${`${MARKER}-a`}`;
	});
	afterAll(async () => {
		if (!PG_URL) return;
		await raw`delete from memory_entries where body like ${`%${MARKER}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await store.close().catch(() => undefined);
	});

	test("telemetry off publishes nothing", async () => {
		const produced: string[] = [];
		const s = await substrate({}, produced);
		await s.searchMemory("ritual", "global", 10, false, "omp");
		await new Promise((r) => setTimeout(r, 10));
		expect(produced).toEqual([]);
	});

	test("telemetry on publishes one event with a hash and counts, never the query text, and the answer is unchanged", async () => {
		const produced: string[] = [];
		const plain = await (await substrate({}, [])).searchMemory("ritual", "global", 10, false, "omp");
		const s = await substrate({ SUBSTRATE_RECALL_TELEMETRY: "on" }, produced);
		const reply = await s.searchMemory("ritual", "global", 10, false, "omp");
		await new Promise((r) => setTimeout(r, 10));
		expect(reply.entries.map((e) => e.id)).toEqual(plain.entries.map((e) => e.id));
		expect(produced).toHaveLength(1);
		expect(produced[0]).not.toContain("ritual");
		const record = (JSON.parse(produced[0] ?? "{}") as { records: { key: string; value: { body: string } }[] }).records[0];
		expect(record?.key).toBe("omp");
		const event = JSON.parse(record?.value.body ?? "{}") as { entries: number; scopeKind: string; queryHash: string };
		expect(event).toMatchObject({ entries: reply.entries.length, scopeKind: "global" });
		expect(event.queryHash).toMatch(/^[0-9a-f]{16}$/);
		expect(s.analyticsStats()?.telemetry.published).toBe(1);
	});

	test("a Redpanda that is down fails the publish, never the search", async () => {
		const s = await substrate({ SUBSTRATE_RECALL_TELEMETRY: "on" }, [], true);
		const reply = await s.searchMemory("ritual", "global", 10, false, "omp");
		await new Promise((r) => setTimeout(r, 10));
		expect(reply.entries.length).toBeGreaterThan(0);
		expect(s.analyticsStats()?.telemetry).toMatchObject({ published: 0, failed: 1 });
	});

	test("lineage names the entry, both versions, and every gap; a hidden or missing entry is just absent", async () => {
		const s = await substrate({}, []);
		const l = await s.memoryLineage(`${MARKER}-a`, { surface: "omp" });
		expect(l.stages.find((x) => x.stage === "entry")?.status).toBe("present");
		expect(l.versions).toEqual([{ id: `${MARKER}-b`, relation: "superseded-by" }]);
		expect(l.stages.find((x) => x.stage === "receipt")?.status).toBe("unknown");
		expect(l.stages.find((x) => x.stage === "outbox")?.status).toBe("not-applicable");
		expect(l.stages.find((x) => x.stage === "cdc")?.status).toBe("not-recorded");
		expect(l.complete).toBe(false);
		expect((await s.memoryLineage("no-such-id", { surface: "omp" })).stages).toEqual([{ stage: "entry", status: "absent" }]);
	});

	test("attribution and the forecast say unavailable without ClickHouse, never zeros", async () => {
		const s = await substrate({}, []);
		expect(await s.recallAttributionReport(1)).toEqual({ ok: false, reason: "unavailable" });
		expect(await s.sloBurnForecast({ objective: 0.99, windowMs: 86_400_000 })).toEqual({ state: "unavailable" });
	});
});
