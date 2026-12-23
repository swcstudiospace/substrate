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
 * source answered first. The first hit in that order keeps its `source`, `concept` and `text` — except when that
 * first hit is stale (XFD-78) and a later duplicate is fresh, in which case the fresh hit's fields survive (the
 * merged hit is still flagged stale and carries both provenances); the merged hit's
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
 * Degradation: a nexus that answers `not-configured` (or is unconfigured, absent a timeout) reports
 * `nexus: "not-configured"` and adds `nexus_unavailable` (explicit contract: monitors keying on that
 * marker/state must keep firing for a missing nexus); any other nexus refusal, timeout, or rejecting port
 * reports `nexus: "unavailable"` and adds `nexus_unavailable`; the other sources still answer. A throwing source adds `source_failed:<name>`. When hits exist alongside any degraded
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
import type { NexusPort, NexusResult, RecallOutput } from "./port.ts";

/** The sources one recall question is composed from. Closed, in fixed composition order. */
export type RecallSourceName = "index" | "hindsight" | "lightrag" | "anda";

/** One plane's contribution to a merged hit (XFD-72/77/78): which plane, its own id, the content hash join key, and the stale flag. */
export interface RecallPlaneProvenance {
	plane: RecallSourceName;
	id: string | null;
	hash: string;
	stale?: boolean;
}

/** One hit from one source, in the shared shape every source adapts to. */
export interface SourceHit {
	source: RecallSourceName;
	concept: string;
	text: string;
	score: number;
	provenance: string | null;
	/** XFD-72: the producing plane's own id for this hit, when it has one. */
	id?: string;
	/** XFD-78: this hit's plane sync lag in ms, when the producing plane reports it; stale when above the threshold. */
	lagMs?: number;
	/** XFD-77/78: every plane that contributed this merged hit; present only on a multi-contribution or stale-flagged merge. */
	sources?: RecallPlaneProvenance[];
	/** XFD-78: true on the merged hit whenever any contributing plane was stale, even if the surviving hit came from a fresh plane. */
	stale?: boolean;
}

/** XFD-72: one plane's deadline outcome in a fan-out. A late plane is `timed-out`, never `ok`. */
export interface RecallPlaneResult {
	name: RecallSourceName;
	status: "ok" | "timed-out" | "failed" | "not-configured";
}

/** XFD-78: a plane lag above this is stale — down-weighted and flagged, never silently equal-ranked. One day, the recency half-life norm. */
export const RECALL_STALE_LAG_MS = 86_400_000;
/** XFD-78: the score multiplier a stale plane's hits carry into the merge. */
export const RECALL_STALE_SCORE_FACTOR = 0.5;
/** XFD-72: suggested per-plane deadlines a caller may pass explicitly via `planeDeadlinesMs`. Not applied automatically: an omitted deadline stays unbounded, as before XFD-72. */
export const RECALL_DEFAULT_PLANE_DEADLINES_MS: Record<RecallSourceName, number> = { anda: 5_000, index: 5_000, hindsight: 10_000, lightrag: 30_000 };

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
	/** Closed-ish markers: `nexus_unavailable`, `source_failed:<name>`, `source_timed_out:<name>`, `source_skipped:<name>:<reason>`, `cache_stale`, `persist_failed`. */
	degradedReasons: string[];
	/** XFD-72: per-plane outcomes in fixed source order; a late plane reads `timed-out`, never `ok`. Absent only on cache hits stored before XFD-72. */
	planeResults?: RecallPlaneResult[];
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
	/** XFD-72: per-plane deadlines in ms. A plane that misses its explicit deadline settles `timed-out`; an absent plane is unbounded (the pre-XFD-72 behaviour — a slow-but-valid leg still answers), while a present deadline ≤ 0 or NaN is already expired and settles `timed-out` without invoking the plane call. */
	planeDeadlinesMs?: Partial<Record<RecallSourceName, number>>;
	/** XFD-78: per-plane sync lag in ms (the warehouse freshness fact for that plane). Lag above the stale threshold down-weights the plane's hits and flags them stale; a hit's own `lagMs` takes precedence over this plane value for that hit. */
	planeLagMs?: Partial<Record<RecallSourceName, number>>;
	/** XFD-78: the lag in ms above which a plane is stale; default {@link RECALL_STALE_LAG_MS}. `Infinity` disables stale detection. */
	staleLagMs?: number;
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

/** The dedup key for one hit's text — and the text the XFD-77 content-hash join hashes: trimmed, lowercased, whitespace collapsed. Exported so every content-hash contract hashes the same normalized text. */
export function normalizeText(text: string): string {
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
	| { name: RecallSourceName; ok: false; timedOut?: boolean };

/**
 * XFD-72: race one call against its plane deadline. The call is a thunk started inside the race, and its promise
 * is wrapped in a settled outcome up front, so a rejection landing after the deadline is consumed by that wrapper
 * and can never surface as an unhandled rejection. The timer is always cleared. Absent or infinite deadlines are
 * unbounded; a present deadline ≤ 0 or NaN is already expired. A rejection inside the deadline propagates as a
 * failure, never a timeout.
 */
async function withinDeadline<T>(start: () => Promise<T>, ms: number | undefined): Promise<{ done: true; value: T } | { done: false }> {
	// Expired before start: never invoke the call, so its side effects never run.
	if (ms !== undefined && ms !== Number.POSITIVE_INFINITY && (!Number.isFinite(ms) || ms <= 0)) return { done: false };
	let started: Promise<T>;
	try {
		started = Promise.resolve(start());
	} catch (error) {
		started = Promise.reject(error);
	}
	const settled = started.then(
		(value) => ({ kind: "value" as const, value }),
		(error: unknown) => ({ kind: "error" as const, error }),
	);
	if (ms === undefined || ms === Number.POSITIVE_INFINITY) {
		const outcome = await settled;
		if (outcome.kind === "error") throw outcome.error;
		return { done: true, value: outcome.value };
	}
	const EXPIRED = Symbol("plane-deadline");
	let resolveExpired!: (value: typeof EXPIRED) => void;
	const expired = new Promise<typeof EXPIRED>((resolve) => {
		resolveExpired = resolve;
	});
	// Finite deadlines above the setTimeout ceiling (2^31-1 ms, ~24.8 days) overflow to an immediate fire in
	// Node/Bun; schedule in chunks so a caller-supplied multi-week deadline is honoured, not unbounded.
	// Ref'd on purpose while awaited: if the hung plane is the only pending handle, an unref'd timer could let the process exit before the deadline fires.
	const MAX_TIMEOUT_MS = 2_147_483_647;
	let handle!: ReturnType<typeof setTimeout>;
	let remainingMs = ms;
	// `handle` always names the only pending timer: a chunk schedules the next from its own callback, after it
	// has fired, so the single clearTimeout in `finally` leaves none behind.
	const schedule = (): void => {
		const chunkMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
		remainingMs -= chunkMs;
		handle = setTimeout(() => {
			if (remainingMs > 0) schedule();
			else resolveExpired(EXPIRED);
		}, chunkMs);
	};
	schedule();
	try {
		const raced = await Promise.race([settled, expired]);
		if (raced === EXPIRED) return { done: false };
		if (raced.kind === "error") throw raced.error;
		return { done: true, value: raced.value };
	} finally {
		clearTimeout(handle);
	}
}

/** Wrap one source call so it can never reject: a throw settles to `{ ok: false }`. The producing source stamps its name. */
async function settleSource(
	name: RecallSourceName,
	call: () => Promise<SourceHit[]>,
	deadlineMs?: number,
): Promise<SettledSource> {
	try {
		const raced = await withinDeadline(call, deadlineMs);
		if (!raced.done) return { name, ok: false, timedOut: true };
		return { name, ok: true, hits: raced.value.map((hit) => ({ ...hit, source: name })) };
	} catch {
		return { name, ok: false };
	}
}

function cloneRecall(value: ComposedRecall): ComposedRecall {
	return {
		...value,
		hits: value.hits.map((hit) => ({ ...hit, ...(hit.sources !== undefined ? { sources: hit.sources.map((entry) => ({ ...entry })) } : {}) })),
		degradedReasons: [...value.degradedReasons],
		...(value.planeResults !== undefined ? { planeResults: value.planeResults.map((entry) => ({ ...entry })) } : {}),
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
	// XFD-72: each plane races only its own deadline; a late plane settles timed-out, never ok.
	const deadlines: Record<RecallSourceName, number | undefined> = {
		anda: input.planeDeadlinesMs?.anda,
		index: input.planeDeadlinesMs?.index,
		hindsight: input.planeDeadlinesMs?.hindsight,
		lightrag: input.planeDeadlinesMs?.lightrag,
	};
	const nexusUnconfigured = deps.nexus.configured === false;
	const nexusCall = (async (): Promise<{ result: NexusResult<RecallOutput> | null; timedOut: boolean }> => {
		if (nexusSkipped !== null) return { result: null, timedOut: false };
		const raced = await withinDeadline(async () => {
			try {
				return await deps.nexus.recall({ space: input.space, query: input.query, limit });
			} catch {
				return null;
			}
		}, deadlines.anda);
		return raced.done ? { result: raced.value, timedOut: false } : { result: null, timedOut: true };
	})();
	const [nexusSettled, indexResult, hindsightResult, lightragResult] = await Promise.all([
		nexusCall,
		settleSource("index", () => deps.indexSearch(input.query, limit), deadlines.index),
		settleSource("hindsight", () => deps.hindsightRecall(input.query, limit), deadlines.hindsight),
		lightragSkipped !== null ? Promise.resolve<SettledSource>({ name: "lightrag", ok: false }) : settleSource("lightrag", () => deps.lightragSearch(input.query, limit), deadlines.lightrag),
	]);
	const nexusResult = nexusSettled.result;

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
	} else if (nexusSettled.timedOut) {
		// A timeout wins over not-configured: a hung unconfigured nexus must be distinguishable from a
		// healthy missing one. `nexus_timed_out` rides alongside `nexus_unavailable` (monitors keying
		// on the latter keep firing) and agrees with planeResults' `timed-out`.
		nexusStatus = "unavailable";
		degradedReasons.push("nexus_unavailable", "nexus_timed_out");
	} else if (nexusSkipped !== null) {
		nexusStatus = nexusSkipped === "unconfigured" ? "not-configured" : "unavailable";
		degradedReasons.push(`source_skipped:anda:${nexusSkipped}`, "nexus_unavailable");
	} else if (nexusUnconfigured) {
		nexusStatus = "not-configured";
		degradedReasons.push("nexus_unavailable");
	} else {
		nexusStatus =
			nexusUnconfigured || (nexusResult !== null && !nexusResult.ok && nexusResult.reason === "not-configured")
				? "not-configured"
				: "unavailable";
		degradedReasons.push("nexus_unavailable");
	}

	const settledByName: Record<RecallSourceName, SettledSource> = {
		// ok only on an actual ok result: a skipped nexus settles {result:null,timedOut:false} above, so it is never ok here.
		anda: nexusResult?.ok === true ? { name: "anda", ok: true, hits: nexusHits } : { name: "anda", ok: false, timedOut: nexusSettled.timedOut },
		index: indexResult,
		hindsight: hindsightResult,
		lightrag: lightragResult,
	};
	const sourcesUsed: RecallSourceName[] = [];
	const rawHits: SourceHit[] = [];
	const planeResults: RecallPlaneResult[] = [];
	let failedSources = 0;
	for (const name of SOURCE_ORDER) {
		const settled = settledByName[name];
		if (!settled.ok) {
			// A not-configured nexus is configuration state, not a failed plane call; a lightrag skip as unconfigured/unknown (router state for a never-configured, mode-off plane) is likewise configuration, not an outage.
			const lightragConfigSkip = name === "lightrag" && (lightragSkipped === "unconfigured" || lightragSkipped === "unknown");
			const status: RecallPlaneResult["status"] =
				settled.timedOut === true ? "timed-out" : lightragConfigSkip || (name === "anda" && nexusStatus === "not-configured") ? "not-configured" : "failed";
			planeResults.push({ name, status });
			if (name !== "anda") {
				// A lightrag config skip still records its reason for monitors, but is not a failed source and (via the state check below) does not degrade an otherwise answered composition.
				if (!lightragConfigSkip) failedSources += 1;
				degradedReasons.push(name === "lightrag" && lightragSkipped !== null ? `source_skipped:lightrag:${lightragSkipped}` : settled.timedOut === true ? `source_timed_out:${name}` : `source_failed:${name}`);
			}
			// An anda timeout is already reported as `nexus_unavailable` above; `planeResults` still records it timed-out.
			continue;
		}
		planeResults.push({ name, status: "ok" });
		sourcesUsed.push(name);
		rawHits.push(...settled.hits);
	}

	// XFD-78: a stale plane (lag above threshold) is down-weighted before the merge and flagged in provenance.
	// An infinite threshold disables stale detection; any other non-finite or negative value falls back to the default.
	const staleLagMs =
		input.staleLagMs === Number.POSITIVE_INFINITY
			? Number.POSITIVE_INFINITY
			: input.staleLagMs !== undefined && Number.isFinite(input.staleLagMs) && input.staleLagMs >= 0
				? input.staleLagMs
				: RECALL_STALE_LAG_MS;
	const isStalePlane = (hit: SourceHit): boolean => {
		if (staleLagMs === Number.POSITIVE_INFINITY) return false;
		// A hit's finite (+Infinity included) lag wins; an unknown (NaN) per-hit lag falls through to the plane lag
		// instead of shadowing it. Negative lags (including -Infinity) are nonsensical input, clamped to 0/fresh
		// uniformly at either level. Unknown lag everywhere (NaN with no usable fallback) is unknown, not
		// proven stale: fresh with no stale flag and no down-weighting.
		for (const lag of [hit.lagMs, input.planeLagMs?.[hit.source]]) {
			if (lag === undefined || Number.isNaN(lag)) continue;
			if (lag < 0) return false;
			return lag > staleLagMs;
		}
		return false;
	};

	// Dedup on the content-hash join key (XFD-77): sha256 of the normalized text — the same memory in
	// three planes is one cited result carrying all three plane+id provenances (XFD-72).
	const merged = new Map<string, { hit: SourceHit; hash: string; provenances: Map<string, RecallPlaneProvenance>; survivorStale: boolean }>();
	for (const hit of rawHits) {
		const normalized = normalizeText(hit.text);
		if (normalized === "") continue;
		const hash = sha256Hex(normalized);
		const stale = isStalePlane(hit);
		const effective = stale ? { ...hit, score: hit.score * RECALL_STALE_SCORE_FACTOR } : hit;
		const entry: RecallPlaneProvenance = { plane: hit.source, id: hit.id ?? null, hash, ...(stale ? { stale: true } : {}) };
		const entryKey = `${hit.source}\u0000${entry.id ?? ""}`;
		const existing = merged.get(hash);
		if (existing === undefined) {
			merged.set(hash, { hit: { ...effective }, hash, provenances: new Map([[entryKey, entry]]), survivorStale: stale });
		} else {
			if (existing.survivorStale && !stale) {
				// Fresh duplicate survives over a stale first hit: its fields AND its own score win — the stale
				// hit's halved score must not be re-attached to the fresh hit. Stale flag/other provenances propagate.
				// Preserve the prior hit's id when the fresh survivor carries none, so the only id is not lost
				// (sources[] still lists every contributor).
				existing.hit = { ...effective, ...(effective.id === undefined && existing.hit.id !== undefined ? { id: existing.hit.id } : {}) };
				existing.survivorStale = false;
			} else if (!existing.survivorStale && stale) {
				// A stale duplicate never raises a fresh survivor's score.
			} else {
				existing.hit.score = Math.max(existing.hit.score, effective.score);
			}
			const prior = existing.provenances.get(entryKey);
			// A fresh entry replaces a stale entry for the same plane+id, so stale does not persist after replacement.
			if (prior === undefined || (prior.stale === true && !stale)) existing.provenances.set(entryKey, entry);
		}
	}
	const composedHits = [...merged.values()]
		.map(({ hit, provenances, survivorStale }) => {
			const entries = [...provenances.values()].sort((a, b) => a.plane.localeCompare(b.plane) || (a.id ?? "").localeCompare(b.id ?? ""));
			const planes = new Set(entries.map((entry) => entry.plane));
			const anyStale = entries.some((entry) => entry.stale === true);
			const withSources = planes.size > 1 || entries.length > 1 || anyStale;
			// Strip any producer-stamped `sources`/`stale` on the raw hit: the merge alone decides both,
			// so a fresh sole survivor never leaks a stray shape the documented contract forbids.
			// `stale` describes the surviving hit only, so it always agrees with hit.source's own
			// sources[] entry; a stale non-survivor is visible as that entry's `stale: true` in sources[].
			const { sources: _straySources, stale: _strayStale, ...cleanHit } = hit;
			return {
				...(planes.size > 1 ? { ...cleanHit, provenance: [...planes].sort().join(",") } : cleanHit),
				...(survivorStale ? { stale: true } : {}),
				...(withSources ? { sources: entries } : {}),
			};
		})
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
		hits = cloneRecall(staleValue).hits.slice(0, limit);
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
	// An unconfigured anda or lightrag store is configuration state, not an outage: keep its markers for monitors, but it alone does not degrade an otherwise answered composition.
	} else if (degradedReasons.some((r) => !(r === "source_skipped:lightrag:unconfigured" || r === "source_skipped:lightrag:unknown" || (nexusStatus === "not-configured" && (r === "nexus_unavailable" || r === "source_skipped:anda:unconfigured"))))) {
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
		planeResults,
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
			await deps.cache.set(cacheKey, cloneRecall(result), ttlS);
		} catch {
			// A failed write-back never changes the composed answer.
		}
	}

	return result;
}
