import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { andaOperationsFromFabric, evaluateSurfaces, KIND_PROBE, main, surfacesFromClients, tokenEnvForSurface, type FetchFn } from "./warehouse-parity-eval.ts";

interface RecordedCall {
	url: string;
	authorization: string | null;
	method: unknown;
	tool: unknown;
	arguments: Record<string, unknown>;
}

function recordOf(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function rpcReply(payload: unknown): Response {
	const body = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } };
	return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** A fake MCP door: initialize answers, fabric reads ok, searches hit by query (substrate two, memory one, graph none). */
function fakeFetch(recorded: RecordedCall[], down = false): FetchFn {
	return async (input: string, init?: RequestInit) => {
		const raw = typeof init?.body === "string" ? init.body : "{}";
		const parsed = recordOf(JSON.parse(raw));
		const params = recordOf(parsed.params);
		const args = recordOf(params.arguments);
		recorded.push({ url: input, authorization: new Headers(init?.headers).get("authorization"), method: parsed.method, tool: params.name, arguments: args });
		if (down) throw new Error("connect refused");
		if (parsed.method === "initialize") {
			return new Response(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? 1, result: { serverInfo: { name: "substrate", version: "1" } } }), { status: 200 });
		}
		if (parsed.method === "notifications/initialized") return new Response(null, { status: 202 });
		if (params.name === "fabric_status") return rpcReply({ resources: [{ resource: "databend", state: "ok" }, { resource: "anda", state: "ok", detail: { operations: { success: 3, empty: 1, error: 2, degraded: 0, cancelled: 0 } } }, { resource: "greptime", state: "ok" }] });
		if (params.name === "warehouse_search") {
			const query = args.query;
			const hits = args.kind === "memory" ? [{ kind: "memory" }] : query === "substrate" ? [{ kind: "memory" }, { kind: "event" }] : query === "memory" ? [{ kind: "memory" }] : [];
			return rpcReply({ state: "ok", query, hits });
		}
		return new Response("{}", { status: 400 });
	};
}

describe("tokenEnvForSurface", () => {
	test("spells the surface uppercased with underscores", () => {
		expect(tokenEnvForSurface("omp")).toBe("SUBSTRATE_TOKEN_OMP");
		expect(tokenEnvForSurface("grok-bot")).toBe("SUBSTRATE_TOKEN_GROK_BOT");
		expect(tokenEnvForSurface("swarm-a01-orch")).toBe("SUBSTRATE_TOKEN_SWARM_A01_ORCH");
	});
});

describe("surfacesFromClients", () => {
	test("names each surface once, sorted, ignoring malformed entries", () => {
		const doc = { clients: [{ surface: "omp" }, { surface: "cursor" }, { surface: "omp" }, { id: "x" }, "junk", { surface: 7 }] };
		expect(surfacesFromClients(doc)).toEqual(["cursor", "omp"]);
		expect(surfacesFromClients(null)).toEqual([]);
		expect(surfacesFromClients({})).toEqual([]);
	});
});

describe("evaluateSurfaces", () => {
	test("a tokened surface records fabric state, Anda operations, the kind probe and per-query first kind and count, under its own bearer", async () => {
		const recorded: RecordedCall[] = [];
		const records = await evaluateSurfaces(["omp", "cursor"], "http://127.0.0.1:7410", { SUBSTRATE_TOKEN_OMP: "tok-omp-value" }, { fetchFn: fakeFetch(recorded) });
		expect(records).toHaveLength(2);
		expect(records[0]).toEqual({
			surface: "omp",
			fabricState: "ok",
			hitsByQuery: {
				substrate: { firstKind: "memory", count: 2 },
				memory: { firstKind: "memory", count: 1 },
				graph: { firstKind: null, count: 0 },
			},
			andaOperations: { success: 3, empty: 1, error: 2, degraded: 0, cancelled: 0 },
			warehouseKindProbe: { query: "memory", kind: "memory", firstKind: "memory", count: 1 },
		});
		expect(KIND_PROBE).toEqual({ query: "memory", kind: "memory" });
		expect(recorded.some((call) => call.tool === "warehouse_search" && call.arguments.kind === "memory")).toBe(true);
		expect(records[1]).toEqual({ surface: "cursor", skipped: true, reason: "missing-token-env", tokenEnv: "SUBSTRATE_TOKEN_CURSOR" });
		// Every recorded call carried omp's bearer, every search carried omp's filter, and cursor was never called.
		expect(recorded.length).toBeGreaterThan(0);
		for (const call of recorded) {
			expect(call.authorization).toBe("Bearer tok-omp-value");
			if (call.tool === "warehouse_search") expect(call.arguments.surface).toBe("omp");
		}
		expect(JSON.stringify(records)).not.toContain("tok-omp-value");
	});

	test("an unreachable surface records failures and zero hits instead of throwing", async () => {
		const recorded: RecordedCall[] = [];
		const records = await evaluateSurfaces(["omp"], "http://127.0.0.1:7410", { SUBSTRATE_TOKEN_OMP: "tok-omp-value" }, { fetchFn: fakeFetch(recorded, true) });
		expect(records[0]?.fabricState).toBeNull();
		expect(records[0]?.errors).toEqual(["initialize: unreachable"]);
		expect(records[0]?.hitsByQuery?.graph).toEqual({ firstKind: null, count: 0 });
		expect(records[0]?.andaOperations).toBeNull();
		expect(records[0]?.warehouseKindProbe).toBeNull();
	});
});

describe("andaOperationsFromFabric", () => {
	test("reads the numeric operation counts off the anda row's detail", () => {
		const fabric = { resources: [{ resource: "databend", state: "ok" }, { resource: "anda", state: "ok", detail: { operations: { success: 3, error: 2, junk: "x" } } }] };
		expect(andaOperationsFromFabric(fabric)).toEqual({ success: 3, error: 2 });
	});

	test("no anda row, no detail, or no numeric entry names null", () => {
		expect(andaOperationsFromFabric({ resources: [{ resource: "databend", state: "ok" }] })).toBeNull();
		expect(andaOperationsFromFabric({ resources: [{ resource: "anda", state: "degraded" }] })).toBeNull();
		expect(andaOperationsFromFabric({ resources: [{ resource: "anda", detail: { operations: { success: "x" } } }] })).toBeNull();
		expect(andaOperationsFromFabric(null)).toBeNull();
		expect(andaOperationsFromFabric({})).toBeNull();
	});
});

describe("main", () => {
	test("prints one JSON object and exits 0, naming no token and no URL", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warehouse-parity-"));
		const clientsPath = join(dir, "clients.json");
		writeFileSync(clientsPath, JSON.stringify({ clients: [{ surface: "omp" }, { surface: "cursor" }] }));
		const recorded: RecordedCall[] = [];
		let stdout = "";
		const code = await main(["--clients", clientsPath], { SUBSTRATE_TOKEN_OMP: "tok-omp-value" }, { fetchFn: fakeFetch(recorded), stdout: (text) => { stdout += text; } });
		expect(code).toBe(0);
		const report = JSON.parse(stdout) as { surfaces: unknown[]; summary: { total: number; probed: number; skipped: number; databendUnreachable: boolean } };
		expect(report.summary).toEqual({ total: 2, probed: 1, skipped: 1, databendUnreachable: false });
		expect(report.surfaces).toHaveLength(2);
		expect(stdout).not.toContain("tok-omp-value");
		expect(stdout).not.toContain("http");
	});
});
