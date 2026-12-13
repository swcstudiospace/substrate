#!/usr/bin/env bun
/**
 * Warehouse parity eval (F9): for every surface named in `infra/identity/clients.json`, one MCP
 * session over `/mcp` (`initialize`, then `tools/call`, the docs-smoke transport) reads
 * `fabric_status` and runs `warehouse_search` for each fixed query with that surface's filter,
 * recording `{surface, fabricState, hitsByQuery}` — the Databend row's state and, per query, the
 * first hit's kind and the hit count — plus, per surface, the Anda nexus row's counted
 * `detail.operations` (or null) and one kind-filtered probe (a `kind=memory` search, or null).
 * It is evidence, not a gate: a completed run exits 0 whatever the hits say, and a surface
 * that does not answer records the failure instead of failing the run.
 *
 * environment variable, SUBSTRATE_TOKEN_<SURFACE> (the surface uppercased, `-` becomes
 * `_`), read by name and never printed; neither is the base URL. A surface with no such
 * variable is skipped with the reason named and is never called.
 *
 * Usage: bun scripts/warehouse-parity-eval.ts [--clients <path>]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The fixed parity queries, run against the warehouse with each surface's filter. */
export const PARITY_QUERIES = ["substrate", "memory", "graph"] as const;
/** The one kind-filtered probe per surface: a memory-only search under the surface's filter. */
export const KIND_PROBE = { query: "memory", kind: "memory" } as const;
/** Generous per-request ceiling, so a hung surface is a recorded failure and not a hang. */
export const REQUEST_TIMEOUT_MS = 10_000;
/** The clients manifest this eval reads its surface names from, relative to the repo root. */
export const CLIENTS_RELATIVE = join("infra", "identity", "clients.json");

/** The fetch shape the probe needs: one POST in, one resolved reply out. Injectable for tests. */
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** The environment variable holding one surface's bearer, spelled as the token family spells it. */
export function tokenEnvForSurface(surface: string): string {
	return `SUBSTRATE_TOKEN_${surface.toUpperCase().replace(/-/g, "_")}`;
}

function recordOf(value: unknown): Record<string, unknown> | null {
	if (value === null || typeof value !== "object") return null;
	return value as Record<string, unknown>;
}

/** The unique surface names a clients document names, sorted. Anything malformed names nothing. */
export function surfacesFromClients(value: unknown): string[] {
	const clients = recordOf(value)?.clients;
	if (!Array.isArray(clients)) return [];
	const names = new Set<string>();
	for (const client of clients) {
		const surface = recordOf(client)?.surface;
		if (typeof surface === "string" && surface !== "") names.add(surface);
	}
	return [...names].sort();
}

/** One surface's parity reading. A skipped surface names why and carries no readings. */
export interface SurfaceParity {
	surface: string;
	skipped?: boolean;
	reason?: string;
	tokenEnv?: string;
	/** The Databend warehouse row's fabric state, or null when no row answered. */
	fabricState?: string | null;
	/** Per fixed query: the first warehouse hit's kind (null when none) and the hit count. */
	hitsByQuery?: Record<string, { firstKind: string | null; count: number }>;
	/** The Anda fabric row's counted operation outcomes by state name, or null when no such row or reading answered. */
	andaOperations?: Record<string, number> | null;
	/** The kind-filtered probe's reading, or null when that search produced no reading. */
	warehouseKindProbe?: WarehouseKindProbe | null;
	/** Closed failure phrases per call, names and statuses only. */
	errors?: string[];
}

/** One kind-filtered warehouse search reading: the probe's query and kind, the first hit's kind and the hit count. */
export interface WarehouseKindProbe {
	query: string;
	kind: string;
	firstKind: string | null;
	count: number;
}

/**
 * The Anda row's counted operation outcomes from a fabric_status reading: the
 * finite numeric entries of the anda row's `detail.operations`, or null when no
 * anda row, no detail, or no numeric entry answered. Pure.
 */
export function andaOperationsFromFabric(fabric: unknown): Record<string, number> | null {
	const resources = recordOf(fabric)?.resources;
	if (!Array.isArray(resources)) return null;
	for (const row of resources) {
		const record = recordOf(row);
		if (record?.resource !== "anda") continue;
		const operations = recordOf(recordOf(record.detail)?.operations);
		if (operations === null) return null;
		const counts: Record<string, number> = {};
		for (const [state, value] of Object.entries(operations)) {
			if (typeof value === "number" && Number.isFinite(value)) counts[state] = value;
		}
		return Object.keys(counts).length > 0 ? counts : null;
	}
	return null;
}

interface Attempt {
	status: number | null;
	body: unknown;
}

/** A response body as JSON, else the last SSE data frame, else null (the docs-smoke framing). */
function lastJsonFrame(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		// Fall through to the SSE framing.
	}
	const frames = text
		.split("\n")
		.filter((line) => line.startsWith("data:"))
		.map((line) => line.slice(5).trim());
	for (const frame of frames.reverse()) {
		try {
			return JSON.parse(frame);
		} catch {
			// Not this frame.
		}
	}
	return null;
}

/** One MCP POST: bearer attached, both media types accepted, bounded, never following a redirect. */
async function call(base: string, token: string, body: unknown, fetchFn: FetchFn, timeoutMs: number): Promise<Attempt> {
	try {
		const res = await fetchFn(`${base}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${token}`,
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
			redirect: "error",
		});
		return { status: res.status, body: lastJsonFrame(await res.text()) };
	} catch {
		return { status: null, body: null };
	}
}

/** The JSON a tools/call reply carries, or null when the reply is not one. */
function toolValue(attempt: Attempt): Record<string, unknown> | null {
	if (attempt.status !== 200) return null;
	const result = recordOf(recordOf(attempt.body)?.result);
	if (result === null || result.isError === true || !Array.isArray(result.content)) return null;
	const text = recordOf(result.content[0])?.text;
	if (typeof text !== "string") return null;
	try {
		return recordOf(JSON.parse(text));
	} catch {
		return null;
	}
}

/** The closed phrase naming why one call produced no reading. */
function failureOf(what: string, attempt: Attempt): string {
	return attempt.status === null ? `${what}: unreachable` : attempt.status !== 200 ? `${what}: http-${attempt.status}` : `${what}: malformed`;
}

/** Probe one tokened surface: fabric state and Anda operations, then one warehouse search per fixed query under its filter, then the kind-filtered probe. */
async function probeSurface(surface: string, token: string, base: string, fetchFn: FetchFn, timeoutMs: number): Promise<SurfaceParity> {
	const errors: string[] = [];
	const hitsByQuery: Record<string, { firstKind: string | null; count: number }> = {};
	for (const query of PARITY_QUERIES) hitsByQuery[query] = { firstKind: null, count: 0 };
	let fabricState: string | null = null;
	let andaOperations: Record<string, number> | null = null;
	let warehouseKindProbe: WarehouseKindProbe | null = null;
	let nextId = 1;
	const callTool = async (name: string, args: { [key: string]: unknown }) => {
		// A stateless door drops this notification; a sessionful one needs it. Ignored either way.
		await call(base, token, { jsonrpc: "2.0", method: "notifications/initialized" }, fetchFn, timeoutMs);
		return call(base, token, { jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }, fetchFn, timeoutMs);
	};
	const init = await call(
		base,
		token,
		{ jsonrpc: "2.0", id: nextId++, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "warehouse-parity-eval", version: "1" } } },
		fetchFn,
		timeoutMs,
	);
	if (init.status !== 200) {
		errors.push(failureOf("initialize", init));
		return { surface, fabricState, hitsByQuery, andaOperations, warehouseKindProbe, errors };
	}
	const fabricAttempt = await callTool("fabric_status", {});
	const fabric = toolValue(fabricAttempt);
	if (fabric === null) {
		errors.push(failureOf("fabric_status", fabricAttempt));
	} else {
		const resources = Array.isArray(fabric.resources) ? fabric.resources : [];
		for (const row of resources) {
			const record = recordOf(row);
			if (record?.resource === "databend") {
				fabricState = typeof record.state === "string" ? record.state : null;
				break;
			}
		}
		if (fabricState === null) errors.push("fabric_status: no-databend-row");
		andaOperations = andaOperationsFromFabric(fabric);
	}
	for (const query of PARITY_QUERIES) {
		const attempt = await callTool("warehouse_search", { query, surface });
		const value = toolValue(attempt);
		const hits = value !== null && Array.isArray(value.hits) ? value.hits : null;
		if (hits === null) {
			errors.push(failureOf(`warehouse_search(${query})`, attempt));
			continue;
		}
		const firstKind = recordOf(hits[0])?.kind;
		hitsByQuery[query] = { firstKind: typeof firstKind === "string" ? firstKind : null, count: hits.length };
	}
	const kindAttempt = await callTool("warehouse_search", { query: KIND_PROBE.query, surface, kind: KIND_PROBE.kind });
	const kindValue = toolValue(kindAttempt);
	const kindHits = kindValue !== null && Array.isArray(kindValue.hits) ? kindValue.hits : null;
	if (kindHits === null) {
		errors.push(failureOf(`warehouse_search(${KIND_PROBE.query},kind=${KIND_PROBE.kind})`, kindAttempt));
	} else {
		const firstKind = recordOf(kindHits[0])?.kind;
		warehouseKindProbe = { query: KIND_PROBE.query, kind: KIND_PROBE.kind, firstKind: typeof firstKind === "string" ? firstKind : null, count: kindHits.length };
	}
	const record: SurfaceParity = { surface, fabricState, hitsByQuery, andaOperations, warehouseKindProbe };
	if (errors.length > 0) record.errors = errors;
	return record;
}

/** Everything one parity run injects: the transport, its bound, and the clock. */
export interface ParityDeps {
	fetchFn?: FetchFn;
	timeoutMs?: number;
	now?: () => Date;
}

/**
 * Read every surface's parity in order. A surface with no token variable is skipped with the
 * reason named; a tokened surface that does not answer records its failures and the run carries on.
 */
export async function evaluateSurfaces(surfaces: readonly string[], base: string, env: Record<string, string | undefined>, deps: ParityDeps = {}): Promise<SurfaceParity[]> {
	const fetchFn: FetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
	const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
	const out: SurfaceParity[] = [];
	for (const surface of surfaces) {
		const tokenEnv = tokenEnvForSurface(surface);
		const token = env[tokenEnv]?.trim();
		if (!token) {
			out.push({ surface, skipped: true, reason: "missing-token-env", tokenEnv });
			continue;
		}
		out.push(await probeSurface(surface, token, base, fetchFn, timeoutMs));
	}
	return out;
}

/** The one JSON object a parity run prints. */
export interface ParityReport {
	generatedAt: string;
	queries: readonly string[];
	surfaces: SurfaceParity[];
	summary: {
		total: number;
		probed: number;
		skipped: number;
		/** True when a probed surface's Databend fabric row read unavailable. Evidence, not a gate. */
		databendUnreachable: boolean;
	};
}

/** Run the parity eval over named surfaces and shape its one report object. */
export async function runParity(surfaces: readonly string[], base: string, env: Record<string, string | undefined>, deps: ParityDeps = {}): Promise<ParityReport> {
	const records = await evaluateSurfaces(surfaces, base, env, deps);
	const probed = records.filter((record) => record.skipped !== true);
	return {
		generatedAt: (deps.now ?? (() => new Date()))().toISOString(),
		queries: PARITY_QUERIES,
		surfaces: records,
		summary: {
			total: records.length,
			probed: probed.length,
			skipped: records.length - probed.length,
			databendUnreachable: probed.some((record) => record.fabricState === "unavailable"),
		},
	};
}

/** `--clients <path>` or the manifest at this script's repo root. Anything else is a usage error. */
export function parseArgs(argv: readonly string[]): { clientsPath: string } | { error: string } {
	let clientsPath = join(import.meta.dir, "..", CLIENTS_RELATIVE);
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg !== "--clients") return { error: `unknown argument ${arg ?? ""}; usage: warehouse-parity-eval [--clients <path>]` };
		const value = argv[i + 1];
		if (value === undefined || value.startsWith("--")) return { error: "--clients needs a path; usage: warehouse-parity-eval [--clients <path>]" };
		clientsPath = value;
		i += 1;
	}
	return { clientsPath };
}

/** Run the eval and print its one JSON object. Returns 0 on every completed run; 2 on usage or an unreadable manifest. */
export async function main(
	argv: readonly string[],
	env: Record<string, string | undefined> = process.env,
	deps: ParityDeps & { readText?: (path: string) => string | null; stdout?: (text: string) => void; stderr?: (text: string) => void } = {},
): Promise<number> {
	const err = deps.stderr ?? ((text: string) => process.stderr.write(text));
	const parsed = parseArgs(argv);
	if ("error" in parsed) {
		err(`${parsed.error}\n`);
		return 2;
	}
	let text: string | null;
	try {
		text = (deps.readText ?? ((path: string) => readFileSync(path, "utf8")))(parsed.clientsPath);
	} catch {
		text = null;
	}
	if (text === null) {
		err("warehouse-parity-eval: the clients manifest cannot be read\n");
		return 2;
	}
	let clients: unknown;
	try {
		clients = JSON.parse(text);
	} catch {
		err("warehouse-parity-eval: the clients manifest is not JSON\n");
		return 2;
	}
	const base = (env.SUBSTRATE_URL?.trim() || "http://127.0.0.1:7410").replace(/\/+$/, "");
	const report = await runParity(surfacesFromClients(clients), base, env, deps);
	(deps.stdout ?? ((chunk: string) => process.stdout.write(chunk)))(`${JSON.stringify(report, null, 2)}\n`);
	return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));