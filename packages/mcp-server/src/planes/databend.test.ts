/**
 * The Databend warehouse client against a fake server built on an injected fetch. No network: every request
 * is recorded, so the wire contract (method, path, Basic auth header, body, abort signal) is checked, not
 * only the outcome. The clock is injected and advances by a fixed step per read, so latency is exact.
 */
import { describe, expect, test } from "bun:test";
import { BreakerOpenError, type PlaneFetch } from "@substrate/observability";
import type { DatabendConfig } from "../config.ts";
import {
	SEARCH_KIND_ORDER,
	WAREHOUSE_HIT_KINDS,
	WH_TABLES,
	buildAndaRecallWorstSql,
	WH_VIEWS,
	buildCoverageSql,
	buildDocsStaleSql,
	buildDocsProvenanceGapSql,
	buildSearchSql,
	buildViewCountSql,
	clampSearchLimit,
	clampWarehouseHitKind,
	createDatabendClient,
	databendOp,
	escapeDatabendString,
} from "./databend.ts";

const CONFIG: DatabendConfig = { url: "http://databend.test:8000", user: "root", password: "", database: "substrate_warehouse", timeoutMs: 1000 };

interface Call {
	method: string;
	path: string;
	headers: Headers;
	body: unknown;
	signal: AbortSignal | null;
}

type Reply = Response | Error;

/** A succeeded Databend query answer on the wire shape: schema names plus data cells, error null. */
function queryResponse(names: string[], rows: unknown[][]): Response {
	return Response.json({
		state: "Succeeded",
		schema: names.map((name) => ({ name, type: "String" })),
		data: rows,
		error: null,
	});
}

/** A recording fake: scripted replies are used first, then the healthy version answer. */
function fakeDatabend(scripted: Reply[]) {
	const queue: Reply[] = [...scripted];
	const calls: Call[] = [];
	const fetchImpl: PlaneFetch = async (input, init) => {
		const url = new URL(String(input));
		const raw = init?.body;
		const body: unknown = typeof raw === "string" ? JSON.parse(raw) : undefined;
		calls.push({ method: init?.method ?? "GET", path: url.pathname, headers: new Headers(init?.headers), body, signal: init?.signal ?? null });
		const next = queue.shift();
		if (next === undefined) return queryResponse(["version"], [["1.2.881"]]);
		if (next instanceof Error) throw next;
		return next;
	};
	return { calls, fetch: fetchImpl };
}

/** A client whose clock advances 7 ms per read, so one round trip measures exactly 7 ms. */
function clientFor(config: DatabendConfig | null, fetchImpl: PlaneFetch) {
	let clock = 0;
	const client = createDatabendClient(config, {
		fetch: fetchImpl,
		now: () => {
			clock += 7;
			return clock;
		},
	});
	return { client };
}

function sqlOf(call: Call): string {
	if (call.body === null) return "";
	if (typeof call.body !== "object") return "";
	const sql: unknown = Reflect.get(call.body, "sql");
	return typeof sql === "string" ? sql : "";
}

describe("probe", () => {
	test("a real redirect refused by the runtime's own fetch is bad-response, and the target is never asked", async () => {
		let followed = 0;
		const server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: (request) => {
				if (new URL(request.url).pathname === "/elsewhere") followed += 1;
				return new Response("", { status: 307, headers: { location: "/elsewhere" } });
			},
		});
		try {
			const client = createDatabendClient({ ...CONFIG, url: `http://127.0.0.1:${server.port}` }, {});
			expect(await client.probe()).toEqual({ ok: false, reason: "bad-response" });
			expect(followed).toBe(0);
		} finally {
			server.stop(true);
		}
	});

	test("a signal behind many sibling errors is still found inside the node cap", async () => {
		const siblings = Array.from({ length: 700 }, () => new Error("connect failed"));
		const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
		const fake = fakeDatabend([new AggregateError([...siblings, timeout], "fetch failed")]);
		expect(await clientFor(CONFIG, fake.fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });
	});

	test("ok: version and latency are answered, cached for the snapshot, and sent with Basic auth", async () => {
		const fake = fakeDatabend([queryResponse(["version"], [["1.2.881"]])]);
		const { client } = clientFor(CONFIG, fake.fetch);
		const answer = await client.probe();
		expect(answer).toEqual({ ok: true, version: "1.2.881", latencyMs: 7 });
		expect(client.snapshot()).toEqual({ version: "1.2.881", database: "substrate_warehouse", latencyMs: 7 });
		expect(fake.calls).toHaveLength(1);
		const call = fake.calls[0] as Call;
		expect(call.method).toBe("POST");
		expect(call.path).toBe("/v1/query/");
		expect(call.headers.get("content-type")).toBe("application/json");
		expect(call.headers.get("authorization")).toBe(`Basic ${Buffer.from("root:").toString("base64")}`);
		expect(call.signal).not.toBeNull();
		expect(sqlOf(call)).toContain("version()");
	});

	test("failures classify by status and by thrown cause, and never cache a version", async () => {
		const server = fakeDatabend([new Response("", { status: 500 })]);
		const serverClient = clientFor(CONFIG, server.fetch).client;
		expect(await serverClient.probe()).toEqual({ ok: false, reason: "unavailable" });
		expect(serverClient.snapshot().version).toBeNull();

		const auth = fakeDatabend([new Response("", { status: 401 })]);
		expect(await clientFor(CONFIG, auth.fetch).client.probe()).toEqual({ ok: false, reason: "auth" });

		const forbidden = fakeDatabend([new Response("", { status: 403 })]);
		expect(await clientFor(CONFIG, forbidden.fetch).client.probe()).toEqual({ ok: false, reason: "auth" });

		const redirected = fakeDatabend([new Response("", { status: 302 })]);
		expect(await clientFor(CONFIG, redirected.fetch).client.probe()).toEqual({ ok: false, reason: "bad-response" });

		const redirectThrow = fakeDatabend([new TypeError("fetch redirect mode is set to error")]);
		expect(await clientFor(CONFIG, redirectThrow.fetch).client.probe()).toEqual({ ok: false, reason: "bad-response" });

		// Deep nesting (Bun/undici `fetch failed` -> cause chains / AggregateError + code) still classifies.
		const deepRedirect = Object.assign(new Error("redirect mode is error"), { code: "ERR_FETCH_REDIRECT" });
		const nestedRedirect = new TypeError("fetch failed", { cause: new Error("wrapper", { cause: deepRedirect }) });
		expect(await clientFor(CONFIG, fakeDatabend([nestedRedirect]).fetch).client.probe()).toEqual({ ok: false, reason: "bad-response" });
		const aggRedirect = new AggregateError([new Error("connect failed"), deepRedirect], "fetch failed");
		expect(await clientFor(CONFIG, fakeDatabend([aggRedirect]).fetch).client.probe()).toEqual({ ok: false, reason: "bad-response" });
		// Outermost specific signal wins: a `databend:` wrapper must not mask a wrapped timeout,
		// and a top-level timeout must not lose to a deep `circuit open`.
		const wrappedTimeout = new Error("databend: paged result incomplete", { cause: Object.assign(new Error("timed out"), { name: "TimeoutError" }) });
		expect(await clientFor(CONFIG, fakeDatabend([wrappedTimeout]).fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });
		const topTimeout = Object.assign(new Error("timed out", { cause: new Error("databend circuit open") }), { name: "TimeoutError" });
		expect(await clientFor(CONFIG, fakeDatabend([topTimeout]).fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });
		const deepBreaker = new Error("fetch failed", { cause: new Error("inner", { cause: new Error("databend circuit open") }) });
		expect(await clientFor(CONFIG, fakeDatabend([deepBreaker]).fetch).client.probe()).toEqual({ ok: false, reason: "breaker-open" });
		const deepTimeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
		const nestedTimeout = new TypeError("fetch failed", { cause: new Error("wrapper", { cause: deepTimeout }) });
		expect(await clientFor(CONFIG, fakeDatabend([nestedTimeout]).fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });
		// F-3: an unrelated message merely containing "redirect" is unavailable, not bad-response.
		expect(await clientFor(CONFIG, fakeDatabend([new Error("proxy redirect lookup failed")]).fetch).client.probe()).toEqual({ ok: false, reason: "unavailable" });
		// F-4: BFS outermost-first — a shallow cause timeout outranks a deep breaker inside AggregateError.errors.
		const deepBreakerInErrors = new Error("connect failed", { cause: new Error("inner", { cause: new Error("databend circuit open") }) });
		const aggWithCauseTimeout = new AggregateError([deepBreakerInErrors], "fetch failed", { cause: Object.assign(new Error("timed out"), { name: "TimeoutError" }) });
		expect(await clientFor(CONFIG, fakeDatabend([aggWithCauseTimeout]).fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });
		// F-5: a very deep crafted cause chain is capped, not a stack overflow.
		let deepChain: Error = Object.assign(new Error("timed out"), { name: "TimeoutError" });
		for (let i = 0; i < 5000; i += 1) deepChain = new Error("wrapper", { cause: deepChain });
		expect(await clientFor(CONFIG, fakeDatabend([deepChain]).fetch).client.probe()).toEqual({ ok: false, reason: "unavailable" });

		const breaker = fakeDatabend([new BreakerOpenError("databend", 3000)]);
		expect(await clientFor(CONFIG, breaker.fetch).client.probe()).toEqual({ ok: false, reason: "breaker-open" });

		const breakerText = fakeDatabend([new Error("databend circuit open; retry in 3 s")]);
		expect(await clientFor(CONFIG, breakerText.fetch).client.probe()).toEqual({ ok: false, reason: "breaker-open" });

		const aborted = new Error("timed out");
		aborted.name = "AbortError";
		const timeout = fakeDatabend([aborted]);
		expect(await clientFor(CONFIG, timeout.fetch).client.probe()).toEqual({ ok: false, reason: "timeout" });

		const refused = fakeDatabend([new Error("socket hangup")]);
		expect(await clientFor(CONFIG, refused.fetch).client.probe()).toEqual({ ok: false, reason: "unavailable" });
	});
});

describe("query parse", () => {
	test("schema names zip over data cells, and a short row fills null", async () => {
		const fake = fakeDatabend([queryResponse(["id", "n", "missing"], [["a", 2]])]);
		const { client } = clientFor(CONFIG, fake.fetch);
		expect(await client.query("SELECT 1")).toEqual({ ok: true, rows: [{ id: "a", n: 2, missing: null }] });
	});

	test("a non-Succeeded state, a malformed body and a 400 are all bad-response", async () => {
		const failed = fakeDatabend([Response.json({ state: "Failed", schema: [], data: [], error: { message: "boom" } })]);
		expect(await clientFor(CONFIG, failed.fetch).client.query("SELECT 1")).toEqual({ ok: false, reason: "bad-response" });

		const malformed = fakeDatabend([Response.json({})]);
		expect(await clientFor(CONFIG, malformed.fetch).client.query("SELECT 1")).toEqual({ ok: false, reason: "bad-response" });

		const badRequest = fakeDatabend([new Response("", { status: 400 })]);
		expect(await clientFor(CONFIG, badRequest.fetch).client.query("SELECT 1")).toEqual({ ok: false, reason: "bad-response" });

		const notJson = fakeDatabend([new Response("not json", { status: 200 })]);
		expect(await clientFor(CONFIG, notJson.fetch).client.query("SELECT 1")).toEqual({ ok: false, reason: "bad-response" });
	});
});

describe("not configured", () => {
	test("every call answers not-configured, sends nothing, and the snapshot is the contract default", async () => {
		const fake = fakeDatabend([]);
		const { client } = clientFor(null, fake.fetch);
		expect(client.configured).toBe(false);
		expect(await client.query("SELECT 1")).toEqual({ ok: false, reason: "not-configured" });
		expect(await client.probe()).toEqual({ ok: false, reason: "not-configured" });
		expect(await client.search("anything")).toEqual({ ok: false, reason: "not-configured" });
		expect(await client.coverage()).toEqual({ ok: false, reason: "not-configured" });
		expect(fake.calls).toHaveLength(0);
		expect(client.snapshot()).toEqual({ version: null, database: "substrate_warehouse", latencyMs: null });
	});
});

describe("search escaping and bounds", () => {
	test("escapeDatabendString escapes backslash first, then the quote", () => {
		expect(escapeDatabendString("a'b\\c")).toBe("a\\'b\\\\c");
	});

	test("buildSearchSql escapes quote, backslash and the LIKE wildcards, and clamps the limit to 1..50", () => {
		const sql = buildSearchSql("a'b\\c%d_e", 999);
		expect(sql).toContain("a\\'b\\\\c\\%d\\_e");
		expect(sql).toContain("LIMIT 50");
		expect(buildSearchSql("x", 0)).toContain("LIMIT 1");
		expect(buildSearchSql("x")).toContain("LIMIT 10");
		expect(clampSearchLimit(undefined)).toBe(10);
		expect(clampSearchLimit(0)).toBe(1);
		expect(clampSearchLimit(999)).toBe(50);
		expect(clampSearchLimit(3.9)).toBe(3);
	});

	test("buildSearchSql unions the four text tables with 240-char snippets", () => {
		const sql = buildSearchSql("needle", 5);
		expect(sql).toContain("wh_memory");
		expect(sql).toContain("wh_resources");
		expect(sql).toContain("wh_docs");
		expect(sql).toContain("wh_events");
		expect(sql).toContain("substr(body, 1, 240)");
		expect(sql).toContain("LIMIT 5");
	});

	test("buildSearchSql ranks title matches first, then kind priority, then recency", () => {
		const sql = buildSearchSql("needle", 5);
		expect(SEARCH_KIND_ORDER).toEqual(["memory", "resource", "doc", "event"]);
		const orderBy = sql.slice(sql.indexOf("ORDER BY"));
		expect(orderBy).toContain("CASE WHEN title LIKE '%needle%' THEN 0 ELSE 1 END");
		expect(orderBy).toContain("CASE kind WHEN 'memory' THEN 0 WHEN 'resource' THEN 1 WHEN 'doc' THEN 2 WHEN 'event' THEN 3 ELSE 4 END");
		expect(orderBy).toContain("updated_at DESC");
		expect(orderBy.indexOf("title LIKE")).toBeLessThan(orderBy.indexOf("CASE kind"));
		expect(orderBy.indexOf("CASE kind")).toBeLessThan(orderBy.indexOf("updated_at DESC"));
	});

	test("buildSearchSql surface filter touches only the surface-carrying branches", () => {
		const sql = buildSearchSql("needle", 5, undefined, { surface: "claude-code" });
		expect(sql.split("surface = 'claude-code'").length - 1).toBe(2);
		expect(buildSearchSql("needle", 5)).not.toContain("surface =");
		const escaped = buildSearchSql("needle", 5, undefined, { surface: "a'b" });
		expect(escaped).toContain("surface = 'a\\'b'");
	});

	test("buildSearchSql kind filter keeps only that branch, and an unknown kind is ignored", () => {
		expect(WAREHOUSE_HIT_KINDS).toEqual(["memory", "event", "resource", "doc"]);
		const doc = buildSearchSql("needle", 5, undefined, { kind: "doc" });
		expect(doc).toContain("wh_docs");
		expect(doc).not.toContain("wh_memory");
		expect(doc).not.toContain("wh_resources");
		expect(doc).not.toContain("wh_events");
		expect(doc).not.toContain("UNION ALL");
		const memory = buildSearchSql("needle", 5, undefined, { kind: "memory", surface: "omp" });
		expect(memory).toContain("wh_memory");
		expect(memory).toContain("surface = 'omp'");
		expect(memory).not.toContain("wh_docs");
		const junk = buildSearchSql("needle", 5, undefined, { kind: "bogus" as never });
		expect(junk).toContain("wh_memory");
		expect(junk).toContain("wh_docs");
		expect(clampWarehouseHitKind("event")).toBe("event");
		expect(clampWarehouseHitKind("bogus")).toBeUndefined();
		expect(clampWarehouseHitKind(undefined)).toBeUndefined();
	});

	test("search with a kind sends only that branch", async () => {
		const fake = fakeDatabend([queryResponse(["kind", "id", "title", "snippet", "source", "content_hash", "updated_at"], [["doc", "d1", "T", "S", "p", "h", null]])]);
		const { client } = clientFor(CONFIG, fake.fetch);
		const answer = await client.search("needle", 5, { kind: "doc" });
		expect(answer.ok).toBe(true);
		const sql = sqlOf(fake.calls[0] as Call);
		expect(sql).toContain("wh_docs");
		expect(sql).not.toContain("wh_memory");
	});

	test("search parses hits onto the WarehouseHit shape, and an empty term sends nothing", async () => {
		const hit = queryResponse(
			["kind", "id", "title", "snippet", "source", "content_hash", "updated_at"],
			[["memory", "e1", "A title", "snippet text", "scope1", "hash1", "2026-01-01 00:00:00"]],
		);
		const fake = fakeDatabend([hit]);
		const { client } = clientFor(CONFIG, fake.fetch);
		expect(await client.search("needle")).toEqual({
			ok: true,
			hits: [{ kind: "memory", id: "e1", title: "A title", snippet: "snippet text", source: "scope1", contentHash: "hash1", updatedAt: "2026-01-01 00:00:00" }],
		});
		expect(await client.search("   ")).toEqual({ ok: true, hits: [] });
		expect(fake.calls).toHaveLength(1);
	});
});

describe("coverage", () => {
	test("buildCoverageSql counts and stamps every warehouse table", () => {
		const sql = buildCoverageSql();
		for (const table of WH_TABLES) {
			expect(sql).toContain(table);
		}
		expect(sql).toContain("count(*)");
		expect(sql).toContain("max(ingested_at)");
	});

	test("buildViewCountSql counts one view by name", () => {
		expect(WH_VIEWS).toHaveLength(32);
		expect(buildViewCountSql("wh_v_steering")).toBe("SELECT count(*) AS rows FROM substrate_warehouse.wh_v_steering");
		expect(buildViewCountSql("wh_v_loop_coverage", "other_db")).toContain("other_db.wh_v_loop_coverage");
	});

	test("coverage parses string counts to numbers, stringifies timestamps, and totals the rows", async () => {
		const fake = fakeDatabend([
			queryResponse(["table_name", "rows", "newest_ingested_at"], [
				["wh_events", "12", "2026-01-01 00:00:00"],
				["wh_docs", 3, null],
			]),
		]);
		const { client } = clientFor(CONFIG, fake.fetch);
		expect(await client.coverage()).toEqual({
			ok: true,
			coverage: {
				database: "substrate_warehouse",
				tables: [
					{ table: "wh_events", rows: 12, newestIngestedAt: "2026-01-01 00:00:00" },
					{ table: "wh_docs", rows: 3, newestIngestedAt: null },
				],
				views: [
					{ table: "wh_v_memory_recent", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_graph_open_leases", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_steering", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_loop_coverage", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_formation_health", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anchor_coverage", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_resource_usage", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_graph_blocked", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_error_burn", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_recall_trend", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_ledger_chain", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_sync_lag", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_lease_turnover", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_docs_provenance_gap", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anchor_event_gap", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_hindsight_bank_trend", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_recall_sources", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_sessions", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_decisions_daily", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_swarm_handoffs", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_sync_dlq_trend", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_graph_progress", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_resource_stale", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_corpus_lag", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anchor_trend", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_handoff_formation", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_settlement_lag", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_nexus_trend", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_anda_recall_perf", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_contradictions", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_memory_clusters", rows: 0, newestIngestedAt: null },
					{ table: "wh_v_memory_health", rows: 0, newestIngestedAt: null },
				],
				docsStale: 0,
				docsProvenanceMissing: 0,
				totalRows: 15,
			},
		});
	});

	test("buildDocsStaleSql counts docs older than the newest doc stamp minus 7 days", () => {
		const sql = buildDocsStaleSql();
		expect(sql).toContain("substrate_warehouse.wh_docs");
		expect(sql).toContain("coalesce(updated_at, ingested_at)");
		expect(sql).toContain("INTERVAL 7 DAY");
		expect(buildDocsStaleSql("other_db")).toContain("other_db.wh_docs");
	});

	test("buildDocsProvenanceGapSql counts docs missing commit or source path", () => {
		const sql = buildDocsProvenanceGapSql();
		expect(sql).toBe("SELECT count(*) AS rows FROM substrate_warehouse.wh_docs WHERE commit = '' OR source_path = ''");
		expect(buildDocsProvenanceGapSql("other_db")).toContain("other_db.wh_docs");
	});

	test("buildAndaRecallWorstSql reads the newest scored run's worst column", () => {
		const sql = buildAndaRecallWorstSql();
		expect(sql).toContain("substrate_warehouse.wh_anda_recall_runs");
		expect(sql).toContain("CAST(worst_recall_at_k AS DOUBLE) AS worst");
		expect(sql).toContain("scored = 'true'");
		expect(sql).toContain("ORDER BY ran_at DESC");
		expect(sql).toContain("LIMIT 1");
		expect(buildAndaRecallWorstSql("other_db")).toContain("other_db.wh_anda_recall_runs");
	});

	test("coverage folds the stale-docs and provenance-gap counts in, and failed counts read 0", async () => {
		const mkTables = (): Response => queryResponse(["table_name", "rows", "newest_ingested_at"], [["wh_docs", "9", "2026-01-08 00:00:00"]]);
		const mkView = (): Response => queryResponse(["rows"], [[0]]);
		const viewReplies = Array.from({ length: WH_VIEWS.length }, () => mkView());
		const folded = fakeDatabend([mkTables(), ...viewReplies, queryResponse(["rows"], [["4"]]), queryResponse(["rows"], [["7"]])]);
		const ok = await clientFor(CONFIG, folded.fetch).client.coverage();
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.coverage.docsStale).toBe(4);
			expect(ok.coverage.docsProvenanceMissing).toBe(7);
		}
		const broken = fakeDatabend([mkTables(), ...Array.from({ length: WH_VIEWS.length + 2 }, () => new Error("down"))]);
		const soft = await clientFor(CONFIG, broken.fetch).client.coverage();
		expect(soft.ok).toBe(true);
		if (soft.ok) {
			expect(soft.coverage.docsStale).toBe(0);
			expect(soft.coverage.docsProvenanceMissing).toBe(0);
		}
	});
});

describe("databendOp", () => {
	test("names the query endpoint and nothing else", () => {
		expect(databendOp("POST", "http://databend.test:8000/v1/query/")).toBe("query");
		expect(databendOp("GET", "http://databend.test:8000/v1/query/q1/page/1")).toBe("query");
		expect(databendOp("GET", "http://databend.test:8000/health")).toBe("other");
		expect(databendOp("GET", "http://databend.test:8000/databend/v1/query/")).toBe("query");
		expect(databendOp("GET", "//databend.test:8000/databend/v1/query/q1")).toBe("query");
	});
});

describe("paged results", () => {
	const config = { url: "http://databend.test:8000", user: "u", password: "p", database: "d", timeoutMs: 1_000 };
	const page = (state: string, values: number[], next: string | null, error: unknown = null, id: string = "q1") => Response.json({ id, state, schema: [{ name: "n", type: "Int32" }], data: values.map((n) => [String(n)]), next_uri: next, error });
	const client = (answer: (path: string) => Response, seen: string[] = []) =>
		createDatabendClient(config, {
			fetch: async (input, init) => {
				const path = String(input).replace(config.url, "");
				seen.push(`${init?.method} ${path} ${new Headers(init?.headers).has("authorization") ? "auth" : "anonymous"}`);
				return answer(path);
			},
		});

	test("every page's rows arrive, with the query's own credentials, and the final page is not fetched", async () => {
		const seen: string[] = [];
		const answer = await client((path) => {
			if (path === "/v1/query/") return page("Running", [1, 2], "/v1/query/q1/page/1");
			if (path.endsWith("/page/1")) return page("Succeeded", [3], "/v1/query/q1/page/2");
			return page("Succeeded", [4], "/v1/query/q1/final");
		}, seen).query("SELECT n");
		expect(answer).toMatchObject({ ok: true, rows: [{ n: "1" }, { n: "2" }, { n: "3" }, { n: "4" }] });
		expect(seen).toEqual(["POST /v1/query/ auth", "GET /v1/query/q1/page/1 auth", "GET /v1/query/q1/page/2 auth"]);
	});

	test("a failed page fails the query instead of answering the rows so far", async () => {
		const answer = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : page("Failed", [], null, { code: 1, message: "boom" }))).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
	});

	test("a next page outside the query API is never fetched", async () => {
		const seen: string[] = [];
		const answer = await client(() => page("Running", [1], "http://elsewhere.test/v1/query/q1/page/1"), seen).query("SELECT n");
		expect(answer.ok).toBe(false);
		expect(seen).toEqual(["POST /v1/query/ auth"]);
	});

	test("a dot-segment next_uri escaping the query API is never fetched, and databendOp names prefixed query paths", async () => {
		const seen: string[] = [];
		const answer = await client(() => page("Running", [1], "/v1/query/../../other-endpoint"), seen).query("SELECT n");
		expect(answer.ok).toBe(false);
		expect(seen).toEqual(["POST /v1/query/ auth"]);
		expect(databendOp("GET", "http://databend.test:8000/foo/v1/query/bar")).toBe("query");
		expect(databendOp("GET", "http://databend.test:8000/health/v1/query/")).toBe("query");
	});

	test("a percent-encoded traversal next_uri is never fetched", async () => {
		for (const uri of ["/v1/query/%2e%2e%2fother-endpoint", "/v1/query/q1%5c..%5cother"]) {
			const seen: string[] = [];
			const answer = await client(() => page("Running", [1], uri), seen).query("SELECT n");
			expect(answer.ok).toBe(false);
			expect(seen).toEqual(["POST /v1/query/ auth"]);
		}
	});

	test("a Running page with no next_uri, or pointing at /final, is bad-response not partial rows", async () => {
		expect(await client(() => page("Running", [1], null)).query("SELECT n")).toEqual({ ok: false, reason: "bad-response" });
		const answer = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : page("Running", [2], "/v1/query/q1/final"))).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
	});

	test("an endless or cyclic page chain fails fast instead of growing without bound", async () => {
		let n = 0;
		const seen: string[] = [];
		const endless = await client((path) => {
			if (path === "/v1/query/") return page("Running", [1], "/v1/query/q1/page/0");
			n += 1;
			return page("Running", [1], `/v1/query/q1/page/${n}`);
		}, seen).query("SELECT n");
		expect(endless.ok).toBe(false);
		expect(seen.length).toBeLessThanOrEqual(1002);
		const cyclicSeen: string[] = [];
		const cyclic = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : page("Running", [2], "/v1/query/q1/page/1")), cyclicSeen).query("SELECT n");
		expect(cyclic.ok).toBe(false);
		expect(cyclicSeen).toEqual(["POST /v1/query/ auth", "GET /v1/query/q1/page/1 auth"]);
	});

	test("a later page 3xx classifies as bad-response, returned or thrown as a redirect refusal", async () => {
		for (const status of [301, 302, 307]) {
			const returned = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : new Response("", { status }))).query("SELECT n");
			expect(returned).toEqual({ ok: false, reason: "bad-response" });
		}
		const redirectClient = createDatabendClient(config, {
			fetch: async (input) => {
				if (String(input).endsWith("/v1/query/")) return page("Running", [1], "/v1/query/q1/page/1");
				throw new TypeError("fetch failed", { cause: Object.assign(new Error("redirect mode is error"), { code: "ERR_FETCH_REDIRECT" }) });
			},
		});
		expect(await redirectClient.query("SELECT n")).toEqual({ ok: false, reason: "bad-response" });
	});

	test("a later page 401/403 classifies as auth, not timeout/unavailable", async () => {
		for (const status of [401, 403]) {
			const answer = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : new Response("", { status }))).query("SELECT n");
			expect(answer).toEqual({ ok: false, reason: "auth" });
		}
	});

	test("a stateless or non-record later page fails instead of returning partial rows", async () => {
		const stateless = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : Response.json({ schema: [{ name: "n" }], data: [["2"]], next_uri: null, error: null }))).query("SELECT n");
		expect(stateless).toEqual({ ok: false, reason: "bad-response" });
		const nonRecord = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : Response.json(null))).query("SELECT n");
		expect(nonRecord).toEqual({ ok: false, reason: "bad-response" });
		const firstStateless = await client(() => Response.json({ schema: [{ name: "n" }], data: [["1"]], next_uri: "/v1/query/q1/page/1", error: null })).query("SELECT n");
		expect(firstStateless).toEqual({ ok: false, reason: "bad-response" });
	});

	test("only this query's exact /final terminates; a page named final is fetched and a mismatched final fails", async () => {
		const seen: string[] = [];
		const fetched = await client((path) => {
			if (path === "/v1/query/") return page("Running", [1], "/v1/query/q1/page/final");
			if (path.endsWith("/page/final")) return page("Succeeded", [2], "/v1/query/q1/final");
			return page("Succeeded", [9], null);
		}, seen).query("SELECT n");
		expect(fetched).toEqual({ ok: true, rows: [{ n: "1" }, { n: "2" }] });
		expect(seen).toEqual(["POST /v1/query/ auth", "GET /v1/query/q1/page/final auth"]);
		const mismatched = await client((path) => (path === "/v1/query/" ? page("Running", [1], "/v1/query/q1/page/1") : page("Succeeded", [2], "/v1/query/other/final"))).query("SELECT n");
		expect(mismatched).toEqual({ ok: false, reason: "bad-response" });
	});

	test("a non-final next_uri switching query id fails before fetching that page", async () => {
		const seen: string[] = [];
		const answer = await client((path) => {
			if (path === "/v1/query/") return page("Running", [1], "/v1/query/q1/page/1");
			if (path === "/v1/query/q1/page/1") return page("Running", [2], "/v1/query/q2/page/2");
			return page("Succeeded", [9], "/v1/query/q2/final");
		}, seen).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
		expect(seen).toEqual(["POST /v1/query/ auth", "GET /v1/query/q1/page/1 auth"]);
	});

	test("a first response pointing at another query's page is never fetched, anchored on the first page's own id", async () => {
		const seen: string[] = [];
		const answer = await client(() => page("Running", [1], "/v1/query/victim/page/1"), seen).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
		expect(seen).toEqual(["POST /v1/query/ auth"]);
	});

	test("a paged first response with no declared query id is never followed", async () => {
		const seen: string[] = [];
		const answer = await client(() => Response.json({ state: "Running", schema: [{ name: "n", type: "Int32" }], data: [["1"]], next_uri: "/v1/query/q1/page/1", error: null }), seen).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
		expect(seen).toEqual(["POST /v1/query/ auth"]);
	});

	test("a later page declaring another query id fails before fetching its next page", async () => {
		const seen: string[] = [];
		const answer = await client((path) => {
			if (path === "/v1/query/") return page("Running", [1], "/v1/query/q1/page/1");
			return page("Running", [2], "/v1/query/q1/page/2", null, "victim");
		}, seen).query("SELECT n");
		expect(answer).toEqual({ ok: false, reason: "bad-response" });
		expect(seen).toEqual(["POST /v1/query/ auth", "GET /v1/query/q1/page/1 auth"]);
	});

	test("a next_uri carrying the configured base-url prefix is followed", async () => {
		const prefixed = { ...config, url: "http://databend.test:8000/databend" };
		const seen: string[] = [];
		const prefixedClient = createDatabendClient(prefixed, {
			fetch: async (input, init) => {
				const path = String(input).replace(prefixed.url, "");
				seen.push(`${init?.method} ${path}`);
				if (path === "/v1/query/") return page("Running", [1], "/databend/v1/query/q1/page/1");
				if (path === "/v1/query/q1/page/1") return page("Succeeded", [2], "/databend/v1/query/q1/final");
				return page("Succeeded", [9], null);
			},
		});
		expect(await prefixedClient.query("SELECT n")).toEqual({ ok: true, rows: [{ n: "1" }, { n: "2" }] });
		expect(seen).toEqual(["POST /v1/query/", "GET /v1/query/q1/page/1"]);
	});

	test("a large page is appended without spreading it as call arguments", async () => {
		const many = Array.from({ length: 150_000 }, (_, i) => i);
		const answer = await client((path) => (path === "/v1/query/" ? page("Running", [0], "/v1/query/q1/page/1") : page("Succeeded", many, "/v1/query/q1/final"))).query("SELECT n");
		expect(answer.ok).toBe(true);
		if (answer.ok) expect(answer.rows).toHaveLength(150_001);
	});
});
