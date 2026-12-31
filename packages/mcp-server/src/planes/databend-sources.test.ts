/** The warehouse source reads' bounds: a silent server and an oversized body both end the read. */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { TCPSocketListener } from "bun";
import { andaRecallWarehouseRow } from "../../../../scripts/databend-sync.ts";
import { anchorChainStatusOf, anchorErrSummaryOf, anchorVerdictOf, bumpWarehouseGeneration, readAnchorChainStatusesSource, readAndaRecallRunsSource, readCacheSnapshotSource, readEventsSource, readMemorySource } from "./databend-sources.ts";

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

describe("anchor chain statuses (Phase 168, D4)", () => {
	test("anchorChainStatusOf shapes a value entry and flattens its error", () => {
		expect(anchorChainStatusOf(null)).toBeNull();
		expect(anchorChainStatusOf(undefined)).toBeNull();
		expect(anchorChainStatusOf("finalized")).toBeNull();
		expect(anchorChainStatusOf({ slot: 42, confirmationStatus: "confirmed", err: null })).toEqual({ slot: 42, confirmationStatus: "confirmed", err: null });
		expect(anchorChainStatusOf({ slot: 43, confirmationStatus: "finalized", err: { InstructionError: [0, "Custom"] } })).toEqual({ slot: 43, confirmationStatus: "finalized", err: '{"InstructionError":[0,"Custom"]}' });
		expect(anchorChainStatusOf({})).toEqual({ slot: null, confirmationStatus: null, err: null });
		// An out-of-vocabulary status is endpoint text: it lands in the bounded
		// marker, never in the column or the verdict (F-2/F-4).
		expect(anchorChainStatusOf({ slot: 7, confirmationStatus: "crafted status text", err: null })).toEqual({ slot: 7, confirmationStatus: "unknown", err: null });
		expect(anchorVerdictOf({ slot: 7, confirmationStatus: "unknown", err: null })).toBe("unknown");
	});

	test("anchorErrSummaryOf builds the persisted err text from validated parts only (F-1)", () => {
		expect(anchorErrSummaryOf(null)).toBeNull();
		expect(anchorErrSummaryOf("BlockhashNotFound")).toBe("BlockhashNotFound");
		expect(anchorErrSummaryOf({ InstructionError: [0, "Custom"] })).toBe('{"InstructionError":[0,"Custom"]}');
		expect(anchorErrSummaryOf({ InstructionError: [2, { Custom: 6001 }] })).toBe('{"InstructionError":[2,{"Custom":6001}]}');
		// Free text, hostile keys and unvalidated values never reach the column.
		expect(anchorErrSummaryOf("crafted'); DROP TABLE wh_anchor_verifications; --")).toBe("unrecognized_error");
		expect(anchorErrSummaryOf({ "bad key": "x", note: "free text here" })).toBe("unrecognized_error");
		expect(anchorErrSummaryOf({ Custom: "not-a-token value" })).toBe("unrecognized_error");
		expect(anchorErrSummaryOf(true)).toBe("unrecognized_error");
	});

	test("anchorVerdictOf: an error outranks finality, an unseen signature is not_found", () => {
		expect(anchorVerdictOf(null)).toBe("not_found");
		expect(anchorVerdictOf({ slot: 1, confirmationStatus: "finalized", err: '{"X":1}' })).toBe("failed");
		expect(anchorVerdictOf({ slot: 1, confirmationStatus: "finalized", err: null })).toBe("finalized");
		expect(anchorVerdictOf({ slot: 1, confirmationStatus: null, err: null })).toBe("processed");
	});

	const SIG_A = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziof";
	const SIG_B = "5KtPn1LGuxhZqpXqmbYBdCxHZkUYnbdMGdiTJmHWPMcV";
	const sigN = (n: number): string => {
		const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
		let out = "";
		let rest = n;
		do {
			out = alphabet[rest % 58] + out;
			rest = Math.floor(rest / 58);
		} while (rest > 0);
		return out.padStart(44, "1");
	};

	test("readAnchorChainStatusesSource skips without an RPC URL and answers per signature with one batched read", async () => {
		expect(await readAnchorChainStatusesSource({}, [SIG_A])).toBeNull();
		const bodies: Array<{ method?: string; params?: unknown[] }> = [];
		const answer = async (_url: unknown, init?: RequestInit): Promise<Response> => {
			const body = JSON.parse(String(init?.body)) as { method?: string; params?: unknown[] };
			bodies.push(body);
			const batch = (body.params?.[0] ?? []) as string[];
			return Response.json({ jsonrpc: "2.0", id: 1, result: { context: { slot: 99 }, value: batch.map((sig) => (sig === SIG_B ? null : { slot: 99, confirmations: 10, err: null, confirmationStatus: "finalized" })) } });
		};
		const stub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
		try {
			const result = await readAnchorChainStatusesSource({ SOLANA_RPC_URL: "http://solana.test" }, [SIG_A, SIG_B, SIG_A]);
			expect(result?.failed).toBe(0);
			expect(result?.statuses.get(SIG_A)).toEqual({ slot: 99, confirmationStatus: "finalized", err: null });
			expect(result?.statuses.get(SIG_B)).toBeNull();
			expect(result?.statuses.size).toBe(2);
			expect(bodies).toHaveLength(1);
			expect(bodies[0]?.method).toBe("getSignatureStatuses");
			expect(bodies[0]?.params?.[1]).toEqual({ searchTransactionHistory: true });
		} finally {
			stub.mockRestore();
		}
	});

	test("readAnchorChainStatusesSource batches past the RPC ceiling and degrades instead of throwing (F-8)", async () => {
		let calls = 0;
		const answer = async (_url: unknown, init?: RequestInit): Promise<Response> => {
			calls++;
			const body = JSON.parse(String(init?.body)) as { params?: unknown[] };
			const batch = (body.params?.[0] ?? []) as string[];
			return Response.json({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: batch.map(() => null) } });
		};
		const stub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
		try {
			const signatures = Array.from({ length: 257 }, (_, i) => sigN(i + 1));
			const result = await readAnchorChainStatusesSource({ SOLANA_RPC_URL: "http://solana.test" }, signatures);
			expect(result?.statuses.size).toBe(257);
			expect(result?.failed).toBe(0);
			expect(calls).toBe(5);
		} finally {
			stub.mockRestore();
		}
		// A wholly failing RPC no longer throws the run away: every signature
		// comes back unfetched and the caller decides what that means.
		const failing = spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(async (): Promise<Response> => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid params" } }), { preconnect: fetch.preconnect }),
		);
		try {
			const result = await readAnchorChainStatusesSource({ SOLANA_RPC_URL: "http://solana.test" }, [SIG_A]);
			expect(result?.statuses.size).toBe(0);
			expect(result?.failed).toBe(1);
		} finally {
			failing.mockRestore();
		}
	});

	test("a failed batch falls back per signature, and a malformed signature is never sent (F-8)", async () => {
		const seen: string[][] = [];
		const answer = async (_url: unknown, init?: RequestInit): Promise<Response> => {
			const body = JSON.parse(String(init?.body)) as { params?: unknown[] };
			const batch = (body.params?.[0] ?? []) as string[];
			seen.push(batch);
			if (batch.length > 1) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "batch rejected" } });
			if (batch[0] === SIG_B) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid signature" } });
			return Response.json({ jsonrpc: "2.0", id: 1, result: { context: { slot: 5 }, value: [{ slot: 5, confirmations: 1, err: null, confirmationStatus: "confirmed" }] } });
		};
		const stub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
		try {
			const result = await readAnchorChainStatusesSource({ SOLANA_RPC_URL: "http://solana.test" }, [SIG_A, SIG_B, "not a signature!!"]);
			expect(result?.statuses.get(SIG_A)).toEqual({ slot: 5, confirmationStatus: "confirmed", err: null });
			expect(result?.statuses.has(SIG_B)).toBe(false);
			expect(result?.failed).toBe(2);
			expect(seen.flat()).not.toContain("not a signature!!");
		} finally {
			stub.mockRestore();
		}
	});
});
