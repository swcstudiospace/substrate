/**
 * The warehouse features in the service (F2 brief, F3 memory merge, F14 kind):
 * off calls nothing and changes no served bytes, shadow composes and counts
 * without serving, enforce serves the derived warehouse line and merges
 * deduped warehouse hits. The Databend plane is a recording fake on the
 * injected fetch; the index is a stub. No network.
 */
import { describe, expect, test } from "bun:test";
import { formatWarehouseSnapshot } from "./brief.ts";
import { ReadThroughCache, WAREHOUSE_GEN_KEY } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { Substrate, type SubstrateObserver } from "./service.ts";

function queryResponse(names: string[], rows: unknown[][]): Response {
	return Response.json({
		state: "Succeeded",
		schema: names.map((name) => ({ name, type: "String" })),
		data: rows,
		error: null,
	});
}

const HIT_NAMES = ["kind", "id", "title", "snippet", "source", "content_hash", "updated_at"];

/** A recording fake answering by the SQL it is handed: coverage reads, view counts, the stale count, then search hits. */
function fakeDatabend() {
	const calls: string[] = [];
	const fetchImpl = async (_input: unknown, init?: RequestInit) => {
		const raw = init?.body;
		const body: unknown = typeof raw === "string" ? JSON.parse(raw) : null;
		const sql: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "sql") : undefined;
		const text = typeof sql === "string" ? sql : "";
		calls.push(text);
		if (text.includes("worst_recall_at_k")) return queryResponse(["worst"], [["0.42"]]);
		if (text.includes("INTERVAL 7 DAY")) return queryResponse(["rows"], [["2"]]);
		if (text.includes(".wh_v_")) return queryResponse(["rows"], [[4]]);
		if (text.includes("table_name")) {
			return queryResponse(["table_name", "rows", "newest_ingested_at"], [
				["wh_memory", "5", "2026-01-01 00:00:00"],
				["wh_docs", "9", "2026-01-08 00:00:00"],
			]);
		}
		return queryResponse(HIT_NAMES, [
			["memory", "e1", "T1", "needle governed text", "global", "hash1", "2026-01-02T00:00:00.000Z"],
			["memory", "e2", "T2", "brand new warehouse text", "global", "hash2", null],
		]);
	};
	return { calls, fetchImpl };
}

const ENTRY = {
	id: "e1",
	scope: "global",
	kind: "fact",
	text: "needle governed text",
	subject: "needle",
	writer: "omp",
	actor: "agent",
	trust: "high",
	ttl: "none",
	created: "2026-01-01T00:00:00.000Z",
	version: 1,
	entry_hash: "hash1",
	needs_reverification: false,
};

function world(env: { [key: string]: string }, cacheOverride?: ReadThroughCache) {
	const fake = fakeDatabend();
	const briefSamples: string[] = [];
	const mergeSamples: { result: string; count: number }[] = [];
	const observer: SubstrateObserver = {
		warehouseBrief: (sample) => briefSamples.push(sample.result),
		warehouseMemoryMerge: (sample) => mergeSamples.push(sample),
	};
	const index = {
		getGraph: async () => null,
		openGraphs: async () => [],
		memoryForBrief: async () => [],
		searchMemory: async () => [ENTRY],
	};
	const cache = cacheOverride ?? new ReadThroughCache({ redis: null, enabled: false, log: () => {} });
	const substrate = new Substrate(
		loadConfig({ DATABEND_URL: "http://databend.test:8000", ...env }),
		{
			index: index as never,
			greptime: null,
			cache,
			databendFetch: fake.fetchImpl,
			steering: { history: null, liveSessions: null },
		},
		observer,
	);
	return { substrate, fake, briefSamples, mergeSamples };
}

const REQUEST = { repo: "acme/app", surface: "grok-bot" } as const;

describe("warehouse brief (F2)", () => {
	test("off (the default) makes no warehouse call and serves no warehouse line", async () => {
		const w = world({});
		const text = await w.substrate.brief(REQUEST);
		expect(text).not.toContain("Warehouse (derived)");
		expect(w.fake.calls).toHaveLength(0);
		expect(w.briefSamples).toEqual([]);
	});

	test("shadow composes and counts but does not serve the line", async () => {
		const w = world({ SUBSTRATE_WAREHOUSE_BRIEF: "shadow" });
		const text = await w.substrate.brief(REQUEST);
		expect(text).not.toContain("Warehouse (derived)");
		expect(w.fake.calls.length).toBeGreaterThan(0);
		expect(w.briefSamples).toEqual(["shadow"]);
	});

	test("enforce serves the derived line with counts, newest ingest and stale docs", async () => {
		const w = world({ SUBSTRATE_WAREHOUSE_BRIEF: "enforce" });
		const text = await w.substrate.brief(REQUEST);
		expect(text).toContain("Warehouse (derived): substrate_warehouse — 2 tables, 14 rows, newest ingested 2026-01-08 00:00:00");
		expect(text).toContain("2 docs stale (over 7d)");
		expect(w.briefSamples).toEqual(["included"]);
	});
});

describe("warehouse memory merge (F3)", () => {
	test("off (the default) never calls the warehouse and the reply is unchanged", async () => {
		const w = world({});
		const reply = await w.substrate.searchMemory("needle");
		expect(reply.entries.map((entry) => entry.id)).toEqual(["e1"]);
		expect(reply.derived).toEqual([]);
		expect(w.fake.calls.filter((sql) => sql.includes("LIKE"))).toHaveLength(0);
		expect(w.mergeSamples).toEqual([]);
	});

	test("shadow runs the kind-filtered search, counts would-add hits and discards them", async () => {
		const w = world({ SUBSTRATE_WAREHOUSE_MEMORY_MERGE: "shadow" });
		const reply = await w.substrate.searchMemory("needle");
		expect(reply.derived).toEqual([]);
		expect(w.mergeSamples).toEqual([{ result: "shadow", count: 1 }]);
		const searchSql = w.fake.calls.filter((sql) => sql.includes("LIKE"));
		expect(searchSql).toHaveLength(1);
		expect(searchSql[0]).toContain("wh_memory");
		expect(searchSql[0]).not.toContain("wh_docs");
	});

	test("enforce merges the deduped warehouse hit with its provenance tags", async () => {
		const w = world({ SUBSTRATE_WAREHOUSE_MEMORY_MERGE: "enforce" });
		const reply = await w.substrate.searchMemory("needle");
		expect(w.mergeSamples).toEqual([{ result: "merged", count: 1 }]);
		expect(reply.derived).toHaveLength(1);
		const hit = reply.derived[0];
		expect(hit?.bank).toBe("warehouse");
		expect(hit?.id).toBe("e2");
		expect(hit?.text).toBe("brand new warehouse text");
		expect(hit?.tags).toEqual(["warehouse:wh_memory", "contentHash:hash2"]);
	});
});

describe("warehouse search kind (F14)", () => {
	test("kind restricts the search to one branch; an unknown kind searches every branch", async () => {
		const w = world({});
		const docOnly = await w.substrate.warehouseSearch({ query: "needle", kind: "doc" });
		expect(docOnly.state).toBe("ok");
		const docSql = w.fake.calls[w.fake.calls.length - 1] ?? "";
		expect(docSql).toContain("wh_docs");
		expect(docSql).not.toContain("wh_memory");

		const junk = await w.substrate.warehouseSearch({ query: "needle", kind: "bogus" });
		expect(junk.state).toBe("ok");
		const junkSql = w.fake.calls[w.fake.calls.length - 1] ?? "";
		expect(junkSql).toContain("wh_memory");
		expect(junkSql).toContain("wh_docs");
	});
});

describe("warehouse coverage andaRecallWorst", () => {
	test("the ok reply and the fabric source carry the newest scored run's worst recall@K", async () => {
		const w = world({});
		const coverage = await w.substrate.warehouseCoverage();
		expect(coverage.state).toBe("ok");
		expect(coverage.andaRecallWorst).toBe(0.42);
		const fabric = await w.substrate.fabricSources().warehouseCoverage?.();
		expect(fabric?.andaRecallWorst).toBe(0.42);
		expect(fabric?.totalRows).toBe(14);
	});
});

describe("fabric snapshot anda detail", () => {
	test("snapshot().anda carries operations, not just version/latency/lifecycle", () => {
		const w = world({});
		const snapshot = w.substrate.fabricSources().snapshot();
		expect(snapshot.anda.operations).toEqual({ success: 0, empty: 0, error: 0, degraded: 0, cancelled: 0 });
	});
});

function fakeRedis() {
	const store = new Map();
	let failing = false;
	return {
		store,
		setFailing(value: boolean) {
			failing = value;
		},
		get: async (key: string) => {
			if (failing) throw new Error("redis down");
			return store.get(key) ?? null;
		},
		set: async (key: string, value: string) => {
			if (failing) throw new Error("redis down");
			store.set(key, value);
		},
		incr: async () => 1,
	};
}

describe("warehouse read cache (WH-2)", () => {
	test("a second identical search hits the cache; a generation bump misses again", async () => {
		const redis = fakeRedis();
		const w = world({}, new ReadThroughCache({ redis, enabled: true, log: () => {} }));
		const searches = () => w.fake.calls.filter((sql) => sql.includes("LIKE")).length;
		const first = await w.substrate.warehouseSearch({ query: "needle" });
		expect(first.state).toBe("ok");
		expect(searches()).toBe(1);
		const second = await w.substrate.warehouseSearch({ query: "needle" });
		expect(second).toEqual(first);
		expect(searches()).toBe(1);
		redis.store.set(WAREHOUSE_GEN_KEY, "1");
		await w.substrate.warehouseSearch({ query: "needle" });
		expect(searches()).toBe(2);
	});

	test("a failing cache never throws and never changes the reply; every search reaches the plane", async () => {
		const redis = fakeRedis();
		redis.setFailing(true);
		const w = world({}, new ReadThroughCache({ redis, enabled: true, log: () => {} }));
		const searches = () => w.fake.calls.filter((sql) => sql.includes("LIKE")).length;
		const first = await w.substrate.warehouseSearch({ query: "needle" });
		const second = await w.substrate.warehouseSearch({ query: "needle" });
		expect(first.state).toBe("ok");
		expect(second).toEqual(first);
		expect(searches()).toBe(2);
	});

	test("the brief warehouse line names missing docs provenance only when the count is positive (WH-10)", () => {
		const base = { database: "substrate_warehouse", tables: 2, totalRows: 14, newestIngestedAt: "2026-01-08T00:00:00.000Z", docsStale: 2 };
		const at = Date.parse("2026-01-09T00:00:00.000Z");
		expect(formatWarehouseSnapshot({ ...base, docsProvenanceMissing: 7 }, at)).toContain("Warehouse docs provenance missing: 7");
		expect(formatWarehouseSnapshot({ ...base, docsProvenanceMissing: 0 }, at).join("\n")).not.toContain("Warehouse docs provenance missing");
	});

	test("a shadow brief counts into the fabric snapshot warehouseShadow counters", async () => {
		const w = world({ SUBSTRATE_WAREHOUSE_BRIEF: "shadow" });
		await w.substrate.brief(REQUEST);
		const snapshot = w.substrate.fabricSources().snapshot();
		expect(snapshot.warehouseShadow?.briefShadow).toBe(1);
	});
});
