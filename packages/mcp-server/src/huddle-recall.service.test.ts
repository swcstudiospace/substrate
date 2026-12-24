/**
 * v1.20 HC-40 on a real index: a later task finds a closed huddle's decision and thread after the huddle's graph is gone, and nothing is copied
 * out of the graph scope where that would let more surfaces read it.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test huddle-recall.service
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { randomBytes } from "node:crypto";
import { ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { fakeDelta } from "./delta-rooms.test-support.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import { defined } from "./test-support.ts";
import type { Surface } from "./types.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const REPO = `acme/hc40-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

let store: IndexStore;
let raw: SQL;
const graphs: string[] = [];

describeLive("a huddle summary in later recall (HC-40)", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
	});

	afterAll(async () => {
		await raw`delete from memory_entries where graph_id in ${raw(graphs)}`;
		await raw`delete from graph_index where graph_id in ${raw(graphs)}`;
		await raw.close();
		await store.close();
	});

	/** A task in `repo` (or in none) with a huddle that `closer` opened and closed with a summary only this case has. */
	async function closed(name: string, options: { repo?: string | null; env?: (graphId: string) => Record<string, string>; closer?: Surface } = {}) {
		const graphId = `ut-${RUN}-${randomBytes(4).toString("hex")}`;
		graphs.push(graphId);
		const repo = options.repo === undefined ? REPO : options.repo;
		await store.registerGraph({ graph_id: graphId, ...(repo === null ? {} : { repo }) });
		const substrate = new Substrate(
			loadConfig({ SUBSTRATE_DELTA_ROOMS: "on", SUBSTRATE_DELTA_ORG: "org_1", SUBSTRATE_DELTA_SURFACES: "omp,muse,guest-01", SUBSTRATE_HUDDLE: "on", SUBSTRATE_HUDDLE_RECALL: "on", ...options.env?.(graphId) }),
			{ index: store, greptime: new FakeLedger() as unknown as GreptimeClient, cache: new ReadThroughCache({ redis: null, enabled: false, log: () => {} }), steering: { history: null, liveSessions: null }, deltaRun: fakeDelta().run },
		);
		const closer = options.closer ?? "omp";
		const word = `decision${name}${RUN}`;
		const opened = await substrate.huddleOpen(closer, { graph_id: graphId, question: "which parser?", surfaces: ["muse"] });
		const huddleId = String(opened.body["huddle_id"]);
		const reply = await substrate.huddleClose(closer, { graph_id: graphId, huddle_id: huddleId, summary: `keep the new parser ${word}` });
		expect(reply.body).toMatchObject({ ok: true, state: "landed" });
		const scopes = async () => (await store.searchMemory(word, undefined, 10)).map((entry) => entry.scope).sort();
		return { substrate, graphId, huddleId, word, scopes, body: reply.body };
	}

	test("a new task finds the decision and its thread after the huddle's graph has ended", async () => {
		const h = await closed("found");
		expect(h.body["memory"]).toBe("kept");
		await store.setGraphStatus(h.graphId, "done");
		await raw`delete from graph_index where graph_id = ${h.graphId}`;
		const found = (await h.substrate.searchMemory(h.word, undefined, 10, false, "muse")).entries;
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ scope: `repo:${REPO}`, ttl: "permanent", graph_id: h.graphId, subject: `huddle:${h.huddleId}`, writer: "omp" });
		expect(found[0]?.source_event).toBeString();
		for (const part of [h.graphId, h.huddleId, `Delta thread ${String(h.body["thread_id"])}`]) expect(found[0]?.text).toContain(part);
	});

	test("with SUBSTRATE_HUDDLE_RECALL unset the summary stays at the graph", async () => {
		const h = await closed("off", { env: () => ({ SUBSTRATE_HUDDLE_RECALL: "" }) });
		expect(await h.scopes()).toEqual([`graph:${h.graphId}`]);
	});

	test("a task whose scope is registered keeps its summary at the graph", async () => {
		const h = await closed("reg", { env: (graphId) => ({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ [`graph:${graphId}`]: { kind: "programme", owner: "omp" } }), SUBSTRATE_MEMORY_SCOPE_GRANTS: JSON.stringify([{ scope: `graph:${graphId}`, grantee: "muse", access: "read-write", granted_by: "operator", granted_at: "2026-01-01T00:00:00.000Z" }]) }) });
		expect(await h.scopes()).toEqual([`graph:${h.graphId}`]);
	});

	test("a repository whose scope is registered keeps the graph copy only", async () => {
		const h = await closed("regrepo", { env: () => ({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ [`repo:${REPO}`]: { kind: "repo", owner: "omp" } }) }) });
		expect(await h.scopes()).toEqual([`graph:${h.graphId}`]);
		expect(h.body["memory"]).toBe("kept");
	});

	test("a task with no known repository keeps its summary at the graph", async () => {
		const h = await closed("norepo", { repo: null });
		expect(await h.scopes()).toEqual([`graph:${h.graphId}`]);
	});

	test("a guest that closes its huddle on a shared task keeps nothing", async () => {
		const h = await closed("guest", { closer: "guest-01", env: (graphId) => ({ SUBSTRATE_GUEST_TENANTS: "acme:guest-01", SUBSTRATE_GUEST_SHARED_GRAPHS: `acme:${graphId}` }) });
		expect(h.body["memory"]).toBe("skipped-guest");
		expect(await h.scopes()).toEqual([]);
	});
});
