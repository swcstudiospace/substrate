#!/usr/bin/env bun
/**
 * Warehouse parity eval (F9): for every surface named in `infra/identity/clients.json`, one MCP
 * session over `/mcp` (`initialize`, then `tools/call`, the docs-smoke transport) reads
 * `fabric_status` and runs `warehouse_search` for each fixed query with that surface's filter,
 * recording `{surface, fabricState, hitsByQuery}` — the Databend row's state and, per query, the
 * first hit's kind and the hit count — plus, per surface, the Anda nexus row's counted
 * `detail.operations` (or null) and one kind-filtered probe (a `kind=memory` search, or null).
 * Plus three v3 probes per probed surface, all backward additions (skipped surfaces unchanged): WH-4
 * `warehouseReconciliation` (`warehouse_status` per-table totals vs sampled per-kind `warehouse_search`
 * counts), NX-3 `andaHindsightAgreement` and NX-8 `andaLightragOverlap` (the anda leg's hits vs the
 * hindsight / LightRAG legs' hits for the same query, identities capped — see the helpers below).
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
/** Cap on identities taken from one overlap leg's hits; the anda leg's `memory_search` limit matches it. */
export const OVERLAP_CAP = 5;
/** LightRAG probe mode: the plane's default (`DEFAULT_QUERY_MODE` in planes/lightrag.ts). The script
 * copies the value — standalone scripts do not import the server plane. */
export const LIGHTRAG_PROBE_MODE = "hybrid";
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
	/** WH-4 reconciliation: `warehouse_status` presence, sampled per-kind search counts (null per kind when unread) and the comparable-pair verdict (null when no pair compares). Always present on a probed surface. */
	warehouseReconciliation?: WarehouseReconciliation;
	/** NX-3: anda vs hindsight hit counts and identity overlap for the probe query, or null when either leg produced no reading. */
	andaHindsightAgreement?: AndaHindsightAgreement | null;
	/** NX-8: anda vs LightRAG hit counts and identity overlap for the probe query, or null when either leg produced no reading. */
	andaLightragOverlap?: AndaLightragOverlap | null;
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

/** WH-4 reconciliation reading: whether a `warehouse_status` reply answered, the sampled per-kind `warehouse_search` counts (null per kind when that search produced no reading), and whether every comparable sampled count is at most its status table total (null when no kind has both numbers). */
export interface WarehouseReconciliation {
	statusPresent: boolean;
	counts: { graph: number | null; memory: number | null; docs: number | null };
	match: boolean | null;
}

/** NX-3 agreement reading: anda and hindsight hit counts (identities within the cap) and their identity overlap. */
export interface AndaHindsightAgreement {
	andaHits: number;
	hindsightHits: number;
	overlap: number;
}

/** NX-8 overlap reading: anda and LightRAG hit counts (identities within the cap) and their identity overlap. */
export interface AndaLightragOverlap {
	andaHits: number;
	lightragHits: number;
	overlap: number;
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

/**
 * One hit's identity for the NX-3/NX-8 overlap probes: its `title` when it carries a non-empty
 * one (LightRAG chunks), else its `id` (memory derived/recall hits), else null. Exact string
 * match thereafter — no normalization, so an overlap is evidence of the same string, never of
 * a fuzzy match. Pure.
 */
export function hitIdentity(hit: unknown): string | null {
	const record = recordOf(hit);
	if (record === null) return null;
	if (typeof record.title === "string" && record.title !== "") return record.title;
	return typeof record.id === "string" && record.id !== "" ? record.id : null;
}

/** The identities of the first `cap` hits that carry one, in reply order. Pure. */
export function hitIdentities(hits: readonly unknown[], cap: number = OVERLAP_CAP): string[] {
	const identities: string[] = [];
	for (const hit of hits.slice(0, cap)) {
		const identity = hitIdentity(hit);
		if (identity !== null) identities.push(identity);
	}
	return identities;
}

/** How many of `other`'s identities appear in `anda`'s identity set, exact string match. */
export function countIdentityOverlap(anda: readonly string[], other: readonly string[]): number {
	const known = new Set(anda);
	return other.filter((identity) => known.has(identity)).length;
}

/** The WH-4 sampled kinds: report label, wire `kind` filter sent to `warehouse_search`, and the
 * `warehouse_status` table the sample compares against (`reconcileWarehouseCounts`). The wire kinds
 * are the plane's closed set (memory/event/resource/doc): the report's `docs` rides wire kind `doc`,
 * and `graph` has no search branch today, so its sampled count is the graph-kind hits in the reply —
 * 0 while no branch exists, counted client-side so the number stays honest either way. */
const RECONCILIATION_SAMPLES = [
	{ label: "graph", wireKind: "graph", table: "wh_graph_nodes" },
	{ label: "memory", wireKind: "memory", table: "wh_memory" },
	{ label: "docs", wireKind: "doc", table: "wh_docs" },
] as const;

/**
 * WH-4 reconciliation semantics, from the actual reply shapes: `warehouse_status` carries per-table
 * totals (`tables: [{table, rows, newestIngestedAt}]`, the coverage reading) and the sampled counts
 * are `warehouse_search` hits for the probe query, counted per wire kind by the caller. Search is
 * capped and ranked (its limit), status is the table total, so equality is NOT expected — `match`
 * is true exactly when every kind with both numbers present satisfies sampledCount at most
 * tableTotal, false when any comparable kind exceeds its total, and null when no kind has both
 * numbers. `statusPresent` is true when a `warehouse_status` reply parsed at all, even if its
 * `tables` carried no usable per-table count. Pure.
 */
export function reconcileWarehouseCounts(status: unknown, sampled: WarehouseReconciliation["counts"]): WarehouseReconciliation {
	const statusPresent = recordOf(status) !== null;
	const totals: { [table: string]: number } = {};
	const tables = recordOf(status)?.tables;
	if (Array.isArray(tables)) {
		for (const row of tables) {
			const record = recordOf(row);
			const table = record?.table;
			const rows = record?.rows;
			if (typeof table === "string" && typeof rows === "number" && Number.isFinite(rows) && rows >= 0) totals[table] = rows;
		}
	}
	const comparable: [number, number][] = [];
	for (const sample of RECONCILIATION_SAMPLES) {
		const count = sampled[sample.label];
		const total = totals[sample.table];
		if (count !== null && total !== undefined) comparable.push([count, total]);
	}
	const match = comparable.length === 0 ? null : comparable.every(([count, total]) => total - count >= 0);
	return { statusPresent, counts: sampled, match };
}

/** The WH-4 reading for a surface whose session never answered: no status, no samples, no verdict. */
function unreadWarehouseReconciliation(): WarehouseReconciliation {
	return { statusPresent: false, counts: { graph: null, memory: null, docs: null }, match: null };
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

/** Probe one tokened surface: fabric state and Anda operations, then one warehouse search per fixed query under its filter, then the kind-filtered probe, then WH-4 reconciliation and the NX-3/NX-8 anda overlap probes. */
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
		return { surface, fabricState, hitsByQuery, andaOperations, warehouseKindProbe, warehouseReconciliation: unreadWarehouseReconciliation(), andaHindsightAgreement: null, andaLightragOverlap: null, errors };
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
	// WH-4: warehouse_status per-table totals vs sampled warehouse_search counts per kind (same probe
	// query as the kind probe; counted client-side per wire kind — see RECONCILIATION_SAMPLES).
	const statusAttempt = await callTool("warehouse_status", {});
	const statusValue = toolValue(statusAttempt);
	if (statusValue === null) errors.push(failureOf("warehouse_status", statusAttempt));
	const sampledCounts: WarehouseReconciliation["counts"] = { graph: null, memory: null, docs: null };
	for (const sample of RECONCILIATION_SAMPLES) {
		const attempt = await callTool("warehouse_search", { query: KIND_PROBE.query, surface, kind: sample.wireKind });
		const value = toolValue(attempt);
		const hits = value !== null && Array.isArray(value.hits) ? value.hits : null;
		if (hits === null) {
			errors.push(failureOf(`warehouse_search(${KIND_PROBE.query},kind=${sample.wireKind})`, attempt));
			continue;
		}
		sampledCounts[sample.label] = hits.filter((hit) => recordOf(hit)?.kind === sample.wireKind).length;
	}
	const warehouseReconciliation = reconcileWarehouseCounts(statusValue, sampledCounts);
	// NX-3/NX-8 shared anda leg: one memory_search for the probe query; the anda hits are the derived
	// hits it serves under bank "anda" (the composed recall hook's extra hits, identity title else id,
	// capped at OVERLAP_CAP). When this leg is unread both overlap readings stay null and only the
	// memory_search failure is named.
	const andaAttempt = await callTool("memory_search", { query: KIND_PROBE.query, limit: OVERLAP_CAP });
	const andaValue = toolValue(andaAttempt);
	const andaDerived = andaValue !== null && Array.isArray(andaValue.derived) ? andaValue.derived : null;
	let andaIdentities: string[] | null = null;
	if (andaDerived === null) {
		errors.push(failureOf(`memory_search(${KIND_PROBE.query})`, andaAttempt));
	} else {
		andaIdentities = hitIdentities(andaDerived.filter((hit) => recordOf(hit)?.bank === "anda"));
	}
	// NX-3: the hindsight leg is memory_recall for the same query; overlap counts its identities
	// present in the anda identity set (exact string match, hitIdentity).
	const hindsightAttempt = await callTool("memory_recall", { query: KIND_PROBE.query });
	const hindsightValue = toolValue(hindsightAttempt);
	const hindsightResults = hindsightValue !== null && Array.isArray(hindsightValue.results) ? hindsightValue.results : null;
	let andaHindsightAgreement: AndaHindsightAgreement | null = null;
	if (hindsightResults === null) {
		errors.push(failureOf(`memory_recall(${KIND_PROBE.query})`, hindsightAttempt));
	} else if (andaIdentities !== null) {
		const hindsightIdentities = hitIdentities(hindsightResults);
		andaHindsightAgreement = { andaHits: andaIdentities.length, hindsightHits: hindsightIdentities.length, overlap: countIdentityOverlap(andaIdentities, hindsightIdentities) };
	}
	// NX-8: the LightRAG leg is docs_lightrag_query for the same query at the plane's default mode;
	// overlap counts its chunk identities (title else id) present in the anda identity set.
	const lightragAttempt = await callTool("docs_lightrag_query", { question: KIND_PROBE.query, mode: LIGHTRAG_PROBE_MODE });
	const lightragValue = toolValue(lightragAttempt);
	const lightragChunks = lightragValue !== null && Array.isArray(lightragValue.chunks) ? lightragValue.chunks : null;
	let andaLightragOverlap: AndaLightragOverlap | null = null;
	if (lightragChunks === null) {
		errors.push(failureOf(`docs_lightrag_query(${KIND_PROBE.query})`, lightragAttempt));
	} else if (andaIdentities !== null) {
		const lightragIdentities = hitIdentities(lightragChunks);
		andaLightragOverlap = { andaHits: andaIdentities.length, lightragHits: lightragIdentities.length, overlap: countIdentityOverlap(andaIdentities, lightragIdentities) };
	}
	const record: SurfaceParity = { surface, fabricState, hitsByQuery, andaOperations, warehouseKindProbe, warehouseReconciliation, andaHindsightAgreement, andaLightragOverlap };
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