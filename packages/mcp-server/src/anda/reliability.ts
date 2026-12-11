/**
 * Reliability helpers for the Cognitive Nexus integration: probe-first recall gating (F13), cross-store
 * reconciliation reporting (F14), and parity / chaos scoring (F20).
 *
 * Everything here is pure and deterministic: the clock and the nexus port are injected, nothing touches
 * I/O, and no function throws or rejects — malformed input settles to a typed "unknown" / "drifted" /
 * zero-score answer instead of an exception or a fabricated value. In particular a failed probe is never
 * reported as "not known": absence of an answer is `known: null`, never a claimed negative.
 *
 * F14 is REPORT ONLY. {@link reconcilePairs} describes drift between the index, hindsight and anda stores,
 * the warehouse anda-decision count and the ledger-link count (warehouse-anda, A3), and the two cache
 * generations; this module deliberately contains no repair, resync, backfill or write-back functions of
 * any kind. Acting on a report is entirely the caller's decision.
 */
import type { NexusPort, NexusResult } from "./port.ts";

/* ------------------------------------------------------------------ F13: probe-first recall gating */

const DEFAULT_PROBE_TTL_MS = 60_000;
const MAX_PROBE_TTL_MS = 86_400_000;
const DEFAULT_PROBE_MAX_ENTRIES = 256;
const MAX_PROBE_MAX_ENTRIES = 10_000;
const MAX_TOPIC_CHARS = 512;

/** The options for one {@link ProbeCache}. The clock is injected so expiry is deterministic in tests. */
export interface ProbeCacheOptions {
	/** How long one probe answer stays live, ms. Default 60_000; clamped to 1..86_400_000. */
	ttlMs?: number;
	/** Capacity; the oldest-inserted entry is evicted past it. Default 256; clamped to 1..10_000. */
	maxEntries?: number;
	/** The clock, ms since any fixed epoch. Only differences are read. */
	now: () => number;
}

/**
 * A bounded cache of probe answers, positive and negative alike. `get` answers `null` for "unknown"
 * (never probed, or expired) so a cached definitive negative (`false`) stays distinguishable from no
 * answer at all.
 */
export interface ProbeCache {
	/** The cached answer for one space+topic, or null when unknown or expired. Never throws. */
	get(space: string, topic: string): boolean | null;
	/** Record one definitive answer. Re-putting a key refreshes its insertion order and timestamp. */
	put(space: string, topic: string, known: boolean): void;
	/** Live entry count, including expired entries not yet touched by a `get`. */
	readonly size: number;
}

/** Topic normalization, the same rule recall dedup uses: trimmed, lowercased, whitespace collapsed. */
function normalizeTopic(topic: string | undefined): string {
	return typeof topic === "string" ? topic.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

/**
 * The cache key for one space+topic, or null when the pair may not be probed or cached: a blank space,
 * a blank topic, or a topic past {@link MAX_TOPIC_CHARS} once normalized. Length-prefixed so no space
 * name can collide with a topic.
 */
function probeKey(space: string, topic: string): string | null {
	if (typeof space !== "string") return null;
	const trimmedSpace = space.trim();
	const normalized = normalizeTopic(topic);
	if (trimmedSpace === "" || normalized === "" || normalized.length > MAX_TOPIC_CHARS) return null;
	return `${trimmedSpace.length}:${trimmedSpace}:${normalized}`;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.min(Math.max(Math.floor(value), min), max);
}

/** Create one {@link ProbeCache}. A clock that throws or answers non-finite values reads as time 0. */
export function createProbeCache(options: ProbeCacheOptions): ProbeCache {
	const ttlMs = clampInt(options?.ttlMs, DEFAULT_PROBE_TTL_MS, 1, MAX_PROBE_TTL_MS);
	const maxEntries = clampInt(options?.maxEntries, DEFAULT_PROBE_MAX_ENTRIES, 1, MAX_PROBE_MAX_ENTRIES);
	const now = (): number => {
		try {
			const value = options.now();
			return typeof value === "number" && Number.isFinite(value) ? value : 0;
		} catch {
			return 0;
		}
	};
	const entries = new Map<string, { known: boolean; storedAtMs: number }>();
	return {
		get(space: string, topic: string): boolean | null {
			const key = probeKey(space, topic);
			if (key === null) return null;
			const entry = entries.get(key);
			if (entry === undefined) return null;
			if (now() - entry.storedAtMs >= ttlMs) {
				entries.delete(key);
				return null;
			}
			return entry.known;
		},
		put(space: string, topic: string, known: boolean): void {
			const key = probeKey(space, topic);
			if (key === null || typeof known !== "boolean") return;
			entries.delete(key);
			entries.set(key, { known, storedAtMs: now() });
			while (entries.size > maxEntries) {
				const oldest = entries.keys().next();
				if (oldest.done) break;
				entries.delete(oldest.value);
			}
		},
		get size(): number {
			return entries.size;
		},
	};
}

/** Where one probe answer came from. Closed. */
export const PROBE_SOURCES = ["cache", "nexus", "unknown"] as const;
export type ProbeSource = (typeof PROBE_SOURCES)[number];

/** One probe-first answer. `known` is null exactly when `source` is "unknown" — never a guessed negative. */
export interface ProbeFirstResult {
	known: boolean | null;
	source: ProbeSource;
}

/**
 * Ask the cache before spending a nexus probe. A cache hit answers without touching the port; a miss
 * probes the nexus and caches only a definitive (`ok`) answer, positive or negative. A port failure, a
 * malformed port answer, or an unprobeable space/topic settles to `{ known: null, source: "unknown" }`
 * and is never cached. Never rejects.
 */
export async function probeFirst(
	port: Pick<NexusPort, "probe">,
	cache: ProbeCache,
	space: string,
	topic: string,
): Promise<ProbeFirstResult> {
	if (probeKey(space, topic) === null) return { known: null, source: "unknown" };
	try {
		const cached = cache.get(space, topic);
		if (typeof cached === "boolean") return { known: cached, source: "cache" };
	} catch {
		// An injected cache that throws reads as a miss; the nexus still gets asked.
	}
	let result: NexusResult<{ known: boolean }>;
	try {
		result = await port.probe(space, topic);
	} catch {
		return { known: null, source: "unknown" };
	}
	if (result !== null && typeof result === "object" && result.ok === true && typeof result.value?.known === "boolean") {
		const known = result.value.known;
		try {
			cache.put(space, topic, known);
		} catch {
			// Caching is best-effort; the definitive answer stands either way.
		}
		return { known, source: "nexus" };
	}
	return { known: null, source: "unknown" };
}

/* ------------------------------------------------------- F14: reconciliation reporting (report only) */

/** The store pairs reconciliation compares, in report order. Closed. */
export const RECONCILE_PAIRS = ["index-hindsight", "index-anda", "hindsight-anda", "warehouse-anda"] as const;
export type ReconcilePairName = (typeof RECONCILE_PAIRS)[number];

/** How one pair relates: aligned, or drifted in count, in digest, or in both. Closed. */
export const RECONCILE_STATES = ["in-sync", "count-drift", "digest-drift", "both-drift"] as const;
export type ReconcileState = (typeof RECONCILE_STATES)[number];

/** One store's reconciliation snapshot: how many assertions it holds and the 64-hex digest over them. */
export interface StoreSnapshot {
	count: number;
	digest: string;
}

/** Everything one reconciliation pass compares: the three stores, the warehouse anda-decision coverage and the two cache generations. */
export interface ReconcileInput {
	index: StoreSnapshot;
	hindsight: StoreSnapshot;
	anda: StoreSnapshot;
	/** Warehouse anda-decision rows counted from warehouse coverage (A3); absent or invalid reads as unknown. */
	warehouseDecisions?: number;
	/** Ledger decision-link rows (the andaDecisions withTxRef count); absent or invalid reads as unknown. */
	ledgerLinks?: number;
	cacheGenerations: { memory: number; anda: number };
}

/** One pair's verdict. A count is null when the input count was not a valid non-negative integer. */
export interface ReconcilePairReport {
	pair: ReconcilePairName;
	state: ReconcileState;
	leftCount: number | null;
	rightCount: number | null;
}

/**
 * One reconciliation report. `drifted` is true when any pair drifted or the cache generations differ.
 * A report is a description only — producing one changes nothing in any store.
 */
export interface ReconcileReport {
	pairs: ReconcilePairReport[];
	drifted: boolean;
	cacheGenerations: { memory: number | null; anda: number | null };
	cacheDrifted: boolean;
}

const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

/** A count (or generation) is usable only as a non-negative safe integer; anything else reads as null. */
function validCount(value: number | undefined): number | null {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function pairState(
	pair: ReconcilePairName,
	left: StoreSnapshot | undefined,
	right: StoreSnapshot | undefined,
): ReconcilePairReport {
	const leftCount = validCount(left?.count);
	const rightCount = validCount(right?.count);
	const countsEqual = leftCount !== null && rightCount !== null && leftCount === rightCount;
	const digestsEqual =
		typeof left?.digest === "string" &&
		typeof right?.digest === "string" &&
		DIGEST_PATTERN.test(left.digest) &&
		DIGEST_PATTERN.test(right.digest) &&
		left.digest === right.digest;
	const state: ReconcileState = countsEqual
		? digestsEqual
			? "in-sync"
			: "digest-drift"
		: digestsEqual
			? "count-drift"
			: "both-drift";
	return { pair, state, leftCount, rightCount };
}

/** A count-only pair (warehouse-anda, A3): coverage counts carry no digest, so only counts are compared; an unknown count reads null and drifts the count side, exactly as pairState reads an invalid count. */
function countPairState(
	pair: ReconcilePairName,
	leftRaw: number | undefined,
	rightRaw: number | undefined,
): ReconcilePairReport {
	const leftCount = validCount(leftRaw);
	const rightCount = validCount(rightRaw);
	const state: ReconcileState = leftCount !== null && leftCount === rightCount ? "in-sync" : "count-drift";
	return { pair, state, leftCount, rightCount };
}

/**
 * Compare the index, hindsight and anda snapshots pairwise (index-hindsight, index-anda, hindsight-anda),
 * the warehouse anda-decision count against the ledger-link count (warehouse-anda, A3), and the memory /
 * anda cache generations, and report the drift. Digest equality is exact string equality
 * of two valid lowercase 64-hex digests; an invalid digest can never be equal, so it always counts toward
 * digest drift. REPORT ONLY: this function reads its input and returns a description; nothing is repaired.
 */
export function reconcilePairs(input: ReconcileInput): ReconcileReport {
	const pairs: ReconcilePairReport[] = [
		pairState("index-hindsight", input?.index, input?.hindsight),
		pairState("index-anda", input?.index, input?.anda),
		pairState("hindsight-anda", input?.hindsight, input?.anda),
		countPairState("warehouse-anda", input?.warehouseDecisions, input?.ledgerLinks),
	];
	const memory = validCount(input?.cacheGenerations?.memory);
	const anda = validCount(input?.cacheGenerations?.anda);
	const cacheDrifted = memory === null || anda === null || memory !== anda;
	return {
		pairs,
		drifted: cacheDrifted || pairs.some((pair) => pair.state !== "in-sync"),
		cacheGenerations: { memory, anda },
		cacheDrifted,
	};
}

/* --------------------------------------------------------------- F20: parity scoring and chaos verdict */

/** The stores parity is scored across, in report (name-sorted) order. Closed. */
export const PARITY_STORES = ["anda", "hindsight", "lightrag"] as const;
export type ParityStore = (typeof PARITY_STORES)[number];

/** One golden query: the concepts a perfect store would surface for it. */
export interface GoldenQuery {
	query: string;
	expectedConcepts: string[];
}

/** One store's answer to one query: the concepts it surfaced, best first. */
export interface StoreQueryResult {
	query: string;
	concepts: string[];
}

/** One store's parity row. `recallAtK` is hits/total, or 1 when nothing was expected (vacuously complete). */
export interface ParityStoreScore {
	store: ParityStore;
	hits: number;
	total: number;
	recallAtK: number;
	missingQueries: number;
}

/** One parity table: a row per store sorted by store name, over the golden queries that were scored. */
export interface ParityReport {
	stores: ParityStoreScore[];
	queries: number;
	totalExpected: number;
}

const MAX_GOLDEN_QUERIES = 10_000;
const MAX_CONCEPTS_PER_QUERY = 1_000;

/** The normalized concept set of one list: trimmed, lowercased, non-strings and blanks dropped, duplicates collapsed. */
function conceptSet(concepts: readonly string[] | undefined): Set<string> {
	const set = new Set<string>();
	if (!Array.isArray(concepts)) return set;
	for (const concept of concepts.slice(0, MAX_CONCEPTS_PER_QUERY)) {
		const normalized = typeof concept === "string" ? concept.trim().toLowerCase() : "";
		if (normalized !== "") set.add(normalized);
	}
	return set;
}

/**
 * Score each store against the golden set with recall@k, where k is the number of (normalized, deduped)
 * expected concepts for that query: only the store's first k concepts count, and a hit is an expected
 * concept among them. Queries match after the recall normalization (trim / lowercase / collapse); a store
 * with no row for a golden query scores zero on it and counts it missing. Rows sort by store name.
 */
export function scoreParity(
	golden: readonly GoldenQuery[],
	resultsByStore: Record<ParityStore, readonly StoreQueryResult[]>,
): ParityReport {
	const scored: { key: string; expected: Set<string> }[] = [];
	if (Array.isArray(golden)) {
		for (const row of golden.slice(0, MAX_GOLDEN_QUERIES)) {
			const key = normalizeTopic(row?.query);
			if (key === "") continue;
			scored.push({ key, expected: conceptSet(row?.expectedConcepts) });
		}
	}
	const totalExpected = scored.reduce((sum, row) => sum + row.expected.size, 0);
	const stores: ParityStoreScore[] = PARITY_STORES.map((store) => {
		const byQuery = new Map<string, readonly string[]>();
		const rows = resultsByStore?.[store];
		if (Array.isArray(rows)) {
			for (const row of rows) {
				const key = normalizeTopic(row?.query);
				if (key !== "" && !byQuery.has(key)) byQuery.set(key, Array.isArray(row?.concepts) ? row.concepts : []);
			}
		}
		let hits = 0;
		let missingQueries = 0;
		for (const { key, expected } of scored) {
			const concepts = byQuery.get(key);
			if (concepts === undefined) {
				missingQueries += 1;
				continue;
			}
			const topK = conceptSet(concepts.slice(0, expected.size));
			for (const concept of expected) if (topK.has(concept)) hits += 1;
		}
		return {
			store,
			hits,
			total: totalExpected,
			recallAtK: totalExpected === 0 ? 1 : hits / totalExpected,
			missingQueries,
		};
	});
	return { stores, queries: scored.length, totalExpected };
}

/** The chaos verdicts. Closed. */
export const CHAOS_VERDICTS = ["full", "degraded-two-store", "over-budget", "failed"] as const;
export type ChaosVerdict = (typeof CHAOS_VERDICTS)[number];

/** The facts one chaos run is judged on: nexus liveness, surviving sources, and the brief's latency. */
export interface ChaosInput {
	nexusUp: boolean;
	sourcesUp: number;
	briefMs: number;
	/** Latency budget, ms. Default 1500. Briefing exactly at the budget is within it. */
	budgetMs?: number;
}

const DEFAULT_BRIEF_BUDGET_MS = 1500;

/**
 * Judge one chaos run. Over budget is `over-budget` regardless of everything else. With the nexus down,
 * at least two surviving sources within budget prove the two-store degrade (`degraded-two-store`);
 * fewer is `failed`. A run with the nexus up inside the budget is `full`. A brief time that is not a
 * finite non-negative number means no brief was produced: `failed`.
 */
export function chaosVerdict(input: ChaosInput): ChaosVerdict {
	const briefMs = input?.briefMs;
	if (typeof briefMs !== "number" || !Number.isFinite(briefMs) || briefMs < 0) return "failed";
	const budgetMs = clampInt(input?.budgetMs, DEFAULT_BRIEF_BUDGET_MS, 1, MAX_PROBE_TTL_MS);
	if (briefMs > budgetMs) return "over-budget";
	if (input?.nexusUp === true) return "full";
	const sourcesUp =
		typeof input?.sourcesUp === "number" && Number.isFinite(input.sourcesUp)
			? Math.max(0, Math.floor(input.sourcesUp))
			: 0;
	return sourcesUp >= 2 ? "degraded-two-store" : "failed";
}
