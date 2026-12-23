/**
 * The Qdrant vector plane (v1.18 phase 119, NF1): a dense (and optional sparse) vector index for episodic recall,
 * clustering and drift. It is derived and rebuildable from Postgres memory entries and TEI embeddings; it is never a
 * system of record and holds no data Postgres does not.
 *
 * Off (`SUBSTRATE_QDRANT` unset or `off`) opens nothing and sends nothing.
 */
import { FakeGate, PlaneArgumentError, PlaneCore, type FakePortHooks, type PlaneBreakerSettings, type PlaneCallObserver, type PlaneCallResult, type PlaneMode, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

/** The hard ceiling on one HTTP request. Above any plane deadline or poll timeout; it only bounds a hung connection. */
const HTTP_ABORT_MS = 30_000;

export type QdrantMode = PlaneMode;
export const parseQdrantMode = (raw: string | undefined): QdrantMode => parsePlaneMode("SUBSTRATE_QDRANT", raw);

export const QDRANT_MAX_SEARCH_LIMIT = 200;
export const QDRANT_MAX_UPSERT_BATCH = 256;

/** An argument the plane can never send: empty ids, a zero-size vector, a limit outside 1..200. Thrown before any mode check. */
export class QdrantArgumentError extends PlaneArgumentError {
	constructor(message: string) {
		super(message);
		this.name = "QdrantArgumentError";
	}
}

export interface CollectionSpec {
	name: string;
	/** Dense vector size. */
	size: number;
	distance: "Cosine" | "Dot" | "Euclid";
	/** Bumped when the payload or vector contract changes; carried in collection metadata. */
	schemaVersion: number;
	/** Payload fields to index, with their Qdrant schema type. */
	payloadIndexes: readonly { field: string; type: "keyword" | "integer" | "datetime" }[];
}

/** What the port reports about an existing collection. */
export interface CollectionInfo {
	size: number;
	distance: string;
	schemaVersion: number | null;
	points: number;
}

export interface VectorPoint {
	id: string;
	vector: readonly number[];
	payload: Readonly<Record<string, string | number | boolean | null>>;
}

export interface SearchRequest {
	vector: readonly number[];
	/** Equality filters on indexed payload fields. */
	filter?: Readonly<Record<string, string | number | boolean>>;
	limit: number;
}

export interface SearchHit {
	id: string;
	score: number;
	payload: Readonly<Record<string, string | number | boolean | null>>;
}

/** The Qdrant surface the plane needs. The live REST adapter and the in-memory fake both implement it. */
export interface QdrantPort {
	/** Returns the collection's info, or null when it does not exist. */
	getCollection(name: string): Promise<CollectionInfo | null>;
	createCollection(spec: CollectionSpec): Promise<void>;
	upsert(collection: string, points: readonly VectorPoint[]): Promise<void>;
	search(collection: string, request: SearchRequest): Promise<SearchHit[]>;
	/** Points whose payload matches the filter, ids only; used to ask "is this content already here". */
	scrollIds(collection: string, filter: Readonly<Record<string, string | number | boolean>>, limit: number): Promise<string[]>;
	deletePoints(collection: string, ids: readonly string[]): Promise<void>;
	probe(): Promise<void>;
	close(): Promise<void>;
}

export interface QdrantPlaneOptions {
	mode: QdrantMode;
	port: QdrantPort;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	now?: (() => number) | undefined;
	observe?: PlaneCallObserver | undefined;
}

export class QdrantPlane extends PlaneCore {
	private readonly port: QdrantPort;

	constructor(options: QdrantPlaneOptions) {
		super({ name: "qdrant", mode: options.mode, probePort: () => options.port.probe(), closePort: () => options.port.close(), deadlineMs: options.deadlineMs, breaker: options.breaker, now: options.now, observe: options.observe });
		this.port = options.port;
	}

	async getCollection(name: string): Promise<PlaneCallResult<CollectionInfo | null>> {
		return this.run(() => this.port.getCollection(name), undefined, "collection.get");
	}

	async createCollection(spec: CollectionSpec): Promise<PlaneCallResult<void>> {
		if (!(spec.size > 0) || !Number.isInteger(spec.size)) throw new QdrantArgumentError("Qdrant vector size must be a positive integer");
		if (!/^[a-z][a-z0-9_]{0,127}$/.test(spec.name)) throw new QdrantArgumentError("Qdrant collection name must match ^[a-z][a-z0-9_]{0,127}$");
		return this.run(() => this.port.createCollection(spec), undefined, "collection.create");
	}

	async upsert(collection: string, points: readonly VectorPoint[]): Promise<PlaneCallResult<number>> {
		if (points.length === 0 || points.length > QDRANT_MAX_UPSERT_BATCH) throw new QdrantArgumentError(`Qdrant upsert batch must hold 1..${QDRANT_MAX_UPSERT_BATCH} points`);
		for (const p of points) {
			if (p.id === "" || p.vector.length === 0) throw new QdrantArgumentError("Qdrant point needs a non-empty id and a non-empty vector");
		}
		return this.run(async () => {
			await this.port.upsert(collection, points);
			return points.length;
		}, undefined, "points.upsert");
	}

	async search(collection: string, request: SearchRequest): Promise<PlaneCallResult<SearchHit[]>> {
		if (request.vector.length === 0) throw new QdrantArgumentError("Qdrant search vector must be non-empty");
		if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > QDRANT_MAX_SEARCH_LIMIT) throw new QdrantArgumentError(`Qdrant search limit must be an integer from 1 to ${QDRANT_MAX_SEARCH_LIMIT}`);
		return this.run(() => this.port.search(collection, request), undefined, "points.search");
	}

	/** Ids of points whose payload matches the equality filter (capped at `limit`, 1..1000). */
	async findIds(collection: string, filter: Readonly<Record<string, string | number | boolean>>, limit = 1): Promise<PlaneCallResult<string[]>> {
		if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new QdrantArgumentError("Qdrant scroll limit must be an integer from 1 to 1000");
		return this.run(() => this.port.scrollIds(collection, filter, limit), undefined, "points.scroll");
	}

	async deletePoints(collection: string, ids: readonly string[]): Promise<PlaneCallResult<number>> {
		if (ids.length === 0) throw new QdrantArgumentError("Qdrant delete needs at least one id");
		return this.run(async () => {
			await this.port.deletePoints(collection, ids);
			return ids.length;
		}, undefined, "points.delete");
	}
}

export interface FakeQdrantPort extends QdrantPort, FakePortHooks {
	readonly collections: Map<string, { spec: CollectionSpec; points: Map<string, VectorPoint> }>;
}

function cosine(a: readonly number[], b: readonly number[]): number {
	let dot = 0;
	let na = 0;
	let nb = 0;
	for (let i = 0; i < a.length; i++) {
		dot += (a[i] ?? 0) * (b[i] ?? 0);
		na += (a[i] ?? 0) ** 2;
		nb += (b[i] ?? 0) ** 2;
	}
	return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

const matches = (payload: VectorPoint["payload"], filter: Readonly<Record<string, string | number | boolean>> | undefined): boolean =>
	filter === undefined || Object.entries(filter).every(([k, v]) => payload[k] === v);

export function createFakeQdrantPort(): FakeQdrantPort {
	const gate = new FakeGate();
	const fake: FakeQdrantPort = {
		collections: new Map(),
		failNext: (n) => gate.failNext(n),
		hangNext: () => gate.hangNext(),
		get calls() {
			return gate.calls;
		},
		async getCollection(name) {
			await gate.gate();
			const c = fake.collections.get(name);
			return c === undefined ? null : { size: c.spec.size, distance: c.spec.distance, schemaVersion: c.spec.schemaVersion, points: c.points.size };
		},
		async createCollection(spec) {
			await gate.gate();
			if (!fake.collections.has(spec.name)) fake.collections.set(spec.name, { spec, points: new Map() });
		},
		async upsert(collection, points) {
			await gate.gate();
			const c = fake.collections.get(collection);
			if (c === undefined) throw new Error("no such collection");
			// Qdrant answers with an error too, though it may already have stored the batch's good points; the retry overwrites them by id.
			if (points.some((p) => p.vector.length !== c.spec.size)) throw new Error("vector dimension mismatch");
			for (const p of points) c.points.set(p.id, p);
		},
		async search(collection, request) {
			await gate.gate();
			const c = fake.collections.get(collection);
			if (c === undefined) throw new Error("no such collection");
			if (request.vector.length !== c.spec.size) throw new Error("vector dimension mismatch");
			return [...c.points.values()]
				.filter((p) => matches(p.payload, request.filter))
				.map((p) => ({ id: p.id, score: cosine(p.vector, request.vector), payload: p.payload }))
				.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
				.slice(0, request.limit);
		},
		async scrollIds(collection, filter, limit) {
			await gate.gate();
			const c = fake.collections.get(collection);
			if (c === undefined) return [];
			return [...c.points.values()].filter((p) => matches(p.payload, filter)).slice(0, limit).map((p) => p.id);
		},
		async deletePoints(collection, ids) {
			await gate.gate();
			const c = fake.collections.get(collection);
			if (c === undefined) throw new Error("no such collection");
			for (const id of ids) c.points.delete(id);
		},
		probe: () => gate.gate(),
		close: async () => {},
	};
	return fake;
}

const toFilter = (filter: Readonly<Record<string, string | number | boolean>> | undefined) =>
	filter === undefined || Object.keys(filter).length === 0 ? undefined : { must: Object.entries(filter).map(([key, value]) => ({ key, match: { value } })) };

/** The live adapter over Qdrant REST. The API key travels in the `api-key` header only and is never logged. */
export function createQdrantPort(url: string, apiKey: string | undefined, fetchImpl: typeof fetch = fetch): QdrantPort {
	/** Every request is aborted after the hard ceiling, so a hung server never leaves a socket open past the plane deadline's bookkeeping. */
	const http = (target: string, init: RequestInit = {}): Promise<Response> => fetchImpl(target, { ...init, signal: AbortSignal.timeout(HTTP_ABORT_MS) });
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (apiKey !== undefined && apiKey !== "") headers["api-key"] = apiKey;
	const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
		const response = await http(`${url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
		const text = await response.text();
		return { status: response.status, json: text === "" ? null : (JSON.parse(text) as unknown) };
	};
	const must = async (r: Promise<{ status: number; json: unknown }>) => {
		const out = await r;
		if (out.status < 200 || out.status >= 300) throw new Error(`qdrant http ${out.status}`);
		return (out.json as { result?: unknown } | null)?.result;
	};
	return {
		async getCollection(name) {
			const r = await call("GET", `/collections/${encodeURIComponent(name)}`);
			if (r.status === 404) return null;
			if (r.status < 200 || r.status >= 300) throw new Error(`qdrant http ${r.status}`);
			const result = (r.json as { result?: { points_count?: number; config?: { params?: { vectors?: { size?: number; distance?: string | undefined} }; metadata?: { schema_version?: number } } } }).result;
			const v = result?.config?.params?.vectors;
			return { size: v?.size ?? 0, distance: v?.distance ?? "", schemaVersion: result?.config?.metadata?.schema_version ?? null, points: result?.points_count ?? 0 };
		},
		async createCollection(spec) {
			await must(call("PUT", `/collections/${encodeURIComponent(spec.name)}`, { vectors: { size: spec.size, distance: spec.distance }, metadata: { schema_version: spec.schemaVersion } }));
			for (const idx of spec.payloadIndexes) {
				await must(call("PUT", `/collections/${encodeURIComponent(spec.name)}/index`, { field_name: idx.field, field_schema: idx.type }));
			}
		},
		async upsert(collection, points) {
			await must(call("PUT", `/collections/${encodeURIComponent(collection)}/points?wait=true`, { points: points.map((p) => ({ id: p.id, vector: p.vector, payload: p.payload })) }));
		},
		async search(collection, request) {
			const result = (await must(call("POST", `/collections/${encodeURIComponent(collection)}/points/search`, { vector: request.vector, limit: request.limit, with_payload: true, filter: toFilter(request.filter) }))) as { id: string | number; score: number; payload?: SearchHit["payload"] }[];
			return result.map((h) => ({ id: String(h.id), score: h.score, payload: h.payload ?? {} }));
		},
		async scrollIds(collection, filter, limit) {
			const r = await call("POST", `/collections/${encodeURIComponent(collection)}/points/scroll`, { limit, with_payload: false, with_vector: false, filter: toFilter(filter) });
			if (r.status === 404) return [];
			if (r.status < 200 || r.status >= 300) throw new Error(`qdrant http ${r.status}`);
			const result = (r.json as { result?: unknown } | null)?.result as { points: { id: string | number }[] };
			return result.points.map((p) => String(p.id));
		},
		async deletePoints(collection, ids) {
			await must(call("POST", `/collections/${encodeURIComponent(collection)}/points/delete?wait=true`, { points: ids }));
		},
		async probe() {
			const r = await call("GET", "/healthz");
			if (r.status < 200 || r.status >= 300) throw new Error(`qdrant http ${r.status}`);
		},
		async close() {},
	};
}

/** Builds the plane from flag values. Returns null when off: nothing is constructed and nothing is opened. */
export async function startQdrantPlane(options: { mode: QdrantMode; url: string | undefined; apiKey?: string | undefined; fetchImpl?: typeof fetch | undefined; deadlineMs?: number | undefined; observe?: PlaneCallObserver | undefined }): Promise<QdrantPlane | null> {
	if (options.mode === "off") return null;
	const url = parsePlaneUrl("SUBSTRATE_QDRANT_URL", options.url);
	return new QdrantPlane({ mode: options.mode, port: createQdrantPort(url, options.apiKey, options.fetchImpl), deadlineMs: options.deadlineMs, observe: options.observe });
}
