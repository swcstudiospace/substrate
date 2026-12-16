/**
 * The NF21 recorded-recall producer on the real memory search (v1.18 phase 121). With SUBSTRATE_RECALL_REPLAY on, a computed recall
 * publishes one record to fabric-cdc.recall whose hits are the served entry ids, in order, and carries no query text. Off publishes
 * nothing. A repeat of the same search is served from the cache and publishes nothing more.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test recall-replay.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { ExtraPlanes } from "./extra-planes.ts";
import { IndexStore } from "./index-store.ts";
import { parseRecallRecord } from "./recall-replay.ts";
import { RECALL_REPLAY_TOPIC } from "./recall-replay-producer.ts";
import { loadExtraPlaneSettings } from "./planes/plane-settings.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const MARKER = `ut-replay-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;
const teiFetch = (async () => new Response(JSON.stringify([[1, 0]]), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

let store: IndexStore;
let raw: SQL;

async function insert(id: string, body: string): Promise<void> {
	await raw`
		insert into memory_entries (id, scope, kind, body, subject, writer, entry_hash, version, repo, superseded_by, created)
		values (${id}, 'global', 'fact', ${`${body} ${MARKER}`}, null, 'omp', ${`hash-${id}`}, 1, null, null, now())`;
}

/** Builds a substrate whose Redpanda proxy is a fake that keeps every produced body. */
async function substrate(env: Record<string, string>, produced: string[]): Promise<Substrate> {
	const fetchImpl = (async (url: string, init?: RequestInit) => {
		if (url.includes("/topics/")) produced.push(String(init?.body));
		return new Response("{}", { status: 200 });
	}) as unknown as typeof fetch;
	const planes = await ExtraPlanes.start(loadExtraPlaneSettings({ SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082" }), { fetchImpl });
	return new Substrate(loadConfig({ TEI_URL: "http://tei.test", ...env }), {
		index: store,
		greptime: null,
		cache: new ReadThroughCache({ redis: null, enabled: true, log: () => {} }),
		teiFetch,
		extraPlanes: planes,
	});
}

/** The record a produced proxy body carries: `records[0].value.body` is the record's JSON text. */
function recordOf(body: string): unknown {
	const wire: { records: { value: { body: string } }[] } = JSON.parse(body);
	return JSON.parse(wire.records[0]?.value.body ?? "null");
}

/** The publish is fire-and-forget; a short bounded wait lets it reach the fake proxy. */
async function settle(produced: string[], expected: number): Promise<void> {
	for (let i = 0; i < 100 && produced.length < expected; i++) await new Promise((resolve) => setTimeout(resolve, 5));
}

describeLive("the recorded-recall producer on the real search (NF21)", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
		await insert(`${MARKER}-a`, "runbook deploy window");
		await insert(`${MARKER}-b`, "runbook rollback window");
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await raw`delete from memory_entries where body like ${`%${MARKER}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await store.close().catch(() => undefined);
	});

	test("off: a computed recall publishes nothing", async () => {
		const produced: string[] = [];
		const s = await substrate({}, produced);
		const reply = await s.searchMemory("runbook", "global", 10, false, "omp");
		expect(reply.entries.length).toBeGreaterThan(0);
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(produced).toEqual([]);
	});

	test("on: each computed recall publishes one record of its served ids, in order, with no query text", async () => {
		const produced: string[] = [];
		const s = await substrate({ SUBSTRATE_RECALL_REPLAY: "on" }, produced);
		const reply = await s.searchMemory("runbook", "global", 10, false, "omp");
		await settle(produced, 1);
		expect(produced).toHaveLength(1);
		const body = produced[0] ?? "";
		expect(body).not.toContain("runbook");
		const record = parseRecallRecord(recordOf(body));
		expect(record).not.toBeNull();
		expect(record?.hits.map((hit) => hit.key)).toEqual(reply.entries.map((entry) => entry.id));
		expect(record?.hits[0]?.ranks).toEqual({ index: 1 });
		expect(RECALL_REPLAY_TOPIC).toBe("fabric-cdc.recall");

		// A degraded answer is never cached, so the second search is computed again and records again.
		const second = await s.searchMemory("rollback", "global", 10, false, "omp");
		await settle(produced, 2);
		expect(produced).toHaveLength(2);
		const next = parseRecallRecord(recordOf(produced[1] ?? ""));
		expect(next?.hits.map((hit) => hit.key)).toEqual(second.entries.map((entry) => entry.id));
	});
});
