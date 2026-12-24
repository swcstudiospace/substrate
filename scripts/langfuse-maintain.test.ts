import { describe, expect, test } from "bun:test";
import { createLangfuseClient } from "./langfuse-client.ts";
import { hashedId, main, type MaintainIo, scrubContent } from "./langfuse-maintain.ts";

const NOW = new Date("2026-06-15T12:00:00Z");
const OLD = "2026-01-01T00:00:00Z";
const RECENT = "2026-06-15T10:00:00Z";
const ENV = {
	LANGFUSE_HOST: "https://langfuse.example",
	LANGFUSE_PUBLIC_KEY: "public",
	LANGFUSE_SECRET_KEY: "secret",
	SUBSTRATE_TOKEN: "bearer",
};

interface Call {
	method: string;
	path: string;
	query: URLSearchParams;
	body: unknown;
}

interface Fixture {
	version?: string;
	/** v3 `/traces` rows. */
	traces?: Array<Record<string, unknown>>;
	/** v3 `/observations` and v4 `/v2/observations` rows. */
	observations?: (query: URLSearchParams) => Array<Record<string, unknown>>;
	items?: Array<Record<string, unknown>>;
	/** `/v2/prompts` pages, in order. */
	prompts?: Array<Array<Record<string, unknown>>>;
	/** `/metrics` rows. */
	metrics?: Array<Record<string, unknown>>;
}

function harness(fixture: Fixture, env: Record<string, string | undefined> = ENV) {
	const calls: Call[] = [];
	const events: Array<Record<string, unknown>> = [];
	const errors: string[] = [];
	const output: string[] = [];
	const list = (data: unknown[]) => Response.json({ data, meta: { totalPages: 1 } });
	const io: MaintainIo = {
		env,
		now: () => NOW,
		sleep: async () => {},
		stdout: (line) => output.push(line),
		stderr: (line) => errors.push(line),
		readToken: () => null,
		fetchImpl: async (url, init) => {
			const parsed = new URL(url);
			const method = init.method ?? "GET";
			const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
			if (parsed.pathname === "/events") {
				events.push(Object(body));
				return new Response("{}", { status: 202 });
			}
			calls.push({ method, path: parsed.pathname, query: parsed.searchParams, body });
			if (parsed.pathname === "/api/public/health") return Response.json({ status: "OK", version: fixture.version ?? "3.100.0" });
			if (method !== "GET") return Response.json({});
			if (parsed.pathname === "/api/public/traces") {
				const tag = parsed.searchParams.get("tags");
				const rows = fixture.traces ?? [];
				return list(tag === null ? rows : rows.filter((row) => Array.isArray(row.tags) && row.tags.includes(tag)));
			}
			if (parsed.pathname.startsWith("/api/public/traces/")) return Response.json({ input: '{"password":"hunter2","q":"hi"}', output: "boom" });
			if (parsed.pathname.endsWith("/observations")) {
				const rows = fixture.observations?.(parsed.searchParams) ?? [];
				// Like Observations v2, which returns tags only in the trace_context field group.
				const untagged = parsed.pathname.includes("/v2/") && !parsed.searchParams.get("fields")?.split(",").includes("trace_context");
				return list(untagged ? rows.map(({ tags, ...row }) => row) : rows);
			}
			if (parsed.pathname === "/api/public/dataset-items") return list(fixture.items ?? []);
			if (parsed.pathname.startsWith("/api/public/v2/datasets/")) return new Response("{}", { status: 404 });
			if (parsed.pathname.endsWith("/metrics")) return Response.json({ data: fixture.metrics ?? [] });
			if (parsed.pathname === "/api/public/v2/prompts") {
				const pages = fixture.prompts ?? [];
				return Response.json({ data: pages[Number(parsed.searchParams.get("page")) - 1] ?? [], meta: { totalPages: Math.max(1, pages.length) } });
			}
			return list([]);
		},
	};
	const writes = () => calls.filter((call) => call.method !== "GET");
	return { io, calls, events, errors, output, writes };
}

const trace = (id: string, timestamp: string, tags: string[] = []) => ({ id, timestamp, tags, output: "answer" });
const failure = (traceId: string, startTime = RECENT) => ({ traceId, level: "ERROR", startTime });

describe("configuration", () => {
	test("missing credentials exit 2, name the variables and touch no network", async () => {
		const run = harness({}, { LANGFUSE_HOST: "https://langfuse.example" });
		expect(await main([], run.io)).toBe(2);
		expect(run.errors.join()).toContain("LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY");
		expect(run.calls).toEqual([]);
		expect(run.events).toEqual([]);
	});

	test("a plaintext non-loopback host is refused before any request", async () => {
		const run = harness({}, { ...ENV, LANGFUSE_HOST: "http://langfuse.example" });
		expect(await main([], run.io)).toBe(2);
		expect(run.calls).toEqual([]);
	});
});

describe("writes", () => {
	const fixture: Fixture = {
		traces: [trace("old-trace", OLD), trace("new-trace", RECENT)],
		observations: () => [failure("new-trace")],
	};

	test("a dry run reads Langfuse, posts one summary event and writes nothing", async () => {
		const run = harness(fixture);
		expect(await main([], run.io)).toBe(0);
		expect(run.writes()).toEqual([]);
		expect(run.events).toHaveLength(1);
		expect(run.events[0]).toMatchObject({ surface: "substrate", payload: { mode: "dry-run", score: { written: 0 }, curate: { added: 0 }, prune: { eligible: 1, deleted: 0 } } });
	});

	test("the unit's flag applies only when LANGFUSE_MAINT_APPLY is 1", async () => {
		const off = harness(fixture);
		await main(["prune", "--apply-if-enabled"], off.io);
		expect(off.writes()).toEqual([]);
		const on = harness(fixture, { ...ENV, LANGFUSE_MAINT_APPLY: "1" });
		await main(["prune", "--apply-if-enabled"], on.io);
		expect(on.writes().map((call) => call.method)).toEqual(["DELETE"]);
	});
});

describe("prune", () => {
	test("deletes at most the cap, in batches, and reports it was capped", async () => {
		const run = harness({ traces: Array.from({ length: 80 }, (_, index) => trace(`t${index}`, OLD)) });
		expect(await main(["prune", "--apply", "--max-delete", "60"], run.io)).toBe(0);
		const batches = run.writes().map((call) => Object(call.body).traceIds.length);
		expect(batches).toEqual([50, 10]);
		expect(run.events[0]).toMatchObject({ payload: { prune: { deleted: 60, capped: true } } });
	});

	test("exactly as many old traces as the cap is not capped", async () => {
		const run = harness({ traces: [trace("a", OLD), trace("b", OLD), trace("kept", OLD, ["keep"])] });
		expect(await main(["prune", "--max-delete", "2"], run.io)).toBe(0);
		expect(run.events[0]).toMatchObject({ payload: { prune: { eligible: 2, capped: false } } });
	});

	test("spares a trace tagged or curated after it was selected, before the batch that holds it", async () => {
		const traces = Array.from({ length: 60 }, (_, index) => trace(`t${index}`, OLD));
		const items: Array<Record<string, unknown>> = [];
		const run = harness({ traces, items });
		const inner = run.io.fetchImpl;
		let deletes = 0;
		run.io.fetchImpl = async (url, init) => {
			const response = await inner(url, init);
			// Protection added while the first batch is being deleted.
			if (init.method === "DELETE" && ++deletes === 1) {
				traces[55]?.tags.push("keep");
				items.push({ sourceTraceId: "t56" });
			}
			return response;
		};
		expect(await main(["prune", "--apply"], run.io)).toBe(0);
		const deleted = run.writes().flatMap((call) => Object(call.body).traceIds);
		expect(deleted).toHaveLength(58);
		expect(deleted).not.toContain("t55");
		expect(deleted).not.toContain("t56");
		expect(run.events[0]).toMatchObject({ payload: { prune: { eligible: 58, deleted: 58, keptTag: 1, keptDataset: 1 } } });
	});

	test("skips keep-tagged, dataset-referenced and in-retention traces without spending the cap on them", async () => {
		const run = harness({
			traces: [trace("kept", OLD, ["keep"]), trace("referenced", OLD), trace("young", RECENT), trace("gone", OLD)],
			items: [{ sourceTraceId: "referenced" }],
		});
		await main(["prune", "--apply", "--max-delete", "1"], run.io);
		expect(run.writes().map((call) => call.body)).toEqual([{ traceIds: ["gone"] }]);
		expect(run.events[0]).toMatchObject({ payload: { prune: { keptTag: 1, keptDataset: 1 } } });
	});

	test("v4 protects a trace whose keep tag is on a child observation", async () => {
		const run = harness({
			version: "4.60.0",
			observations: (query) =>
				query.has("filter")
					? [{ traceId: "kept" }]
					: [
							{ traceId: "kept", startTime: OLD, tags: [] },
							{ traceId: "gone", startTime: OLD, tags: [] },
						],
		});
		expect(await main(["prune", "--apply"], run.io)).toBe(0);
		expect(run.writes().map((call) => call.body)).toEqual([{ traceIds: ["gone"] }]);
		expect(run.calls.some((call) => call.path === "/api/public/traces" && call.method === "GET")).toBe(false);
	});

	test("an empty 204 from the delete route counts as deleted", async () => {
		const run = harness({ traces: [trace("old-trace", OLD)] });
		const inner = run.io.fetchImpl;
		run.io.fetchImpl = async (url, init) => (init.method === "DELETE" ? new Response(null, { status: 204 }) : inner(url, init));
		expect(await main(["prune", "--apply"], run.io)).toBe(0);
		expect(run.events[0]).toMatchObject({ payload: { failed: [], prune: { deleted: 1 } } });
	});

	test("a failed later batch still reports the traces already deleted", async () => {
		const run = harness({ traces: Array.from({ length: 60 }, (_, index) => trace(`t${index}`, OLD)) });
		const inner = run.io.fetchImpl;
		let deletes = 0;
		run.io.fetchImpl = async (url, init) => (init.method === "DELETE" && ++deletes === 2 ? new Response("nope", { status: 500 }) : inner(url, init));
		expect(await main(["prune", "--apply"], run.io)).toBe(1);
		expect(run.events[0]).toMatchObject({ kind: "warning", payload: { failed: ["prune"], prune: { eligible: 60, deleted: 50 } } });
	});

	test("deletes nothing when dataset references cannot be read", async () => {
		const run = harness({ traces: [trace("old-trace", OLD)] });
		const inner = run.io.fetchImpl;
		run.io.fetchImpl = async (url, init) => (url.includes("dataset-items") ? new Response("nope", { status: 500 }) : inner(url, init));
		expect(await main(["prune", "--apply"], run.io)).toBe(1);
		expect(run.writes()).toEqual([]);
		expect(run.events[0]).toMatchObject({ kind: "warning", payload: { failed: ["prune"] } });
	});
});

describe("summary event", () => {
	test("the substrate bearer is not sent over plaintext to another host", async () => {
		for (const url of ["http://substrate.example:7410", "not a url"]) {
			const run = harness({}, { ...ENV, SUBSTRATE_URL: url });
			expect(await main(["prompts"], run.io)).toBe(0);
			expect(run.events).toEqual([]);
			expect(run.errors.join()).toContain("SUBSTRATE_URL");
		}
		const secure = harness({}, { ...ENV, SUBSTRATE_URL: "https://substrate.example/" });
		await main(["prompts"], secure.io);
		expect(secure.events).toHaveLength(1);
	});
});

describe("score", () => {
	test("a cut-off error list still marks the traces seen failing, and marks none error free", async () => {
		const run = harness({ traces: [trace("failing", RECENT), trace("unknown", RECENT)] });
		const inner = run.io.fetchImpl;
		// Every error page points at another one, so the scan hits its page cap.
		run.io.fetchImpl = async (url, init) =>
			new URL(url).pathname === "/api/public/observations" ? Response.json({ data: [failure("failing")], meta: { totalPages: 10_000 } }) : inner(url, init);
		expect(await main(["score", "--apply"], run.io)).toBe(0);
		const errorFree = run.writes().flatMap((call) => (Object(call.body).name === "maint.error_free" ? [[Object(call.body).traceId, Object(call.body).value]] : []));
		expect(errorFree).toEqual([["failing", 0]]);
	});
	test("a rerun sends the same ids, timestamps and values", async () => {
		const bodies = async () => {
			const run = harness({ traces: [trace("new-trace", RECENT)], observations: () => [failure("new-trace")] });
			await main(["score", "--apply"], run.io);
			return run.writes().map((call) => call.body);
		};
		const first = await bodies();
		expect(await bodies()).toEqual(first);
		expect(first).toEqual([
			{ id: hashedId("score", "new-trace", "maint.has_output"), traceId: "new-trace", name: "maint.has_output", value: 1, dataType: "BOOLEAN", timestamp: RECENT },
			{ id: hashedId("score", "new-trace", "maint.error_free"), traceId: "new-trace", name: "maint.error_free", value: 0, dataType: "BOOLEAN", timestamp: RECENT },
		]);
		expect(hashedId("score", "other", "maint.has_output")).not.toBe(hashedId("score", "new-trace", "maint.has_output"));
	});

	test("--max-traces bounds the traces scored, each with both scores", async () => {
		const run = harness({ traces: [trace("first", RECENT), trace("second", RECENT)] });
		expect(await main(["score", "--apply", "--max-traces", "1"], run.io)).toBe(0);
		expect(run.writes().map((call) => Object(call.body).traceId)).toEqual(["first", "first"]);
		expect(run.events[0]).toMatchObject({ payload: { score: { traces: 1, written: 2 } } });
	});

	test("a failed write still reports the scores already written", async () => {
		const run = harness({ traces: [trace("new-trace", RECENT)] });
		const inner = run.io.fetchImpl;
		let posts = 0;
		run.io.fetchImpl = async (url, init) => (url.endsWith("/api/public/scores") && ++posts === 2 ? new Response("nope", { status: 500 }) : inner(url, init));
		expect(await main(["score", "--apply"], run.io)).toBe(1);
		expect(run.events[0]).toMatchObject({ payload: { failed: ["score"], score: { written: 1 } } });
	});
});

describe("curate", () => {
	test("creates the dataset, redacts the item and leaves curated traces alone; the event carries no trace text", async () => {
		const run = harness({
			observations: () => [failure("failing"), failure("done")],
			items: [{ sourceTraceId: "done" }],
		});
		expect(await main(["curate", "--apply"], run.io)).toBe(0);
		expect(run.writes().map((call) => call.path)).toEqual(["/api/public/v2/datasets", "/api/public/dataset-items"]);
		const item = JSON.stringify(run.writes()[1]?.body);
		expect(item).toContain('"sourceTraceId":"failing"');
		expect(item).not.toContain("hunter2");
		const event = JSON.stringify(run.events);
		expect(event).not.toContain("boom");
		expect(event).not.toContain('"hi"');
	});

	test("leaves unsettled and out-of-window failures alone, whatever the server returns", async () => {
		const run = harness({ observations: () => [failure("settled"), failure("running", "2026-06-15T11:50:00Z"), failure("ancient", OLD)] });
		expect(await main(["curate", "--apply"], run.io)).toBe(0);
		expect(run.writes().flatMap((call) => (call.path === "/api/public/dataset-items" ? [Object(call.body).sourceTraceId] : []))).toEqual(["settled"]);
		expect(run.calls.find((call) => call.path === "/api/public/observations")?.query.get("toStartTime")).toBe("2026-06-15T11:45:00.000Z");
	});

	test("redacts credentials in plain text and keeps a scalar-looking string as written", () => {
		const password = ["hunter", "2"].join("");
		expect(String(scrubContent(`login failed for postgres://app:${password}@db.internal/x`))).not.toContain(password);
		expect(scrubContent("12345678901234567890")).toBe("12345678901234567890");
	});

	test("oversized content is bounded", () => {
		expect(String(scrubContent("x ".repeat(20_000))).length).toBeLessThan(8_100);
	});
});

describe("prompts", () => {
	const prompt = (name: string, labels: string[], lastUpdatedAt: string, versions: number) => ({
		name,
		labels,
		lastUpdatedAt,
		versions: Array.from({ length: versions }, (_, index) => index + 1),
	});

	test("reports unlabelled, stale and many-version prompts across every page", async () => {
		const run = harness({
			prompts: [
				[prompt("healthy", ["production"], RECENT, 20), prompt("draft", ["latest"], RECENT, 1)],
				[prompt("old", ["production"], "2025-01-01T00:00:00Z", 2), prompt("churned", ["production"], RECENT, 21)],
			],
		});
		expect(await main(["prompts", "--json"], run.io)).toBe(0);
		expect(JSON.parse(run.output[0] ?? "").prompts).toEqual({ total: 4, noProductionLabel: ["draft"], stale: ["old"], manyVersions: ["churned"] });
		expect(run.events[0]).toMatchObject({ payload: { prompts: { total: 4, noProductionLabel: 1, stale: 1, manyVersions: 1 } } });
		expect(JSON.stringify(run.events)).not.toContain("churned");
	});

	test("fails on a row missing required fields instead of reporting none", async () => {
		const run = harness({ prompts: [[{ name: "odd", labels: [], lastUpdatedAt: RECENT }]] });
		expect(await main(["prompts"], run.io)).toBe(1);
		expect(run.events[0]).toMatchObject({ payload: { failed: ["prompts"] } });
	});
});

describe("cost", () => {
	const day = (date: string, usd: number) => ({ time_dimension: `${date}T00:00:00.000Z`, sum_totalCost: usd });
	// NOW is 2026-06-15: yesterday is the 14th, the baseline the 14 days before it (May 31 to June 13).
	const baseline = [day("2026-05-31", 100)].concat(Array.from({ length: 13 }, (_, index) => day(`2026-06-${String(index + 1).padStart(2, "0")}`, index < 6 ? 1 : 2)));

	const costOf = async (rows: Array<Record<string, unknown>>) => {
		const run = harness({ metrics: rows });
		expect(await main(["cost"], run.io)).toBe(0);
		return run;
	};

	test("asks for the 15 complete days and flags yesterday above three times the median", async () => {
		const run = await costOf([...baseline, day("2026-06-14", 6.5)]);
		const query = JSON.parse(run.calls.find((call) => call.path === "/api/public/metrics")?.query.get("query") ?? "");
		expect([query.fromTimestamp, query.toTimestamp]).toEqual(["2026-05-31T00:00:00.000Z", "2026-06-14T23:59:59.999Z"]);
		expect(run.events[0]).toMatchObject({ kind: "warning", payload: { cost: { day: "2026-06-14", latestUsd: 6.5, baselineUsd: 2, status: "anomaly" } } });
	});

	test("exactly three times the median is normal", async () => {
		const run = await costOf([...baseline, day("2026-06-14", 6)]);
		expect(run.events[0]).toMatchObject({ kind: "note", payload: { cost: { status: "normal" } } });
	});

	test("fewer than three days with spend is not enough to judge", async () => {
		const run = await costOf([day("2026-06-12", 1), day("2026-06-13", 1), day("2026-06-14", 500)]);
		expect(run.events[0]).toMatchObject({ payload: { cost: { baselineUsd: 0, status: "insufficient-baseline" } } });
	});
});

describe("client", () => {
	test("a reply that is not JSON fails without quoting the body", async () => {
		const client = createLangfuseClient(
			{ origin: "https://langfuse.example", publicKey: "p", secretKey: "s" },
			{ sleep: async () => {}, fetchImpl: async () => new Response("tracetext <html>") },
		);
		const failure = await client.request("GET", "/api/public/health").catch((cause: unknown) => String(cause));
		expect(failure).toContain("answered 200 with a body that is not JSON");
		expect(failure).not.toContain("tracetext");
	});
	test("refuses a page-numbered reply without a page count rather than reading one page as all", async () => {
		const client = createLangfuseClient(
			{ origin: "https://langfuse.example", publicKey: "p", secretKey: "s" },
			{ sleep: async () => {}, fetchImpl: async () => Response.json({ data: [{ id: "a" }], meta: { cursor: "next" } }) },
		);
		await expect(client.scan("/api/public/dataset-items", {}, () => true)).rejects.toThrow("no page count");
	});

	test("waits out 429 as Retry-After says, then gives up after the retry budget", async () => {
		const waits: number[] = [];
		let limited = 2;
		const client = createLangfuseClient(
			{ origin: "https://langfuse.example", publicKey: "p", secretKey: "s" },
			{
				maxRetries: 2,
				sleep: async (ms) => {
					waits.push(ms);
				},
				fetchImpl: async () => (limited-- > 0 ? new Response("", { status: 429, headers: { "retry-after": "7" } }) : Response.json({ ok: true })),
			},
		);
		expect(await client.request("GET", "/api/public/health")).toEqual({ ok: true });
		expect(waits).toEqual([7000, 7000]);
		limited = 3;
		await expect(client.request("GET", "/api/public/health")).rejects.toThrow("answered 429");
	});

	test("follows a cursor past an empty page", async () => {
		const pages = [{ data: [], meta: { cursor: "next" } }, { data: [{ id: "a" }], meta: {} }];
		const client = createLangfuseClient(
			{ origin: "https://langfuse.example", publicKey: "p", secretKey: "s" },
			{ sleep: async () => {}, fetchImpl: async () => Response.json(pages.shift()) },
		);
		const seen: unknown[] = [];
		await client.scan("/api/public/v2/observations", {}, (row) => seen.push(row.id) > 0, "cursor");
		expect(seen).toEqual(["a"]);
	});
});
