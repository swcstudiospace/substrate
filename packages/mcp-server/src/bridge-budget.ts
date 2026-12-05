/**
 * Bridge budget (D6): the cache plane's GET/cache discipline, a daily
 * extraction ceiling, and the declared bulk-indexing windows for the
 * agent-substrate bridge.
 *
 * Pure and injected, like `brief-budget.ts`: every function reads an
 * injected store, counters object or windows array and returns rows, so
 * it is testable without a service, a socket or a clock. The module
 * holds no truth of its own:
 *
 *   - `ExtractionCache` is cache-never-truth: a read returns `null` on
 *     a miss and the caller re-extracts. The model pin is part of the
 *     key, so changing the pin invalidates the previous generation by
 *     construction (old entries simply never match a new key).
 *   - `DailyBudget` reads counters the caller owns. When the day's
 *     extractions reach an operator-set ceiling the budget pauses
 *     indexing only; live (interactive) queries have a separate
 *     admission boolean that is never paused.
 *   - `IndexingWindow` defers bulk work outside the declared windows;
 *     interactive traffic is admitted at any hour.
 *   - `renderBudgetPanel` renders the six-line budget panel. Loading,
 *     empty and error states never fabricate numbers.
 *
 * See `docs/bridge-budget.md` for the values an operator sets daily
 * (ceiling and windows) and the states table.
 */
import { createHash } from "node:crypto";

/** The key prefix for extraction cache entries. */
export const EXTRACT_CACHE_PREFIX = "substrate:v1:extract:";

/** The breaker states the budget panel reports. */
export type BudgetBreakerState = "closed" | "open" | "half-open" | "off";

/**
 * The cache key for one chunk under one model pin:
 * `substrate:v1:extract:<sha256(modelPin + "\n" + chunkDigest)>`.
 * The pin sits inside the digest, so a pin change yields a disjoint
 * key space: entries of the old generation are unreachable, never
 * served as current truth.
 */
export function extractionCacheKey(modelPin: string, chunkDigest: string): string {
	return `${EXTRACT_CACHE_PREFIX}${createHash("sha256").update(`${modelPin}\n${chunkDigest}`, "utf8").digest("hex")}`;
}

/**
 * The extraction cache over an injected `Map`. Tests inject a plain
 * `Map`; production adapters wrap the same get/set shape over the
 * cache plane. A `get` miss returns `null`, never a stored default.
 */
export class ExtractionCache {
	readonly #store: Map<string, string>;
	constructor(store: Map<string, string> = new Map()) {
		this.#store = store;
	}

	/** The cached extraction for `chunkDigest` under `modelPin`, or `null` on a miss. */
	get(modelPin: string, chunkDigest: string): string | null {
		return this.#store.get(extractionCacheKey(modelPin, chunkDigest)) ?? null;
	}

	/** Store `value` for `chunkDigest` under `modelPin`. */
	set(modelPin: string, chunkDigest: string, value: string): void {
		this.#store.set(extractionCacheKey(modelPin, chunkDigest), value);
	}
}

/**
 * Thrown when a daily ceiling is not a non-negative integer.
 * Carries no value beyond the offending input's type.
 */
export class InvalidCeilingError extends Error {
	readonly ceiling: unknown;

	constructor(ceiling: unknown) {
		super(`daily ceiling must be a non-negative integer (0 = unbounded), got ${typeof ceiling === "number" ? String(ceiling) : typeof ceiling}`);
		this.name = "InvalidCeilingError";
		this.ceiling = ceiling;
	}
}

/** Assert a daily ceiling is a non-negative integer; 0 means unbounded. */
export function assertCeiling(ceiling: number): number {
	if (!Number.isInteger(ceiling) || ceiling < 0) throw new InvalidCeilingError(ceiling);
	return ceiling;
}

/** The counters the caller owns and the budget reads. Never fabricated here. */
export interface BudgetCounters {
	/** Extractions per day, keyed by `YYYY-MM-DD`. */
	extractions: Readonly<Record<string, number>>;
	/** Cache hits per day, keyed by `YYYY-MM-DD`. */
	cacheHits: Readonly<Record<string, number>>;
	/** Bulk work waiting (queue depth at read time). */
	queueDepth: number;
	/** The bridge breaker's state at read time. */
	breakerState: BudgetBreakerState;
}

/** One day's budget snapshot: the panel and the status row read this, nothing else. */
export interface BridgeBudgetSnapshot {
	day: string;
	extractionsToday: number;
	cacheHitsToday: number;
	/** Hits over hits-plus-extractions, or `null` when neither has happened today (no data, not zero). */
	hitRate: number | null;
	breakerState: BudgetBreakerState;
	queueDepth: number;
	/** The operator-set daily ceiling; 0 = unbounded. */
	ceiling: number;
	/** Indexing is paused when the ceiling is reached. Live queries are never paused by this. */
	indexingPaused: boolean;
	/** Whether the current hour is inside a declared bulk window. */
	withinWindow: boolean;
}

/** Options for {@link DailyBudget.snapshot}. */
export interface BudgetSnapshotOptions {
	/** Declared bulk windows; empty means bulk work is never in window. */
	windows?: readonly IndexingWindowDef[];
	/** The hour of day (0-23) the window judgement is taken at. */
	hour?: number;
}

/**
 * The daily budget over injected counters. The ceiling is validated
 * at construction (`0` = unbounded; negative, non-integer or NaN
 * ceilings refuse with {@link InvalidCeilingError}).
 */
export class DailyBudget {
	readonly #counters: BudgetCounters;
	readonly #ceiling: number;

	constructor(counters: BudgetCounters, ceiling: number) {
		this.#counters = counters;
		this.#ceiling = assertCeiling(ceiling);
	}

	/** Extractions recorded for `day`. A day with no record reads 0. */
	extractions(day: string): number {
		return this.#counters.extractions[day] ?? 0;
	}

	/** Cache hits recorded for `day`. A day with no record reads 0. */
	cacheHits(day: string): number {
		return this.#counters.cacheHits[day] ?? 0;
	}

	/** The ceiling this budget was built with (0 = unbounded). */
	get ceiling(): number {
		return this.#ceiling;
	}

	/**
	 * Whether indexing is paused on `day`: the day's extractions have
	 * reached the ceiling and the ceiling is not unbounded (0).
	 * Live queries are unaffected: see {@link liveQueryAdmitted}.
	 */
	isIndexingPaused(day: string): boolean {
		return this.#ceiling > 0 && this.extractions(day) >= this.#ceiling;
	}

	/** Live (interactive) queries are admitted regardless of the ceiling state. */
	liveQueryAdmitted(): boolean {
		return true;
	}

	/**
	 * Hit rate for `day`: cache hits over hits-plus-extractions, or
	 * `null` when neither has happened (no data, not a fabricated 0).
	 */
	hitRate(day: string): number | null {
		const hits = this.cacheHits(day);
		const extractions = this.extractions(day);
		const denominator = hits + extractions;
		return denominator === 0 ? null : hits / denominator;
	}

	/** One day's snapshot for the panel and the status row. */
	snapshot(day: string, options: BudgetSnapshotOptions = {}): BridgeBudgetSnapshot {
		const { windows = [], hour = 0 } = options;
		return {
			day,
			extractionsToday: this.extractions(day),
			cacheHitsToday: this.cacheHits(day),
			hitRate: this.hitRate(day),
			breakerState: this.#counters.breakerState,
			queueDepth: this.#counters.queueDepth,
			ceiling: this.#ceiling,
			indexingPaused: this.isIndexingPaused(day),
			withinWindow: isInWindow(windows, hour),
		};
	}
}

/** One declared bulk-indexing window, in hours of day. Start inclusive, end exclusive; `startHour > endHour` wraps past midnight. */
export interface IndexingWindowDef {
	startHour: number;
	endHour: number;
}

/** Whether `hour` (0-23) falls inside any declared window. An empty window list is never in window. */
export function isInWindow(windows: readonly IndexingWindowDef[], hour: number): boolean {
	return windows.some((window) => {
		if (window.startHour <= window.endHour) return hour >= window.startHour && hour < window.endHour;
		return hour >= window.startHour || hour < window.endHour;
	});
}

/** Whether bulk extraction/indexing work is allowed at `hour`: only inside a declared window. */
export function bulkWorkAllowed(windows: readonly IndexingWindowDef[], hour: number): boolean {
	return isInWindow(windows, hour);
}

/** Interactive traffic is admitted at any hour, inside or outside the bulk windows. */
export function interactiveAdmitted(): boolean {
	return true;
}

/** The panel's states: callers own the semantics; the panel only renders them. */
export type BudgetPanelState = "loading" | "empty" | "error" | "success";

/** The six panel labels, in order. */
export const BUDGET_PANEL_LABELS = ["extractions today", "hit rate", "breaker", "queue depth", "ceiling state", "window state"] as const;

/**
 * Render the six-line budget panel: one labelled line per
 * {@link BUDGET_PANEL_LABELS} entry, in order.
 *
 *   - `success`: values read from `snapshot` (a `null` hit rate renders
 *     as `no data`, never a fabricated 0).
 *   - `loading` / `empty` / `error`: every line carries the state word
 *     and no number. The `error` state takes the caller's bounded
 *     reason phrase on the first line only when supplied.
 */
export function renderBudgetPanel(
	state: BudgetPanelState,
	snapshot?: BridgeBudgetSnapshot | null,
	errorReason?: string,
): string {
	if (state === "success") {
		if (snapshot === null || snapshot === undefined) return renderBudgetPanel("empty");
		const hitRate = snapshot.hitRate === null ? "no data" : `${(snapshot.hitRate * 100).toFixed(1)}%`;
		const ceilingState = snapshot.ceiling === 0 ? "unbounded" : snapshot.indexingPaused ? `paused at ceiling ${snapshot.ceiling}` : `open (ceiling ${snapshot.ceiling})`;
		const windowState = snapshot.withinWindow ? "in window" : "outside window";
		return [
			`extractions today: ${snapshot.extractionsToday}`,
			`hit rate: ${hitRate}`,
			`breaker: ${snapshot.breakerState}`,
			`queue depth: ${snapshot.queueDepth}`,
			`ceiling state: ${ceilingState}`,
			`window state: ${windowState}`,
		].join("\n");
	}
	const word = state === "empty" ? "no data" : state;
	return BUDGET_PANEL_LABELS.map((label, index) => (state === "error" && index === 0 && errorReason !== undefined ? `${label}: error: ${errorReason}` : `${label}: ${word}`)).join("\n");
}
