/**
 * `substrate warehouse status|search|coverage|sync` against a fake Databend
 * fetch: the wire contract (path, Basic auth, SQL per subcommand), the JSON
 * shapes, the unconfigured state, usage exits, and the sync passthrough. No
 * network: every request is recorded. The clock advances 7 ms per read, so
 * one round trip measures exactly 7 ms.
 */
import { describe, expect, test } from "bun:test";
import {
	buildWarehouseCoverageSql,
	buildWarehouseDocsStaleSql,
	buildWarehouseSearchSql,
	clampWarehouseLimit,
	runWarehouse,
	warehouseConfigFromEnv,
	warehouseDatabaseFromEnv,
	type WarehouseDeps,
} from "./warehouse.ts";

const CONFIGURED_ENV = {
	DATABEND_URL: "http://databend.test:8000/",
	DATABEND_USER: "root",
	DATABEND_PASSWORD: "s3cret",
	SUBSTRATE_DATABEND_DB: "substrate_warehouse",
	SUBSTRATE_DATABEND_TIMEOUT_MS: "1000",
};

/** A succeeded Databend query answer on the wire shape: schema names plus data cells, error null. */
function queryResponse(names: string[], rows: unknown[][]): Response {
	return Response.json({
		state: "Succeeded",
		schema: names.map((name) => ({ name, type: "String" })),
		data: rows,
		error: null,
	});
}

interface RecordedCall {
	sql: string;
	auth: string | null;
}

/** A recording fake dispatching on the SQL it is handed. */
function fakeFetch(handler: (sql: string) => Response) {
	const calls: RecordedCall[] = [];
	const fetchImpl = Object.assign(
		async (_input: string | URL | Request, init?: RequestInit) => {
		const raw = init?.body;
		const body: unknown = typeof raw === "string" ? JSON.parse(raw) : null;
		const sql: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "sql") : undefined;
		const headers = new Headers(init?.headers);
		calls.push({ sql: typeof sql === "string" ? sql : "", auth: headers.get("authorization") });
		return handler(typeof sql === "string" ? sql : "");
		},
		{ preconnect: () => undefined },
	);
	return { calls, fetchImpl };
}

function capture(overrides: PartialWarehouseDeps = {}) {
	const out: string[] = [];
	const err: string[] = [];
	let clock = 0;
	const deps: WarehouseDeps = {
		env: CONFIGURED_ENV,
		now: () => {
			clock += 7;
			return clock;
		},
		out: (text) => out.push(text),
		err: (text) => err.push(text),
		...overrides,
	};
	return { out, err, deps };
}

type PartialWarehouseDeps = {
	env?: { [key: string]: string | undefined };
	fetch?: typeof fetch;
	now?: () => number;
	spawnSyncRun?: (args: string[]) => number;
	syncScriptPath?: string;
};

function jsonOf(out: string[]): unknown {
	return JSON.parse(out.join(""));
}

function searchHit(sql: string): Response {
	if (sql.includes("version()")) return queryResponse(["version"], [["1.2.881"]]);
	return queryResponse(
		["kind", "id", "title", "snippet", "source", "content_hash", "updated_at"],
		[["memory", "e1", "A title", "snippet text", "global", "hash1", "2026-01-01 00:00:00"]],
	);
}

describe("not configured", () => {
	test("status, search and coverage answer unconfigured JSON, exit 0 and send nothing", async () => {
		const fake = fakeFetch(searchHit);
		const status = capture({ env: {}, fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["status"], status.deps)).toBe(0);
		expect(jsonOf(status.out)).toEqual({ state: "unconfigured", configured: false, database: "substrate_warehouse", version: null, latencyMs: null });

		const search = capture({ env: { SUBSTRATE_DATABEND_DB: "other_db" }, fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["search", "needle"], search.deps)).toBe(0);
		expect(jsonOf(search.out)).toEqual({ state: "unconfigured", query: "needle", hits: [] });

		const coverage = capture({ env: {}, fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["coverage"], coverage.deps)).toBe(0);
		expect(jsonOf(coverage.out)).toEqual({ state: "unconfigured", configured: false, database: "substrate_warehouse", tables: [], views: [], docsStale: 0, totalRows: 0 });
		expect(fake.calls).toHaveLength(0);
	});
});

describe("status", () => {
	test("answers version and latency, authenticates with Basic auth, and never prints the password or URL", async () => {
		const fake = fakeFetch(searchHit);
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["status"], cap.deps)).toBe(0);
		expect(jsonOf(cap.out)).toEqual({ state: "ok", configured: true, database: "substrate_warehouse", version: "1.2.881", latencyMs: 7 });
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls[0]?.sql).toContain("version()");
		expect(fake.calls[0]?.auth).toBe(`Basic ${Buffer.from("root:s3cret").toString("base64")}`);
		expect(cap.out.join("")).not.toContain("s3cret");
		expect(cap.out.join("")).not.toContain("databend.test");
	});

	test("a warehouse that does not answer exits 1 by reason, and 401 is auth", async () => {
		const down = fakeFetch(() => {
			throw new Error("socket hangup");
		});
		const capDown = capture({ fetch: down.fetchImpl as typeof fetch });
		expect(await runWarehouse(["status"], capDown.deps)).toBe(1);
		expect(jsonOf(capDown.out)).toMatchObject({ state: "unavailable", reason: "unavailable", configured: true });

		const denied = fakeFetch(() => new Response("", { status: 401 }));
		const capDenied = capture({ fetch: denied.fetchImpl as typeof fetch });
		expect(await runWarehouse(["status"], capDenied.deps)).toBe(1);
		expect(jsonOf(capDenied.out)).toMatchObject({ state: "unavailable", reason: "auth" });
	});
});

describe("search", () => {
	test("parses hits onto the CLI hit shape", async () => {
		const fake = fakeFetch(searchHit);
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["search", "needle"], cap.deps)).toBe(0);
		expect(jsonOf(cap.out)).toEqual({
			state: "ok",
			query: "needle",
			hits: [{ kind: "memory", id: "e1", title: "A title", snippet: "snippet text", source: "global", contentHash: "hash1", updatedAt: "2026-01-01 00:00:00" }],
		});
	});

	test("--kind and --surface reach the SQL; the glued flag form parses too", async () => {
		const fake = fakeFetch(searchHit);
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["search", "needle", "--kind", "doc", "--surface=omp", "--limit", "5"], cap.deps)).toBe(0);
		expect(fake.calls).toHaveLength(1);
		const sql = fake.calls[0]?.sql ?? "";
		expect(sql).toContain("wh_docs");
		expect(sql).not.toContain("wh_memory");
		expect(sql).toContain("LIMIT 5");
		expect(jsonOf(cap.out)).toMatchObject({ state: "ok", query: "needle" });
	});

	test("multi-word queries join; usage errors exit 2 and send nothing", async () => {
		const fake = fakeFetch(searchHit);
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["search", "two", "words"], cap.deps)).toBe(0);
		expect(jsonOf(cap.out)).toMatchObject({ state: "ok", query: "two words" });
		expect(fake.calls[0]?.sql).toContain("%two words%");

		for (const argv of [["search"], ["search", "x", "--bogus"], ["search", "x", "--kind", "bogus"], ["search", "x", "--limit", "0"], ["status", "extra"], ["coverage", "--json"], ["bogus"], []]) {
			const bad = capture({ fetch: fake.fetchImpl as typeof fetch });
			expect(await runWarehouse(argv, bad.deps)).toBe(2);
			expect(bad.err.join("")).toContain("substrate warehouse");
			expect(bad.out).toHaveLength(0);
		}
	});
});

describe("coverage", () => {
	test("answers tables, views, docsStale and the total, dispatching one count per view", async () => {
		const fake = fakeFetch((sql) => {
			if (sql.includes("INTERVAL 7 DAY")) return queryResponse(["rows"], [["2"]]);
			if (sql.includes(".wh_v_")) return queryResponse(["rows"], [[3]]);
			if (sql.includes("table_name")) {
				return queryResponse(["table_name", "rows", "newest_ingested_at"], [
					["wh_docs", "9", "2026-01-08 00:00:00"],
					["wh_memory", 5, null],
				]);
			}
			return searchHit(sql);
		});
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["coverage"], cap.deps)).toBe(0);
		const reply: unknown = jsonOf(cap.out);
		expect(reply).toMatchObject({
			state: "ok",
			configured: true,
			database: "substrate_warehouse",
			docsStale: 2,
			totalRows: 14,
			tables: [
				{ table: "wh_docs", rows: 9, newestIngestedAt: "2026-01-08 00:00:00" },
				{ table: "wh_memory", rows: 5, newestIngestedAt: null },
			],
		});
		// One tables read, thirty-two view counts (the full D1 coverage contract, with wh_v_memory_clusters and wh_v_memory_health) and the stale count.
		expect(fake.calls).toHaveLength(34);
	});

	test("a failed tables read exits 1 unavailable", async () => {
		const fake = fakeFetch(() => new Response("", { status: 503 }));
		const cap = capture({ fetch: fake.fetchImpl as typeof fetch });
		expect(await runWarehouse(["coverage"], cap.deps)).toBe(1);
		expect(jsonOf(cap.out)).toMatchObject({ state: "unavailable", reason: "unavailable", tables: [] });
	});
});

describe("sync", () => {
	test("passes its arguments through verbatim and propagates the exit code", async () => {
		const seen: string[][] = [];
		const cap = capture({
			spawnSyncRun: (args) => {
				seen.push([...args]);
				return 3;
			},
		});
		expect(await runWarehouse(["sync", "--dry-run", "--source=memory", "--limit=5"], cap.deps)).toBe(3);
		expect(seen).toEqual([["--dry-run", "--source=memory", "--limit=5"]]);
		expect(cap.out).toHaveLength(0);
	});
});

describe("env readers and SQL builders", () => {
	test("warehouseConfigFromEnv mirrors the server defaults and clamps junk", () => {
		expect(warehouseConfigFromEnv({})).toBeNull();
		const config = warehouseConfigFromEnv({ DATABEND_URL: "http://x.test:8000///", SUBSTRATE_DATABEND_DB: "bad-name!", SUBSTRATE_DATABEND_TIMEOUT_MS: "junk" });
		expect(config?.url).toBe("http://x.test:8000");
		expect(config?.user).toBe("root");
		expect(config?.database).toBe("substrate_warehouse");
		expect(config?.timeoutMs).toBe(4000);
		expect(warehouseDatabaseFromEnv({ SUBSTRATE_DATABEND_DB: "other_db" })).toBe("other_db");
	});

	test("builders escape terms and clamp limits", () => {
		const sql = buildWarehouseSearchSql("a'b%c", 999, undefined, {});
		expect(sql).toContain("a\\'b\\%c");
		expect(sql).toContain("LIMIT 50");
		expect(clampWarehouseLimit(undefined)).toBe(10);
		expect(clampWarehouseLimit(0)).toBe(1);
		expect(buildWarehouseSearchSql("x", 5, undefined, { kind: "bogus" })).toContain("wh_memory");
		expect(buildWarehouseCoverageSql()).toContain("wh_memory");
		expect(buildWarehouseDocsStaleSql()).toContain("INTERVAL 7 DAY");
	});
});