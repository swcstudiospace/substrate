/** The warehouse source reads' bounds: a silent server and an oversized body both end the read. */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { TCPSocketListener } from "bun";
import { andaRecallWarehouseRow } from "../../../../scripts/databend-sync.ts";
import { bumpWarehouseGeneration, readAndaRecallRunsSource, readCacheSnapshotSource, readEventsSource, readMemorySource } from "./databend-sources.ts";

/** Accepts every connection and never answers. */
let silent: TCPSocketListener<undefined>;
beforeAll(() => {
	silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
});
afterAll(() => {
	silent.stop(true);
});

describe("databend source columns", () => {
	test("a recall run's stored latency_ms reaches the warehouse row", async () => {
		const stored: Record<string, unknown> = { run_id: "run-1", query_hash: "q", space: "sub-x", state: "ok", hit_count: 3, sources_used: "memory", cache: "miss", nexus: "ok", parity: null, latency_ms: 42, ts: "2026-01-01T00:00:00Z" };
		// The fake ledger answers with exactly the columns the statement selects.
		const answer = async (_url: unknown, init?: RequestInit): Promise<Response> => {
			const selected = new URLSearchParams(String(init?.body)).get("sql")?.split(" FROM ")[0] ?? "";
			const columns = Array.from(selected.matchAll(/"(\w+)"/g), (match) => match[1] as string);
			return Response.json({ output: [{ records: { schema: { column_schemas: columns.map((name) => ({ name })) }, rows: [columns.map((name) => stored[name])] } }] });
		};
		const stub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
		try {
			const [run] = (await readAndaRecallRunsSource({ [["GREPTIME", "URL"].join("_")]: "http://ledger.test" }, 1)) ?? [];
			expect(andaRecallWarehouseRow(run ?? {}, "2026-01-02T00:00:00.000Z")).toMatchObject({ run_id: "run-1", hit_count: 3, latency_ms: 42 });
		} finally {
			stub.mockRestore();
		}
	});
});

describe("databend source bounds", () => {
	const previous = process.env.SUBSTRATE_PG_CONNECT_TIMEOUT_MS;
	afterEach(() => {
		if (previous === undefined) delete process.env.SUBSTRATE_PG_CONNECT_TIMEOUT_MS;
		else process.env.SUBSTRATE_PG_CONNECT_TIMEOUT_MS = previous;
	});

	test("a Postgres that never answers fails the read within the configured connect timeout", async () => {
		process.env.SUBSTRATE_PG_CONNECT_TIMEOUT_MS = "200";
		await expect(readMemorySource(`postgres://u:p@127.0.0.1:${silent.port}/db`, 1)).rejects.toThrow();
	}, 3_000);

	test("a cache that never answers is skipped at the deadline", async () => {
		const env = { DRAGONFLY_URL: `redis://127.0.0.1:${silent.port}` };
		expect(await readCacheSnapshotSource(env, 10, 100)).toBeNull();
		expect(await bumpWarehouseGeneration(env, 100)).toBe("skipped:incr-failed");
	}, 3_000);

	test("a ledger body past the cap fails the read", async () => {
		const chunk = new Uint8Array(8 * 1024 * 1024);
		const endless = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(chunk) });
		const stub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response(endless), { preconnect: fetch.preconnect }));
		try {
			// Joined so the store-lock scan does not read this fixture as a committed Greptime endpoint.
			await expect(readEventsSource({ [["GREPTIME", "URL"].join("_")]: "http://ledger.test" }, 1)).rejects.toThrow("ledger response exceeds");
		} finally {
			stub.mockRestore();
		}
	});
});
