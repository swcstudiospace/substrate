/**
 * The runtime behind the recall intelligence flags (v1.18 phase 120). It owns the two bounded stores, the counters, and the three
 * steps the memory search calls: `early` (negative memory, semantic cache, the query vector), `finish` (hybrid fusion, rerank,
 * explain) and `remember` (fill the caches). Every step is fail-open: a fault returns the caller's own answer, never an error.
 *
 * With `SUBSTRATE_RECALL_HYBRID` off and every toggle off nothing here runs (the service builds no runtime).
 */
import { skippedForOutage } from "./dataplane-router.ts";
import { createHash } from "node:crypto";
import { grantedToCaller } from "./memory-policy.ts";
import type { QdrantPlane } from "./planes/qdrant.ts";
import { collectionNameForBank } from "./vector-collections.ts";
import type { MemoryEntry, MemoryReadOptions } from "./types.ts";
import { MEMORY_KINDS } from "./types.ts";
import type { MergedMemoryResults } from "./memory-search.ts";
import {
	type ExplainTrace,
	type FusedHit,
	NegativeRecallMemory,
	type RankedHit,
	type RecallEnhanceSettings,
	RRF_K,
	SemanticRecallCache,
	expandQuery,
	explainOrder,
	fuseRrf,
	rerankHits,
} from "./recall-enhance.ts";

/** Most vector-only entries one answer may gain, matching the warehouse merge's bound. */
export const HYBRID_MAX_ADDED = 5;
/** The deadline for the whole vector leg (embed, search, resolve). Past it the answer is the caller's own. */
export const HYBRID_DEADLINE_MS = 1_500;

export interface RecallEnhanceStats {
	hybrid: { mode: string; runs: number; skipped: number; wouldAdd: number; added: number };
	rerank: { runs: number; moved: number };
	expand: { runs: number; termsAdded: number };
	semanticCache: { hits: number; misses: number; size: number };
	negative: { hits: number; remembered: number; size: number };
	explain: { traces: number };
}

export interface RecallEnhanceDeps {
	settings: RecallEnhanceSettings;
	/** The Qdrant plane once started; null while it is off or not up. Read per call, because planes start after the service is built. */
	qdrant(): QdrantPlane | null;
	/** One vector per text, or null when embedding is unavailable. */
	embed(texts: readonly string[]): Promise<number[][] | null>;
	/** Concept names from the Nexus neighborhood of the query; empty when it is down or not configured. */
	concepts(query: string, surface: string): Promise<string[]>;
	resolveEntries(ids: readonly string[], scope: string | undefined, includeSuperseded: boolean, read: MemoryReadOptions): Promise<MemoryEntry[]>;
	/** A kind's feedback utility in (0, 1), or null with no feedback. */
	utilityOfKind(kind: string): number | null;
	/** The in-process write epoch; any bump expires the caches. */
	epoch(): number;
	now(): number;
}

/** What `early` hands back: an answer to serve now, or the context `finish` and `remember` continue with. */
export type EarlyOutcome = { served: MergedMemoryResults } | { served: null; context: EnhanceContext };

export interface EnhanceContext {
	namespace: string;
	query: string;
	surface: string;
	scope: string | undefined;
	includeSuperseded: boolean;
	read: MemoryReadOptions;
	limit: number | undefined;
	/** The raw query's vector when a step needed it. */
	vector: number[] | null;
	epoch: string;
	/** NF21: each served entry's per-source ranks, set by finish() when it fused or reranked the answer. The replay producer reads it; the reply never does. */
	servedRanks?: ReadonlyMap<string, Readonly<Record<string, number>>> | undefined;
}

const EMPTY_NOTICE = "";

export class RecallEnhanceRuntime {
	private readonly semantic = new SemanticRecallCache<MergedMemoryResults>({ ttlMs: 60_000 });
	private readonly negative = new NegativeRecallMemory({ ttlMs: 60_000 });
	private readonly counters = {
		hybridRuns: 0, hybridSkipped: 0, wouldAdd: 0, added: 0,
		rerankRuns: 0, rerankMoved: 0,
		expandRuns: 0, termsAdded: 0,
		semHits: 0, semMisses: 0,
		negHits: 0, negRemembered: 0,
		traces: 0,
	};

	constructor(private readonly deps: RecallEnhanceDeps) {}

	/** The cache namespace: everything the exact cache key holds that decides who may be served what. Hashed, so no scope text is kept. */
	static namespaceOf(parts: { surface: string; scope: string | undefined; limit: number | undefined; includeSuperseded: boolean; repo: string | null; shape: string }): string {
		return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
	}

	stats(): RecallEnhanceStats {
		const c = this.counters;
		return {
			hybrid: { mode: this.deps.settings.hybrid, runs: c.hybridRuns, skipped: c.hybridSkipped, wouldAdd: c.wouldAdd, added: c.added },
			rerank: { runs: c.rerankRuns, moved: c.rerankMoved },
			expand: { runs: c.expandRuns, termsAdded: c.termsAdded },
			semanticCache: { hits: c.semHits, misses: c.semMisses, size: this.semantic.size },
			negative: { hits: c.negHits, remembered: c.negRemembered, size: this.negative.size },
			explain: { traces: c.traces },
		};
	}

	/** Negative memory first, then the semantic cache. Never throws. */
	async early(input: Omit<EnhanceContext, "vector" | "epoch">): Promise<EarlyOutcome> {
		const s = this.deps.settings;
		const epoch = String(this.deps.epoch());
		const context: EnhanceContext = { ...input, vector: null, epoch };
		try {
			const now = this.deps.now();
			if (s.negative && this.negative.has(input.namespace, input.query, epoch, now)) {
				this.counters.negHits += 1;
				return { served: { entries: [], derived: [], degraded: false, notice: EMPTY_NOTICE } };
			}
			if (s.semanticCache) {
				const vectors = await this.deps.embed([input.query]);
				const vector = vectors?.[0] ?? null;
				context.vector = vector;
				if (vector !== null) {
					const hit = this.semantic.get(input.namespace, vector, epoch, now);
					if (hit !== null) {
						// Re-check servability (TTL, superseded, repo/agent/graph registration) and the
						// caller's current grant before serving a cached answer: passive expiry or a
						// revocation must not be served until the 60 s TTL or a local epoch bump.
						const ids = hit.entries.map((e) => e.id);
						const resolved = ids.length === 0 ? [] : await this.deps.resolveEntries(ids, input.scope, input.includeSuperseded, input.read);
						const servableIds = new Set(resolved.map((e) => e.id));
						const granted = input.read.granted;
						const derived = granted === undefined ? hit.derived : hit.derived.filter((d) => grantedToCaller(d.scope, d.repo, granted));
						const revalidated: MergedMemoryResults = { ...hit, entries: hit.entries.filter((e) => servableIds.has(e.id)), derived };
						if (revalidated.entries.length === hit.entries.length && revalidated.derived.length === hit.derived.length) {
							this.counters.semHits += 1;
							return { served: revalidated };
						}
						this.counters.semMisses += 1;
					} else {
						this.counters.semMisses += 1;
					}
				}
			}
		} catch {
			// fail-open: the caller runs its normal fan-out
		}
		return { served: null, context };
	}

	/** Fills the caches from the answer the fan-out produced. Never throws. */
	remember(context: EnhanceContext, result: MergedMemoryResults): void {
		try {
			const s = this.deps.settings;
			if (result.degraded || skippedForOutage(result.skipped_stores)) return;
			const now = this.deps.now();
			if (s.negative && result.entries.length === 0 && result.derived.length === 0) {
				this.negative.remember(context.namespace, context.query, context.epoch, now);
				this.counters.negRemembered += 1;
			}
			if (s.semanticCache && context.vector !== null) this.semantic.set(context.namespace, context.vector, context.epoch, result, now);
		} catch {
			// fail-open
		}
	}

	/** Hybrid fusion, rerank and explain over the caller's answer. Returns it unchanged when nothing applies or anything fails. */
	async finish(context: EnhanceContext, merged: MergedMemoryResults): Promise<MergedMemoryResults & { trace?: ExplainTrace }> {
		const s = this.deps.settings;
		const hybridOn = s.hybrid !== "off";
		if (!hybridOn && !s.rerank && !s.explain) return merged;
		try {
			const base = merged.entries;
			const indexList: RankedHit[] = base.map((e) => toRanked(e, "index"));
			let vectorEntries: MemoryEntry[] = [];
			if (hybridOn) vectorEntries = await withDeadline(this.vectorLeg(context), HYBRID_DEADLINE_MS, []);
			const lists = [{ name: "index", hits: indexList }, ...(vectorEntries.length > 0 ? [{ name: "vector", hits: vectorEntries.map((e) => toRanked(e, "vector")) }] : [])];
			// With no vector hits the index list is the only list: build the fused order by id instead,
			// so rerank and explain keep every base entry (NF11). This covers hybrid off and hybrid on
			// with an empty vector leg (plane off, embed down, deadline, or no hits).
			const fused: FusedHit[] = vectorEntries.length === 0
				? indexList.map((h, i) => ({ ...h, fused: 1 / (RRF_K + i + 1), ranks: { index: i + 1 }, sources: ["index"] }))
				: fuseRrf(lists);
			const served: FusedHit[] = s.rerank
				? rerankHits(fused, { utility: (h) => (h.kind === undefined ? null : this.deps.utilityOfKind(h.kind)), nowMs: this.deps.now() })
				: fused;
			const byKey = new Map<string, MemoryEntry>([...base, ...vectorEntries].map((e) => [e.id, e]));
			const inBase = new Set(base.map((e) => e.id));
			const novel = fused.filter((h) => !inBase.has(h.key)).slice(0, HYBRID_MAX_ADDED);
			if (hybridOn) {
				this.counters.hybridRuns += 1;
				this.counters.wouldAdd += novel.length;
			}
			const add = s.hybrid === "enforce" ? novel : [];
			this.counters.added += add.length;
			const included = new Set([...inBase, ...add.map((h) => h.key)]);
			let entries: MemoryEntry[];
			let order: FusedHit[];
			if (s.rerank) {
				order = served.filter((h) => included.has(h.key));
				entries = order.flatMap((h) => {
					const e = byKey.get(h.key);
					return e === undefined ? [] : [e];
				});
				const before = base.map((e) => e.id);
				const moved = entries.filter((e, i) => before[i] !== e.id).length;
				this.counters.rerankRuns += 1;
				this.counters.rerankMoved += moved;
			} else {
				const tail = add.flatMap((h) => {
					const e = byKey.get(h.key);
					return e === undefined ? [] : [e];
				});
				entries = [...base, ...tail];
				order = [...fused.filter((h) => inBase.has(h.key)).sort((a, b) => entries.findIndex((e) => e.id === a.key) - entries.findIndex((e) => e.id === b.key)), ...add];
			}
			// shadow without rerank serves exactly what the caller had.
			const result: MergedMemoryResults & { trace?: ExplainTrace } = s.hybrid === "shadow" && !s.rerank ? { ...merged } : { ...merged, entries };
			context.servedRanks = new Map(order.map((h) => [h.key, h.ranks] as const));
			if (s.explain) {
				result.trace = explainOrder(fused, order);
				this.counters.traces += 1;
			}
			return result;
		} catch {
			return merged;
		}
	}

	/** The vector leg: expanded query, embed, search every kind's collection, resolve to entries the caller may see. */
	private async vectorLeg(context: EnhanceContext): Promise<MemoryEntry[]> {
		const plane = this.deps.qdrant();
		if (plane === null) {
			this.counters.hybridSkipped += 1;
			return [];
		}
		let text = context.query;
		if (this.deps.settings.expand) {
			const concepts = await this.deps.concepts(context.query, context.surface);
			const expanded = expandQuery(context.query, concepts);
			text = expanded.query;
			this.counters.expandRuns += 1;
			this.counters.termsAdded += expanded.added.length;
		}
		let vector = text === context.query ? context.vector : null;
		if (vector === null) vector = (await this.deps.embed([text]))?.[0] ?? null;
		if (vector === null) {
			this.counters.hybridSkipped += 1;
			return [];
		}
		const limit = Math.min(Math.max(context.limit ?? 10, 1), 50);
		const searches = await Promise.all(MEMORY_KINDS.map((kind) => plane.search(collectionNameForBank(kind), { vector, limit })));
		const hits = searches
			.flatMap((r) => (r.ok ? r.value : []))
			.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
			.slice(0, limit);
		const ids = hits.map((h) => String(h.payload.entry_id ?? "")).filter((id) => id !== "");
		if (ids.length === 0) return [];
		return this.deps.resolveEntries(ids, context.scope, context.includeSuperseded, context.read);
	}
}

function toRanked(entry: MemoryEntry, source: string): RankedHit {
	return { key: entry.id, text: entry.text, source, score: 1, kind: entry.kind, createdAt: entry.created };
}

async function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<T>((resolve) => {
		timer = setTimeout(() => resolve(fallback), ms);
	});
	try {
		return await Promise.race([work.catch(() => fallback), deadline]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}
