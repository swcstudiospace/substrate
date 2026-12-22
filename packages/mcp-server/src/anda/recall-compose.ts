/**
 * Feature A: nexus-guided recall composition with a Dragonfly-style cache (SPE-45771).
 *
 * Pure composition: every I/O edge is injected through {@link ComposeDeps}, so this module performs no network,
 * cache or persistence I/O of its own. One question is asked of four sources concurrently — the Cognitive Nexus
 * (`anda`, through {@link NexusPort}), the substrate index, hindsight and lightrag — and their answers are merged
 * into one deterministic {@link ComposedRecall}.
 *
 * Merge rule (the one rule, tested): hits are deduplicated by normalized text (trim, lowercase, collapse
 * whitespace), processed in the fixed source order `anda`, `index`, `hindsight`, `lightrag` regardless of which
 * source answered first. The first hit in that order keeps its `source`, `concept` and `text`; the merged hit's
 * `score` is the maximum score across the duplicates; when more than one source contributed, `provenance` is the
 * comma-joined, alphabetically sorted contributing source names (a singleton keeps its own provenance). Hits are
 * then sorted by score descending, concept ascending, then text and source ascending so the order is total, and
 * truncated to the (clamped) limit.
 *
 * Cache: a fresh entry (age ≤ ttl) is served as-is with `cache: "hit"` and zero source calls. A stale entry
 * (ttl < age ≤ staleMs, default 2×ttl) triggers recomposition; the recomposed result is returned with
 * `cache: "miss"` on success, and only when recomposition lands in `error` (nexus down AND every source failing)
 * is the stale value served, as `state: "degraded"`, `cache: "stale"` with a `cache_stale` degraded reason. An
 * entry older than staleMs, or no entry, is a miss. With no cache injected every composition is `cache: "bypass"`.
 * Non-error recompositions are written back; a served-stale result is never re-stored (that would refresh its age).
 *
 * Degradation: a nexus that answers `not-configured` reports `nexus: "not-configured"`, any other nexus refusal
 * (or a rejecting port implementation) reports `nexus: "unavailable"`; both add `nexus_unavailable` and the other
 * sources still answer. A throwing source adds `source_failed:<name>`. When hits exist alongside any degraded
 * reason the state is `degraded`; when no hits exist and at least one source (or the nexus) succeeded the state is
 * `empty` — degraded reasons are still populated, so an empty answer can be explained. `error` is reserved for
 * total failure with no stale value to serve, and for an empty query (which makes zero calls of any kind).
 *
 * `persistRun`, when injected, is called exactly once per composition (never on a fresh cache hit or an empty
 * query) with a {@link RecallRunRecord}. `sourcesUsed` names the sources that completed successfully in that run,
 * in fixed source order — on a served-stale result it is therefore empty even though stale hits are returned. A
 * throwing `persistRun` never changes the result's state or hits; it only appends `persist_failed`.
 *
 * `runId` is the sha256 hex of `[space, query, surface]` (JSON-encoded), and the cache key carries the sha256 hex
 * of the query alone, so neither ever embeds raw question text.
 */
import { createHash } from "node:crypto";
import { transitionOperation, type OperationEvent, type OperationState } from "./fsm.ts";
import type { NexusPort } from "./port.ts";

/** The sources one recall question is composed from. Closed, in fixed composition order. */
export type RecallSourceName = "index" | "hindsight" | "lightrag" | "anda";

/** One hit from one source, in the shared shape every source adapts to. */
export interface SourceHit {
	source: RecallSourceName;
	concept: string;
	text: string;
	score: number;
	provenance: string | null;
}

/** The record of one composition run handed to `persistRun`. Counts and hashes only; no question text. */
export interface RecallRunRecord {
	runId: string;
	/** ISO instant of the run, from the injected `now()`. */
	at: string;
	/** Sha256 hex of the query — the same digest the cache key carries. */
	queryHash: string;
	space: string;
	state: ComposedRecall["state"];
	hitCount: number;
	/** Sources that completed successfully in this run, in fixed source order. */
	sourcesUsed: RecallSourceName[];
}

/** One composed answer: the merged hits plus how the answer was reached. */
export interface ComposedRecall {
	state: "success" | "empty" | "error" | "degraded";
	hits: SourceHit[];
	cache: "hit" | "miss" | "stale" | "bypass";
	nexus: "used" | "unavailable" | "not-configured";
	/** Closed-ish markers: `nexus_unavailable`, `source_failed:<name>`, `source_skipped:<name>:<reason>`, `cache_stale`, `persist_failed`. */
	degradedReasons: string[];
	/** The operation machine's path through this run, recorded via `transitionOperation`. */
	statePath: OperationState[];
	runId: string;
}

/** One recall question to compose. */
export interface ComposeRecallInput {
	query: string;
	space: string;
	surface: string;
	/** Most hits to return; default 10, clamped to 1..50. */
	limit?: number;
	/** Cache freshness window, seconds; default 600, the memory-search norm. */
	ttlS?: number;
	/** How old an entry may be and still serve as a stale fallback, ms; default 2×ttl. */
	staleMs?: number;
	/** XFD-65: stores the router skipped, with why. A skipped store is never called, adds `source_skipped:<name>:<reason>`, and counts as one that did not answer. */
	skipped?: readonly { store: "lightrag" | "anda"; reason: string }[] | undefined;
}

/**
 * Every I/O edge of the composer. The three source functions may throw or reject — the composer catches
 * per-source and labels the failure. `cache` is null when no cache is configured.
 */
export interface ComposeDeps {
	nexus: NexusPort;
	indexSearch(query: string, limit: number): Promise<SourceHit[]>;
	hindsightRecall(query: string, limit: number): Promise<SourceHit[]>;
	lightragSearch(query: string, limit: number): Promise<SourceHit[]>;
	cache: {
		get(key: string): Promise<{ value: ComposedRecall; storedAtMs: number } | null>;
		set(key: string, value: ComposedRecall, ttlS: number): Promise<void>;
	} | null;
	persistRun?: (run: RecallRunRecord) => Promise<void>;
	now(): number;
}

/** Fixed composition order: merge first-wins and `sourcesUsed` follow it, never completion order. */
const SOURCE_ORDER: readonly RecallSourceName[] = ["anda", "index", "hindsight", "lightrag"];

const DEFAULT_LIMIT = 10;
const DEFAULT_TTL_S = 600;

function sha256Hex(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** The cache key for one space+query: `anda:recall:v1:<space>:<sha256(query)>`. */
export function recallCacheKey(space: string, query: string): string {
	return `anda:recall:v1:${space}:${sha256Hex(query)}`;
}

/** The dedup key for one hit's text: trimmed, lowercased, whitespace collapsed. */
function normalizeText(text: string): string {
	return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function clampLimit(limit: number | undefined): number {
	if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
	return Math.min(50, Math.max(1, Math.floor(limit)));
}

function clampTtlS(ttlS: number | undefined): number {
	if (ttlS === undefined || !Number.isFinite(ttlS)) return DEFAULT_TTL_S;
	return Math.max(0, ttlS);
}

type SettledSource =
	| { name: RecallSourceName; ok: true; hits: SourceHit[] }
	| { name: RecallSourceName; ok: false };

/** Wrap one source call so it can never reject: a throw settles to `{ ok: false }`. The producing source stamps its name. */
async function settleSource(
	name: RecallSourceName,
	call: () => Promise<SourceHit[]>,
): Promise<SettledSource> {
	try {
		const hits = await call();
		return { name, ok: true, hits: hits.map((hit) => ({ ...hit, source: name })) };
	} catch {
		return { name, ok: false };
	}
}

function cloneRecall(value: ComposedRecall): ComposedRecall {
	return {
		...value,
		hits: value.hits.map((hit) => ({ ...hit })),
		degradedReasons: [...value.degradedReasons],
		statePath: [...value.statePath],
	};
}

/** Guard a cache entry before use: malformed values are treated as a miss, never thrown. */
function isValidCacheEntry(
	entry: unknown,
): entry is { value: ComposedRecall; storedAtMs: number } {
	if (entry === null || typeof entry !== "object") return false;
	const candidate = entry as { value?: unknown; storedAtMs?: unknown };
	if (typeof candidate.storedAtMs !== "number" || !Number.isFinite(candidate.storedAtMs)) return false;
	const value = candidate.value as ComposedRecall | null | undefined;
	if (value === null || typeof value !== "object") return false;
	return Array.isArray(value.hits) && Array.isArray(value.degradedReasons) && Array.isArray(value.statePath);
}

/** Compose one recall question across the nexus and the three injected sources. Never rejects. */
export async function composeRecall(input: ComposeRecallInput, deps: ComposeDeps): Promise<ComposedRecall> {
	const runId = sha256Hex(JSON.stringify([input.space, input.query, input.surface]));
	let current: OperationState = "idle";
	const statePath: OperationState[] = [current];
	const step = (event: OperationEvent): void => {
		current = transitionOperation(current, event).state;
		statePath.push(current);
	};
	step("start");

	// An empty (or whitespace-only) query is an input error: no cache, source, nexus or persist call at all.
	if (typeof input.query !== "string" || input.query.trim() === "") {
		step("fail");
		return {
			state: "error",
			hits: [],
			cache: "bypass",
			nexus: "unavailable",
			degradedReasons: [],
			statePath,
			runId,
		};
	}

	const limit = clampLimit(input.limit);
	const ttlS = clampTtlS(input.ttlS);
	const staleMs =
		input.staleMs !== undefined && Number.isFinite(input.staleMs) ? Math.max(0, input.staleMs) : ttlS * 2_000;
	let nowMs: number;
	try {
		const nowValue = deps.now();
		nowMs = typeof nowValue === "number" && Number.isFinite(nowValue) ? nowValue : Date.now();
	} catch {
		nowMs = Date.now();
	}
	const cacheKey = recallCacheKey(input.space, input.query);

	let staleValue: ComposedRecall | null = null;
	const composedCache: "miss" | "bypass" = deps.cache === null ? "bypass" : "miss";
	if (deps.cache !== null) {
		let entry: { value: ComposedRecall; storedAtMs: number } | null = null;
		try {
			entry = await deps.cache.get(cacheKey);
		} catch {
			entry = null;
		}
		if (entry !== null && !isValidCacheEntry(entry)) entry = null;
		if (entry !== null) {
			const ageMs = nowMs - entry.storedAtMs;
			if (ageMs <= ttlS * 1_000) {
				try {
					return { ...cloneRecall(entry.value), cache: "hit" };
				} catch {
					entry = null;
				}
			}
			if (entry !== null && ageMs <= staleMs) staleValue = entry.value;
		}
	}

	const skippedReason = (store: "lightrag" | "anda"): string | null => input.skipped?.find((s) => s.store === store)?.reason ?? null;
	const nexusSkipped = skippedReason("anda");
	const lightragSkipped = skippedReason("lightrag");

	// All four calls start before any is awaited; each wrapper never rejects (allSettled semantics).
	const nexusCall = (async () => {
		if (nexusSkipped !== null) return null;
		try {
			return await deps.nexus.recall({ space: input.space, query: input.query, limit });
		} catch {
			return null;
		}
	})();
	const [nexusResult, indexResult, hindsightResult, lightragResult] = await Promise.all([
		nexusCall,
		settleSource("index", () => deps.indexSearch(input.query, limit)),
		settleSource("hindsight", () => deps.hindsightRecall(input.query, limit)),
		lightragSkipped !== null ? Promise.resolve<SettledSource>({ name: "lightrag", ok: false }) : settleSource("lightrag", () => deps.lightragSearch(input.query, limit)),
	]);

	const degradedReasons: string[] = [];
	let nexusStatus: ComposedRecall["nexus"];
	const nexusHits: SourceHit[] = [];
	let nexusUsed = false;
	if (nexusResult?.ok) {
		nexusStatus = "used";
		nexusUsed = true;
		for (const hit of nexusResult.value.hits) {
			nexusHits.push({
				source: "anda",
				concept: hit.concept,
				text: hit.text,
				score: hit.score,
				provenance: hit.provenance,
			});
		}
	} else {
		nexusStatus =
			nexusResult !== null && !nexusResult.ok && nexusResult.reason === "not-configured"
				? "not-configured"
				: "unavailable";
		degradedReasons.push(nexusSkipped !== null ? `source_skipped:anda:${nexusSkipped}` : "nexus_unavailable");
	}

	const settledByName: Record<RecallSourceName, SettledSource> = {
		anda: nexusUsed ? { name: "anda", ok: true, hits: nexusHits } : { name: "anda", ok: false },
		index: indexResult,
		hindsight: hindsightResult,
		lightrag: lightragResult,
	};
	const sourcesUsed: RecallSourceName[] = [];
	const rawHits: SourceHit[] = [];
	let failedSources = 0;
	for (const name of SOURCE_ORDER) {
		const settled = settledByName[name];
		if (!settled.ok) {
			if (name !== "anda") {
				failedSources += 1;
				degradedReasons.push(name === "lightrag" && lightragSkipped !== null ? `source_skipped:lightrag:${lightragSkipped}` : `source_failed:${name}`);
			}
			continue;
		}
		sourcesUsed.push(name);
		rawHits.push(...settled.hits);
	}

	// Dedup by normalized text: first hit (in fixed source order) keeps its fields, score is the max,
	// and a multi-source hit's provenance becomes the sorted contributing source names.
	const merged = new Map<string, { hit: SourceHit; sources: Set<RecallSourceName> }>();
	for (const hit of rawHits) {
		const key = normalizeText(hit.text);
		if (key === "") continue;
		const existing = merged.get(key);
		if (existing === undefined) {
			merged.set(key, { hit: { ...hit }, sources: new Set([hit.source]) });
		} else {
			existing.hit.score = Math.max(existing.hit.score, hit.score);
			existing.sources.add(hit.source);
		}
	}
	const composedHits = [...merged.values()]
		.map(({ hit, sources }) =>
			sources.size > 1 ? { ...hit, provenance: [...sources].sort().join(",") } : hit,
		)
		.sort(
			(a, b) =>
				b.score - a.score ||
				a.concept.localeCompare(b.concept) ||
				a.text.localeCompare(b.text) ||
				a.source.localeCompare(b.source),
		)
		.slice(0, limit);

	const totalFailure = !nexusUsed && failedSources === 3;
	let state: ComposedRecall["state"];
	let hits: SourceHit[];
	let cacheStatus: ComposedRecall["cache"];
	if (totalFailure && staleValue !== null) {
		state = "degraded";
		hits = staleValue.hits.map((hit) => ({ ...hit })).slice(0, limit);
		cacheStatus = "stale";
		for (const reason of staleValue.degradedReasons) {
			if (!degradedReasons.includes(reason)) degradedReasons.push(reason);
		}
		degradedReasons.push("cache_stale");
	} else if (totalFailure) {
		state = "error";
		hits = [];
		cacheStatus = composedCache;
	} else if (composedHits.length === 0) {
		state = "empty";
		hits = [];
		cacheStatus = composedCache;
	} else if (degradedReasons.length > 0) {
		state = "degraded";
		hits = composedHits;
		cacheStatus = composedCache;
	} else {
		state = "success";
		hits = composedHits;
		cacheStatus = composedCache;
	}
	step(state === "success" ? "succeed" : state === "empty" ? "no_results" : state === "error" ? "fail" : "degrade");

	const result: ComposedRecall = {
		state,
		hits,
		cache: cacheStatus,
		nexus: nexusStatus,
		degradedReasons,
		statePath,
		runId,
	};

	if (deps.persistRun !== undefined) {
		try {
			await deps.persistRun({
				runId,
				at: new Date(nowMs).toISOString(),
				queryHash: sha256Hex(input.query),
				space: input.space,
				state,
				hitCount: hits.length,
				sourcesUsed: [...sourcesUsed],
			});
		} catch {
			if (!result.degradedReasons.includes("persist_failed")) result.degradedReasons.push("persist_failed");
		}
	}

	if (deps.cache !== null && state !== "error" && cacheStatus !== "stale") {
		try {
			await deps.cache.set(cacheKey, result, ttlS);
		} catch {
			// A failed write-back never changes the composed answer.
		}
	}

	return result;
}
