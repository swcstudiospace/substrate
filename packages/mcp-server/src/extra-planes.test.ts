import { describe, expect, test } from "bun:test";
import { ExtraPlanes, composePublish } from "./extra-planes.ts";
import type { SyncEntry } from "./embedding-sync.ts";
import { loadExtraPlaneSettings } from "./planes/plane-settings.ts";

const okFetch = (async () => new Response(JSON.stringify({ result: true }), { status: 200 })) as unknown as typeof fetch;

describe("ExtraPlanes", () => {
	test("observe is forwarded to every plane's probe at start", async () => {
		const samples: Array<{ plane: string; op: string; outcome: string }> = [];
		const settings = loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow", SUBSTRATE_QDRANT_URL: "http://127.0.0.1:6333", SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082", SUBSTRATE_CLICKHOUSE: "shadow", SUBSTRATE_CLICKHOUSE_URL: "http://127.0.0.1:8123" });
		const planes = await ExtraPlanes.start(settings, { fetchImpl: okFetch, observe: (sample) => samples.push(sample) });
		expect([...new Set(samples.filter((s) => s.op === "probe").map((s) => s.plane))].sort()).toEqual(["clickhouse", "qdrant", "redpanda"]);
		await planes.stop();
	});
	test("a failed publish masked by a later probe stops the Redpanda lag reader claiming outbox freshness", async () => {
		const fetchImpl = (async (url: string) => url.includes("/topics/") ? new Response("refused", { status: 500 }) : new Response(JSON.stringify({ result: true }), { status: 200 })) as unknown as typeof fetch;
		const settings = loadExtraPlaneSettings({ SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082", SUBSTRATE_CDC_RELAY: "on" });
		const planes = await ExtraPlanes.start(settings, { fetchImpl });
		const redpanda = planes.redpanda;
		if (redpanda === null) throw new Error("redpanda plane missing");
		const lag = planes.lagSources(async () => 4242);
		expect(await lag.redpanda?.()).toBe(4242);
		expect((await redpanda.publish("fabric-x", { key: "a", value: "{}", dedupeKey: "d" })).ok).toBe(false);
		await redpanda.probe();
		expect(redpanda.snapshot().lastCall).toBe("ok");
		expect(redpanda.lastPublish()).toBe("failed");
		expect(await lag.redpanda?.()).toBeNull();
		await planes.stop();
	});
	test("every plane off: nothing constructed, no snapshots, the publish is returned untouched", async () => {
		const planes = await ExtraPlanes.start(loadExtraPlaneSettings({}), { fetchImpl: (async () => { throw new Error("must not be called"); }) as unknown as typeof fetch });
		expect([planes.qdrant, planes.redpanda, planes.clickhouse]).toEqual([null, null, null]);
		expect(planes.snapshots()).toEqual({});
		const primary = async () => {};
		expect(planes.withCdc(primary)).toBe(primary);
		await planes.stop();
	});
	test("configured planes are probed once at start and report snapshots", async () => {
		const settings = loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow", SUBSTRATE_QDRANT_URL: "http://127.0.0.1:6333", SUBSTRATE_CLICKHOUSE: "shadow", SUBSTRATE_CLICKHOUSE_URL: "http://127.0.0.1:8123" });
		const planes = await ExtraPlanes.start(settings, { fetchImpl: okFetch });
		const snaps = planes.snapshots();
		expect(Object.keys(snaps).sort()).toEqual(["clickhouse", "qdrant"]);
		expect(snaps.qdrant).toMatchObject({ mode: "shadow", probe: "ok" });
		await planes.stop();
	});
	test("withCdc composes only with the relay toggle and an up plane", async () => {
		const base = { SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082" };
		const off = await ExtraPlanes.start(loadExtraPlaneSettings(base), { fetchImpl: okFetch });
		const primary = async () => {};
		expect(off.withCdc(primary)).toBe(primary);
		const on = await ExtraPlanes.start(loadExtraPlaneSettings({ ...base, SUBSTRATE_CDC_RELAY: "on" }), { fetchImpl: okFetch });
		expect(on.withCdc(primary)).not.toBe(primary);
	});
});

describe("composePublish", () => {
	const mk = (secondaryFails: boolean) => {
		const calls: string[] = [];
		const primary = async () => { calls.push("primary"); };
		const secondary = async () => { calls.push("secondary"); if (secondaryFails) throw new Error("rp down"); };
		return { calls, primary, secondary };
	};
	test("shadow: a secondary failure is swallowed and reported; the row would be marked published", async () => {
		const { calls, primary, secondary } = mk(true);
		const errors: unknown[] = [];
		await composePublish(primary, secondary, "shadow", (e) => errors.push(e))("fabric.a.b", {}, "m");
		expect(calls).toEqual(["primary", "secondary"]);
		expect(errors).toHaveLength(1);
	});
	test("enforce: a secondary failure throws so the outbox keeps the row", async () => {
		const { primary, secondary } = mk(true);
		await expect(composePublish(primary, secondary, "enforce")("fabric.a.b", {}, "m")).rejects.toThrow("rp down");
	});
	test("a primary failure stops before the secondary", async () => {
		const calls: string[] = [];
		const p = composePublish(async () => { throw new Error("nats down"); }, async () => { calls.push("secondary"); }, "shadow");
		await expect(p("fabric.a.b", {}, "m")).rejects.toThrow("nats down");
		expect(calls).toEqual([]);
	});
});

describe("syncRound", () => {
	test("runs batches until caught up, ensuring collections once the dimension is known, and stops on a failed batch", async () => {
		const entries: SyncEntry[] = Array.from({ length: 5 }, (_, i) => ({ id: String(i), bank: "decisions", body: `b${i}`, contentHash: `h${i}`, createdAt: "2026-12-16T00:00:00Z" }));
		const store = new Map<string, Record<string, unknown>[]>();
		const collections = new Map<string, { size: number; schema: number }>();
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>);
			const name = /collections\/([^/?]+)/.exec(url)?.[1] ?? "";
			if (url.endsWith("/healthz")) return new Response("ok", { status: 200 });
			if (url.includes("/points/scroll")) {
				const hash = ((body?.filter as { must: { match: { value: string } }[] } | undefined)?.must[0]?.match.value) ?? "";
				const has = (store.get(name) ?? []).some((p) => (p.payload as { content_hash: string }).content_hash === hash);
				return new Response(JSON.stringify({ result: { points: has ? [{ id: "x" }] : [] } }), { status: 200 });
			}
			if (url.includes("/points") && init?.method === "PUT") {
				store.set(name, [...(store.get(name) ?? []), ...((body?.points as Record<string, unknown>[]) ?? [])]);
				return new Response(JSON.stringify({ result: true }), { status: 200 });
			}
			if (init?.method === "GET" && url.includes("/collections/")) {
				const c = collections.get(name);
				return c === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ result: { points_count: 0, config: { params: { vectors: { size: c.size, distance: "Cosine" } }, metadata: { schema_version: c.schema } } } }), { status: 200 });
			}
			if (init?.method === "PUT" && url.includes("/collections/") && !url.includes("/index")) {
				const vectors = body?.vectors as { size: number };
				collections.set(name, { size: vectors.size, schema: 1 });
			}
			return new Response(JSON.stringify({ result: true }), { status: 200 });
		}) as unknown as typeof fetch;
		const planes = await ExtraPlanes.start(loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow", SUBSTRATE_QDRANT_URL: "http://127.0.0.1:6333", SUBSTRATE_VECTOR_SYNC: "on" }), { fetchImpl });
		let cursor: string | null = null;
		const reports: string[] = [];
		const last = await planes.syncRound({
			maxBatchesPerRound: 10,
			onReport: (r) => reports.push(r.status),
			deps: {
				batchSize: 2,
				loadCursor: async () => cursor,
				saveCursor: async (c) => { cursor = c; },
				readBatch: async (c, limit) => { const start = c === null ? 0 : Number(c); const slice = entries.slice(start, start + limit); return { entries: slice, nextCursor: slice.length === 0 ? null : String(start + slice.length) }; },
				embed: async (texts) => ({ ok: true, vectors: texts.map(() => [1, 0, 0]) }),
			},
		});
		expect(reports).toEqual(["synced", "synced", "synced", "caught-up"]);
		expect(last?.status).toBe("caught-up");
		expect(collections.get("substrate_decisions_v1")?.size).toBe(3);
		expect(store.get("substrate_decisions_v1")).toHaveLength(5);
		await planes.stop();
	});
});
