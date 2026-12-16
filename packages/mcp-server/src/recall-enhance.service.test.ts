/**
 * The recall intelligence flags on the real memory search (v1.18 phase 120), against a real Postgres index and a Qdrant REST fake
 * under the plane: off is byte-identical, shadow serves the same answer, enforce adds vector-only entries the caller may see, and a
 * hidden `agent:` entry never leaks through the vector leg.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test recall-enhance.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { ExtraPlanes } from "./extra-planes.ts";
import { IndexStore } from "./index-store.ts";
import { loadExtraPlaneSettings } from "./planes/plane-settings.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const MARKER = `ut-enhance-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

let store: IndexStore;
let raw: SQL;

async function insert(id: string, scope: string, body: string, extra: { repo?: string; superseded_by?: string; kind?: string } = {}): Promise<void> {
	await raw`
		insert into memory_entries (id, scope, kind, body, subject, writer, entry_hash, version, repo, superseded_by, created)
		values (${id}, ${scope}, ${extra.kind ?? "fact"}, ${`${body} ${MARKER}`}, null, 'omp', ${`hash-${id}`}, 1, ${extra.repo ?? null}, ${extra.superseded_by ?? null}, now())`;
}

/** A Qdrant REST fake: every collection answers a search with the configured ids, best first. */
function qdrantFetch(hitsFor: (collection: string) => string[], calls: string[]): typeof fetch {
	return (async (url: string, init?: RequestInit) => {
		calls.push(`${init?.method ?? "GET"} ${url}`);
		if (url.endsWith("/healthz")) return new Response("ok", { status: 200 });
		const m = /collections\/([^/?]+)\/points\/search/.exec(url);
		if (m !== null) {
			const ids = hitsFor(m[1] ?? "");
			return new Response(JSON.stringify({ result: ids.map((id, i) => ({ id: `p-${id}`, score: 0.9 - i * 0.01, payload: { entry_id: id } })) }), { status: 200 });
		}
		return new Response(JSON.stringify({ result: true }), { status: 200 });
	}) as unknown as typeof fetch;
}

const teiFetch = (async (url: string) => {
	if (String(url).endsWith("/info")) return new Response(JSON.stringify({ model_id: "m", max_input_length: 512 }), { status: 200 });
	return new Response(JSON.stringify([[1, 0]]), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

async function substrateWith(env: Record<string, string>, hitsFor: (c: string) => string[], calls: string[] = []): Promise<Substrate> {
	const planes = await ExtraPlanes.start(loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow", SUBSTRATE_QDRANT_URL: "http://127.0.0.1:6333" }), { fetchImpl: qdrantFetch(hitsFor, calls) });
	return new Substrate(loadConfig({ TEI_URL: "http://tei.test", ...env }), { index: store, greptime: null, cache: new ReadThroughCache({ redis: null, enabled: false, log: () => {} }), teiFetch, extraPlanes: planes });
}

describeLive("recall intelligence on memory_search", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
		await insert(`${MARKER}-a`, "global", "the deploy runbook lives in docs");
		await insert(`${MARKER}-v1`, "global", "unrelated wording about shipping");
		await insert(`${MARKER}-hidden`, "agent:hermes", "hermes private note about shipping", { repo: "other" });
		await insert(`${MARKER}-old`, "global", "superseded shipping note", { superseded_by: `${MARKER}-a` });
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await raw`delete from memory_entries where body like ${`%${MARKER}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await store.close().catch(() => undefined);
	});

	const ids = (reply: { entries: { id: string }[] }) => reply.entries.map((e) => e.id).filter((id) => id.startsWith(MARKER));
	const vector = (c: string) => (c === "substrate_fact_v1" ? [`${MARKER}-v1`, `${MARKER}-hidden`, `${MARKER}-old`, "no-such-id"] : []);

	test("every switch off: the answer is the index answer, and no plane is consulted", async () => {
		const calls: string[] = [];
		const s = await substrateWith({}, vector, calls);
		const reply = await s.searchMemory("runbook", "global", 10, false, "omp");
		expect(ids(reply)).toEqual([`${MARKER}-a`]);
		expect(calls.filter((c) => c.includes("/points/search"))).toEqual([]);
		expect(s.recallEnhanceStats()).toBeNull();
	});

	test("shadow serves the identical answer and counts what it would add", async () => {
		const s = await substrateWith({ SUBSTRATE_RECALL_HYBRID: "shadow" }, vector);
		const reply = await s.searchMemory("runbook", "global", 10, false, "omp");
		expect(ids(reply)).toEqual([`${MARKER}-a`]);
		expect(s.recallEnhanceStats()?.hybrid).toMatchObject({ mode: "shadow", runs: 1, wouldAdd: 1, added: 0 });
	});

	test("enforce adds the vector-only entry the caller may see, never the hidden agent row or the superseded one", async () => {
		const s = await substrateWith({ SUBSTRATE_RECALL_HYBRID: "enforce", SUBSTRATE_RECALL_EXPLAIN: "on" }, vector);
		const reply = (await s.searchMemory("runbook", "global", 10, false, "omp")) as { entries: { id: string }[]; trace?: { order: string[] } };
		expect(ids(reply)).toEqual([`${MARKER}-a`, `${MARKER}-v1`]);
		expect(reply.trace?.order).toEqual([`${MARKER}-a`, `${MARKER}-v1`]);
		expect(s.recallEnhanceStats()?.hybrid.added).toBe(1);
	});

	test("a plane that is down leaves the answer as the index gave it", async () => {
		const s = await substrateWith({ SUBSTRATE_RECALL_HYBRID: "enforce" }, () => {
			throw new Error("qdrant down");
		});
		const reply = await s.searchMemory("runbook", "global", 10, false, "omp");
		expect(ids(reply)).toEqual([`${MARKER}-a`]);
	});

	test("negative memory: a repeat query that found nothing skips the fan-out until a write bumps the epoch", async () => {
		const s = await substrateWith({ SUBSTRATE_RECALL_NEGATIVE: "on" }, () => []);
		const q = `nothing-matches-${RUN}`;
		expect((await s.searchMemory(q, "global", 10, false, "omp")).entries).toEqual([]);
		expect((await s.searchMemory(q, "global", 10, false, "omp")).entries).toEqual([]);
		expect(s.recallEnhanceStats()?.negative).toMatchObject({ remembered: 1, hits: 1 });
	});
});
