/**
 * Recall intelligence on the vector plane (v1.18 phase 120, NF10-NF15). Pure functions and two small bounded stores; no I/O.
 * The service wires them behind default-off flags; off is byte-identical to v1.17.
 *
 * - NF10 {@link fuseRrf}: reciprocal-rank fusion of the index answer and the vector answer.
 * - NF11 {@link rerankHits}: utility-aware rerank (MF6 feedback utility, optional recency prior).
 * - NF12 {@link expandQuery}: query expansion from the Nexus concept neighborhood (capped, sanitized).
 * - NF13 {@link SemanticRecallCache}: near-identical query cache keyed by an LSH bucket, verified by cosine, expired by generation.
 * - NF14 {@link NegativeRecallMemory}: remembers "nothing found" per normalized query to skip a repeat fan-out.
 * - NF15 {@link explainOrder}: per-source contribution and rank-change attribution that sums to the served order.
 */
import { normalizeRecallText } from "./anda/wiring.ts";
import { type PlaneMode, parsePlaneMode } from "./planes/plane-kit.ts";

// ---------------------------------------------------------------------------------------------------------------------
// Settings

export interface RecallEnhanceSettings {
	/** `SUBSTRATE_RECALL_HYBRID`: off, shadow (compute and count, serve nothing new) or enforce (vector hits join the answer). */
	hybrid: PlaneMode;
	/** `SUBSTRATE_RECALL_RERANK=on`: served derived hits are reordered by utility. */
	rerank: boolean;
	/** `SUBSTRATE_RECALL_EXPAND=on`: the vector leg's query is expanded from the Nexus neighborhood. */
	expand: boolean;
	/** `SUBSTRATE_RECALL_SEMANTIC_CACHE=on`: near-identical queries are answered from a bounded cache. */
	semanticCache: boolean;
	/** `SUBSTRATE_RECALL_NEGATIVE=on`: a repeat of a query that found nothing skips the fan-out. */
	negative: boolean;
	/** `SUBSTRATE_RECALL_EXPLAIN=on`: the reply carries the explain trace. */
	explain: boolean;
}

const on = (raw: string | undefined): boolean => (raw?.trim().toLowerCase() ?? "") === "on";

/** Throws `PlaneConfigError` naming `SUBSTRATE_RECALL_HYBRID` for a bad mode. Every toggle defaults off. */
export function loadRecallEnhanceSettings(env: Record<string, string | undefined>): RecallEnhanceSettings {
	return {
		hybrid: parsePlaneMode("SUBSTRATE_RECALL_HYBRID", env.SUBSTRATE_RECALL_HYBRID),
		rerank: on(env.SUBSTRATE_RECALL_RERANK),
		expand: on(env.SUBSTRATE_RECALL_EXPAND),
		semanticCache: on(env.SUBSTRATE_RECALL_SEMANTIC_CACHE),
		negative: on(env.SUBSTRATE_RECALL_NEGATIVE),
		explain: on(env.SUBSTRATE_RECALL_EXPLAIN),
	};
}

export const anyRecallEnhance = (s: RecallEnhanceSettings): boolean => s.hybrid !== "off" || s.rerank || s.expand || s.semanticCache || s.negative || s.explain;

// ---------------------------------------------------------------------------------------------------------------------
// NF10 fusion

/** One candidate in the shared shape fusion, rerank and explain work on. */
export interface RankedHit {
	/** Stable identity: the memory entry id when there is one, else the normalized text. */
	key: string;
	text: string;
	/** The list it came from: `index`, `vector`. */
	source: string;
	/** The source's own score; comparable only within its list. */
	score: number;
	kind?: string | undefined;
	/** ISO instant the memory was created. */
	createdAt?: string | undefined;
}

export interface FusedHit extends RankedHit {
	/** Sum over lists of `weight / (k + rank)`; rank is 1-based. */
	fused: number;
	/** The 1-based rank in each list that held the hit. */
	ranks: Readonly<Record<string, number>>;
	/** Every source that held the hit. */
	sources: readonly string[];
}

export const RRF_K = 60;

export interface RankedList {
	name: string;
	hits: readonly RankedHit[];
	weight?: number | undefined;
}

/**
 * Reciprocal-rank fusion. Two hits are the same when they share a key, or when hits from different lists share the same
 * normalized text; same-list hits with the same normalized text stay distinct identities so no entry is dropped. Order is fused score
 * descending, then best (lowest) single-list rank, then key ascending: total, so equal inputs give equal outputs.
 */
export function fuseRrf(lists: readonly RankedList[], options: { k?: number | undefined; limit?: number | undefined } = {}): FusedHit[] {
	const k = options.k ?? RRF_K;
	const byIdentity = new Map<string, FusedHit>();
	const aliases = new Map<string, string>();
	for (const list of lists) {
		const weight = list.weight ?? 1;
		list.hits.forEach((hit, index) => {
			const textKey = `t:${normalizeRecallText(hit.text)}`;
			const idKey = `k:${hit.key}`;
			const byKey = aliases.get(idKey);
			const byText = aliases.get(textKey);
			let identity: string;
			if (byKey !== undefined) {
				identity = byKey;
			} else if (byText !== undefined) {
				const existing = byIdentity.get(byText);
				identity = existing !== undefined && existing.ranks[list.name] === undefined ? byText : idKey;
			} else {
				identity = idKey;
			}
			aliases.set(idKey, identity);
			if (!aliases.has(textKey)) aliases.set(textKey, identity);
			const rank = index + 1;
			const contribution = weight / (k + rank);
			const existing = byIdentity.get(identity);
			if (existing === undefined) {
				byIdentity.set(identity, { ...hit, fused: contribution, ranks: { [list.name]: rank }, sources: [list.name] });
			} else if (existing.ranks[list.name] === undefined) {
				byIdentity.set(identity, { ...existing, fused: existing.fused + contribution, ranks: { ...existing.ranks, [list.name]: rank }, sources: [...existing.sources, list.name], kind: existing.kind ?? hit.kind, createdAt: existing.createdAt ?? hit.createdAt });
			}
		});
	}
	const best = (h: FusedHit): number => Math.min(...Object.values(h.ranks));
	const sorted = [...byIdentity.values()].sort((a, b) => b.fused - a.fused || best(a) - best(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	return options.limit === undefined ? sorted : sorted.slice(0, Math.max(0, options.limit));
}

// ---------------------------------------------------------------------------------------------------------------------
// NF11 rerank

export interface RerankOptions {
	/** The hit's utility in (0, 1) from MF6 feedback, or null when there is no feedback for it. */
	utility(hit: FusedHit): number | null;
	/** How hard utility moves a score: factor `1 + utilityWeight * (u - 0.5)`. 0 disables. Default 0.5. */
	utilityWeight?: number | undefined;
	/** Recency prior: factor `1 + recencyWeight * 2^(-age/halfLife)`. 0 (the default) disables. */
	recencyWeight?: number | undefined;
	recencyHalfLifeS?: number | undefined;
	nowMs: number;
}

export interface RerankedHit extends FusedHit {
	/** The score the order follows. With no utility and no recency this equals `fused`. */
	reranked: number;
}

/**
 * Reorders fused hits by utility and recency. A hit with no feedback keeps a neutral utility (0.5), so with no feedback at all and
 * no recency weight the order is the fused order, unchanged. Ties keep the input order (stable).
 */
export function rerankHits(hits: readonly FusedHit[], options: RerankOptions): RerankedHit[] {
	const uw = options.utilityWeight ?? 0.5;
	const rw = options.recencyWeight ?? 0;
	const halfLifeMs = (options.recencyHalfLifeS ?? 30 * 86_400) * 1000;
	const scored = hits.map((hit, index) => {
		const u = options.utility(hit);
		const utilityFactor = 1 + uw * ((u ?? 0.5) - 0.5);
		let recencyFactor = 1;
		if (rw > 0 && hit.createdAt !== undefined) {
			const created = Date.parse(hit.createdAt);
			if (Number.isFinite(created)) recencyFactor = 1 + rw * 2 ** (-Math.max(0, options.nowMs - created) / halfLifeMs);
		}
		return { hit: { ...hit, reranked: hit.fused * utilityFactor * recencyFactor }, index };
	});
	scored.sort((a, b) => b.hit.reranked - a.hit.reranked || a.index - b.index);
	return scored.map((s) => s.hit);
}

// ---------------------------------------------------------------------------------------------------------------------
// NF12 expansion

export const EXPAND_MAX_TERMS = 3;
export const EXPAND_MAX_TERM_CHARS = 40;
export const EXPAND_MAX_QUERY_CHARS = 240;

const CONTROL = /\p{Cc}/gu;

/**
 * Appends up to `cap` Nexus concept names to the query. Terms are sanitized (control characters removed, whitespace collapsed,
 * cut to 40 characters), skipped when the query already contains them (case-insensitive), and dropped entirely if the result
 * would pass 240 characters. With no concepts the query is returned unchanged.
 */
export function expandQuery(query: string, concepts: readonly string[], options: { cap?: number | undefined } = {}): { query: string; added: string[] } {
	const cap = Math.max(0, Math.min(options.cap ?? EXPAND_MAX_TERMS, EXPAND_MAX_TERMS));
	const lower = query.toLowerCase();
	const added: string[] = [];
	for (const concept of concepts) {
		if (added.length >= cap) break;
		const term = concept.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, EXPAND_MAX_TERM_CHARS);
		if (term === "" || lower.includes(term.toLowerCase()) || added.some((a) => a.toLowerCase() === term.toLowerCase())) continue;
		added.push(term);
	}
	if (added.length === 0) return { query, added: [] };
	const expanded = `${query} ${added.join(" ")}`;
	return expanded.length > EXPAND_MAX_QUERY_CHARS ? { query, added: [] } : { query: expanded, added };
}

// ---------------------------------------------------------------------------------------------------------------------
// NF13 semantic cache

/** xorshift32, so the hyperplanes are the same on every run and every host. */
function* xorshift(seed: number): Generator<number, never, unknown> {
	let x = seed >>> 0 || 0x9e3779b9;
	for (;;) {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		yield x / 0xffffffff - 0.5;
	}
}

/** The sign-random-projection bucket of a vector: `bits` hyperplanes derived from a fixed seed, rendered as hex. */
export function lshBucket(vector: readonly number[], bits = 16): string {
	const gen = xorshift(0x5eed1234);
	let out = 0;
	for (let b = 0; b < bits; b++) {
		let dot = 0;
		for (let i = 0; i < vector.length; i++) dot += (vector[i] ?? 0) * (gen.next().value as number);
		if (dot >= 0) out |= 1 << b;
	}
	return (out >>> 0).toString(16).padStart(Math.ceil(bits / 4), "0");
}

export function cosine(a: readonly number[], b: readonly number[]): number {
	if (a.length !== b.length || a.length === 0) return 0;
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

export interface SemanticCacheOptions {
	capacity?: number | undefined;
	ttlMs?: number | undefined;
	/** A bucket match is only a candidate; the cosine against the stored vector must reach this. Default 0.985. */
	minCosine?: number | undefined;
}

/**
 * A bounded LRU for near-identical queries. The bucket is an index, never the answer: a hit needs the same namespace (the caller's
 * surface, scope, limit and every other part of the exact cache key), the same generation, an unexpired entry, and a cosine at or above
 * the minimum against the stored query vector. A generation bump (any memory write) misses everything cached before it.
 */
export class SemanticRecallCache<T> {
	private readonly entries = new Map<string, { vector: readonly number[]; value: T; storedMs: number; generation: string }>();
	private readonly capacity: number;
	private readonly ttlMs: number;
	private readonly minCosine: number;

	constructor(options: SemanticCacheOptions = {}) {
		this.capacity = Math.max(1, options.capacity ?? 256);
		this.ttlMs = options.ttlMs ?? 300_000;
		this.minCosine = options.minCosine ?? 0.985;
	}

	private key(namespace: string, vector: readonly number[]): string {
		return `${namespace}\u0000${lshBucket(vector)}`;
	}

	get(namespace: string, vector: readonly number[], generation: string, nowMs: number): T | null {
		const key = this.key(namespace, vector);
		const entry = this.entries.get(key);
		if (entry === undefined) return null;
		if (entry.generation !== generation || nowMs - entry.storedMs > this.ttlMs) {
			this.entries.delete(key);
			return null;
		}
		if (cosine(entry.vector, vector) < this.minCosine) return null;
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.value;
	}

	set(namespace: string, vector: readonly number[], generation: string, value: T, nowMs: number): void {
		const key = this.key(namespace, vector);
		this.entries.delete(key);
		this.entries.set(key, { vector, value, storedMs: nowMs, generation });
		while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value as string);
	}

	get size(): number {
		return this.entries.size;
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// NF14 negative memory

/** The key part of a query: lowercased, punctuation to spaces, whitespace collapsed. Two spellings of one question share it. */
export function normalizeQuery(query: string): string {
	return query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** A bounded memory of queries that found nothing, expired by TTL and by generation (any memory write). */
export class NegativeRecallMemory {
	private readonly misses = new Map<string, { storedMs: number; generation: string }>();
	private readonly capacity: number;
	private readonly ttlMs: number;

	constructor(options: { capacity?: number | undefined; ttlMs?: number | undefined } = {}) {
		this.capacity = Math.max(1, options.capacity ?? 512);
		this.ttlMs = options.ttlMs ?? 120_000;
	}

	private key(namespace: string, query: string): string {
		return `${namespace}\u0000${normalizeQuery(query)}`;
	}

	remember(namespace: string, query: string, generation: string, nowMs: number): void {
		if (normalizeQuery(query) === "") return;
		const key = this.key(namespace, query);
		this.misses.delete(key);
		this.misses.set(key, { storedMs: nowMs, generation });
		while (this.misses.size > this.capacity) this.misses.delete(this.misses.keys().next().value as string);
	}

	has(namespace: string, query: string, generation: string, nowMs: number): boolean {
		const key = this.key(namespace, query);
		const miss = this.misses.get(key);
		if (miss === undefined) return false;
		if (miss.generation !== generation || nowMs - miss.storedMs > this.ttlMs) {
			this.misses.delete(key);
			return false;
		}
		return true;
	}

	get size(): number {
		return this.misses.size;
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// NF15 explain

export interface ExplainRow {
	key: string;
	/** 1-based position in the served order. */
	position: number;
	contributions: { source: string; rank: number; rrf: number }[];
	/** Sum of the contributions: equals the hit's fused score. */
	fused: number;
	/** The rerank score; equal to `fused` when rerank did not run. */
	final: number;
	/** Position in the fused order minus position in the served order: positive means the hit moved up. */
	moved: number;
}

export interface ExplainTrace {
	rows: ExplainRow[];
	/** The served order, by key. */
	order: string[];
}

/** Attributes the served order. `weights` and `k` must be the ones the fusion used. */
export function explainOrder(fused: readonly FusedHit[], served: readonly (FusedHit | RerankedHit)[], options: { k?: number | undefined; weights?: Readonly<Record<string, number>> | undefined } = {}): ExplainTrace {
	const k = options.k ?? RRF_K;
	const fusedPosition = new Map(fused.map((h, i) => [h.key, i + 1]));
	const rows = served.map((hit, i): ExplainRow => {
		const contributions = Object.entries(hit.ranks).map(([source, rank]) => ({ source, rank, rrf: (options.weights?.[source] ?? 1) / (k + rank) }));
		const total = contributions.reduce((sum, c) => sum + c.rrf, 0);
		return { key: hit.key, position: i + 1, contributions, fused: total, final: "reranked" in hit ? hit.reranked : total, moved: (fusedPosition.get(hit.key) ?? i + 1) - (i + 1) };
	});
	return { rows, order: rows.map((r) => r.key) };
}
