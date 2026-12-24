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
			if (parsed.pathname === "/api/public/traces") return list(fixture.traces ?? []);
			if (parsed.pathname.startsWith("/api/public/traces/")) return Response.json({ input: '{"password":"hunter2","q":"hi"}', output: "boom" });
			if (parsed.pathname.endsWith("/observations")) {
				const rows = fixture.observations?.(parsed.searchParams) ?? [];
				// Like Observations v2, which returns tags only in the trace_context field group.
				const untagged = parsed.pathname.includes("/v2/") && !parsed.searchParams.get("fields")?.split(",").includes("trace_context");
				return list(untagged ? rows.map(({ tags, ...row }) => row) : rows);
			}
			if (parsed.pathname === "/api/public/dataset-items") return list(fixture.items ?? []);
			if (parsed.pathname.startsWith("/api/public/v2/datasets/")) return new Response("{}", { status: 404 });
			if (parsed.pathname.endsWith("/metrics")) return Response.json({ data: [] });
			return list([]);
		},
	};
	const writes = () => calls.filter((call) => call.method !== "GET");
	return { io, calls, events, errors, output, writes };
}

const trace = (id: string, timestamp: string, tags: string[] = []) => ({ id, timestamp, tags, output: "answer" });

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
		observations: () => [{ traceId: "new-trace", level: "ERROR" }],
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
					? [{ traceId: "kept", tags: ["keep"] }]
					: [
							{ traceId: "kept", startTime: OLD, tags: [] },
							{ traceId: "gone", startTime: OLD, tags: [] },
						],
		});
		expect(await main(["prune", "--apply"], run.io)).toBe(0);
		expect(run.writes().map((call) => call.body)).toEqual([{ traceIds: ["gone"] }]);
		expect(run.calls.some((call) => call.path === "/api/public/traces" && call.method === "GET")).toBe(false);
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

describe("score", () => {
	test("a rerun sends the same ids, timestamps and values", async () => {
		const bodies = async () => {
			const run = harness({ traces: [trace("new-trace", RECENT)], observations: () => [{ traceId: "new-trace", level: "ERROR" }] });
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
});

describe("curate", () => {
	test("creates the dataset, redacts the item and leaves curated traces alone; the event carries no trace text", async () => {
		const run = harness({
			observations: () => [
				{ traceId: "failing", level: "ERROR" },
				{ traceId: "done", level: "ERROR" },
			],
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

	test("oversized content is bounded", () => {
		expect(String(scrubContent("x ".repeat(20_000))).length).toBeLessThan(8_100);
	});
});

describe("client", () => {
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
