/**
 * `bridge-budget` (D6): extraction-cache key discipline, the daily
 * soft ceiling, the declared bulk windows, and the six-line panel.
 *
 * Proved here against AC-1..AC-5 of the D6 assignment: a second
 * extraction of the same chunk is a cache hit and spends no second
 * extraction count (AC-1); reaching the ceiling pauses indexing while
 * live queries stay admitted (AC-2); bulk work defers outside the
 * declared windows while interactive traffic is always admitted
 * (AC-3); missing or failing counters surface as empty/error panel
 * states with no fabricated numbers (AC-4); and a model-pin change
 * invalidates the previous generation by construction (AC-5).
 */
import { describe, expect, test } from "bun:test";
import {
	assertCeiling,
	bulkWorkAllowed,
	DailyBudget,
	extractionCacheKey,
	ExtractionCache,
	interactiveAdmitted,
	InvalidCeilingError,
	isInWindow,
	renderBudgetPanel,
	BUDGET_PANEL_LABELS,
	type BridgeBudgetSnapshot,
	type BudgetCounters,
	type IndexingWindowDef,
} from "./bridge-budget.ts";
import { budgetRow } from "./fabric/status.ts";

const DAY = "2026-12-05";
const PIN = "model-a@sha256:aaa";
const DIGEST = "chunk-digest-1";

function counters(overrides: Partial<BudgetCounters> = {}): BudgetCounters {
	return { extractions: { [DAY]: 2 }, cacheHits: { [DAY]: 6 }, queueDepth: 3, breakerState: "closed", ...overrides };
}

function snapshot(overrides: Partial<BridgeBudgetSnapshot> = {}): BridgeBudgetSnapshot {
	return {
		day: DAY,
		extractionsToday: 2,
		cacheHitsToday: 6,
		hitRate: 0.75,
		breakerState: "closed",
		queueDepth: 3,
		ceiling: 10,
		indexingPaused: false,
		withinWindow: true,
		...overrides,
	};
}

describe("ExtractionCache", () => {
	test("a second extraction of the same chunk is served from cache and spends no second extraction count (AC-1)", () => {
		const store = new Map<string, string>();
		const cache = new ExtractionCache(store);
		let extractions = 0;
		const extract = (pin: string, digest: string): string => {
			const hit = cache.get(pin, digest);
			if (hit !== null) return hit;
			extractions += 1;
			const value = `extracted:${digest}`;
			cache.set(pin, digest, value);
			return value;
		};
		expect(extract(PIN, DIGEST)).toBe(`extracted:${DIGEST}`);
		expect(extract(PIN, DIGEST)).toBe(`extracted:${DIGEST}`);
		expect(extractions).toBe(1);
		expect(store.size).toBe(1);
	});

	test("a miss returns null, never a stored default (AC-1)", () => {
		const cache = new ExtractionCache();
		expect(cache.get(PIN, DIGEST)).toBeNull();
		expect(cache.get(PIN, "other-digest")).toBeNull();
	});

	test("the cache key is sha256 of pin and chunk digest under the versioned prefix", () => {
		const key = extractionCacheKey(PIN, DIGEST);
		expect(key).toMatch(/^substrate:v1:extract:[0-9a-f]{64}$/);
		expect(key).toBe(extractionCacheKey(PIN, DIGEST));
		expect(extractionCacheKey(PIN, DIGEST)).not.toBe(extractionCacheKey(PIN, "other-digest"));
		expect(extractionCacheKey(PIN, DIGEST)).not.toBe(extractionCacheKey("model-b@sha256:bbb", DIGEST));
	});

	test("a model-pin change invalidates the previous generation: old entries are a miss (AC-5)", () => {
		const cache = new ExtractionCache();
		cache.set(PIN, DIGEST, "extracted-under-model-a");
		expect(cache.get(PIN, DIGEST)).toBe("extracted-under-model-a");
		expect(cache.get("model-b@sha256:bbb", DIGEST)).toBeNull();
	});
});

describe("DailyBudget ceiling", () => {
	test("reaching the ceiling pauses indexing, and the pause is per-day (AC-2)", () => {
		const budget = new DailyBudget(counters({ extractions: { [DAY]: 10 } }), 10);
		expect(budget.isIndexingPaused(DAY)).toBe(true);
		expect(budget.isIndexingPaused("2026-12-06")).toBe(false);
		const under = new DailyBudget(counters({ extractions: { [DAY]: 9 } }), 10);
		expect(under.isIndexingPaused(DAY)).toBe(false);
	});

	test("even while indexing is paused, live queries stay admitted (AC-2)", () => {
		const budget = new DailyBudget(counters({ extractions: { [DAY]: 999 } }), 10);
		expect(budget.isIndexingPaused(DAY)).toBe(true);
		expect(budget.liveQueryAdmitted()).toBe(true);
	});

	test("a ceiling of 0 is unbounded and never pauses; negative, fractional and NaN ceilings refuse with a typed error (AC-2)", () => {
		const unbounded = new DailyBudget(counters({ extractions: { [DAY]: Number.MAX_SAFE_INTEGER } }), 0);
		expect(unbounded.isIndexingPaused(DAY)).toBe(false);
		for (const bad of [-1, 1.5, Number.NaN]) {
			expect(() => new DailyBudget(counters(), bad)).toThrow(InvalidCeilingError);
			expect(() => assertCeiling(bad)).toThrow(InvalidCeilingError);
		}
		expect(assertCeiling(0)).toBe(0);
		expect(assertCeiling(25)).toBe(25);
	});

	test("hit rate is hits over hits-plus-extractions, and null with no data (AC-4)", () => {
		const budget = new DailyBudget(counters(), 10);
		expect(budget.hitRate(DAY)).toBe(6 / 8);
		expect(budget.hitRate("2026-01-01")).toBeNull();
		expect(budget.extractions("2026-01-01")).toBe(0);
	});
});

describe("Indexing windows", () => {
	const windows: readonly IndexingWindowDef[] = [{ startHour: 1, endHour: 5 }];

	test("bulk work is allowed inside the declared window and defers outside it (AC-3)", () => {
		expect(bulkWorkAllowed(windows, 1)).toBe(true);
		expect(bulkWorkAllowed(windows, 3)).toBe(true);
		expect(bulkWorkAllowed(windows, 5)).toBe(false);
		expect(bulkWorkAllowed(windows, 12)).toBe(false);
		expect(isInWindow(windows, 0)).toBe(false);
		expect(isInWindow([], 3)).toBe(false);
	});

	test("interactive traffic is admitted at any hour, inside or outside the window (AC-3)", () => {
		expect(interactiveAdmitted()).toBe(true);
		expect(bulkWorkAllowed(windows, 12)).toBe(false);
		expect(interactiveAdmitted()).toBe(true);
	});

	test("a window that wraps past midnight covers both sides of midnight", () => {
		const overnight: readonly IndexingWindowDef[] = [{ startHour: 22, endHour: 2 }];
		expect(isInWindow(overnight, 23)).toBe(true);
		expect(isInWindow(overnight, 1)).toBe(true);
		expect(isInWindow(overnight, 12)).toBe(false);
	});
});

describe("BudgetPanel", () => {
	test("the success panel is six labelled lines with the snapshot's values", () => {
		const panel = renderBudgetPanel("success", snapshot());
		const lines = panel.split("\n");
		expect(lines).toHaveLength(6);
		expect(BUDGET_PANEL_LABELS).toHaveLength(6);
		expect(lines[0]).toBe("extractions today: 2");
		expect(lines[1]).toBe("hit rate: 75.0%");
		expect(lines[2]).toBe("breaker: closed");
		expect(lines[3]).toBe("queue depth: 3");
		expect(lines[4]).toBe("ceiling state: open (ceiling 10)");
		expect(lines[5]).toBe("window state: in window");
	});

	test("loading, empty and error states carry the state word and no fabricated numbers (AC-4)", () => {
		for (const [state, word] of [["loading", "loading"], ["empty", "no data"], ["error", "error"]] as const) {
			const lines = renderBudgetPanel(state).split("\n");
			expect(lines).toHaveLength(6);
			for (const [index, line] of lines.entries()) expect(line).toBe(`${BUDGET_PANEL_LABELS[index]}: ${word}`);
			expect(renderBudgetPanel(state)).not.toMatch(/\d/);
		}
		expect(renderBudgetPanel("error", null, "counters unavailable")).toContain("error: counters unavailable");
	});

	test("a snapshot with no hits yet shows no data on the hit-rate line, and a hit-rate of null is never zero (AC-4)", () => {
		const panel = renderBudgetPanel("success", snapshot({ hitRate: null, extractionsToday: 0, cacheHitsToday: 0 }));
		expect(panel.split("\n")[1]).toBe("hit rate: no data");
	});

	test("the paused ceiling and the out-of-window state read on the panel", () => {
		const panel = renderBudgetPanel("success", snapshot({ indexingPaused: true, withinWindow: false, ceiling: 4 }));
		expect(panel).toContain("ceiling state: paused at ceiling 4");
		expect(panel).toContain("window state: outside window");
	});
});

describe("fabric budgetRow", () => {
	test("budgetRow carries the bridge-budget entry in the status payload shape", () => {
		expect(budgetRow(snapshot({ indexingPaused: true, withinWindow: false }))).toEqual({
			name: "bridge-budget",
			extractionsToday: 2,
			hitRate: 0.75,
			breakerState: "closed",
			queueDepth: 3,
			paused: true,
			withinWindow: false,
		});
	});

	test("a budget built from counters feeds budgetRow end to end", () => {
		const budget = new DailyBudget(counters({ extractions: { [DAY]: 10 } }), 10);
		const row = budgetRow(budget.snapshot(DAY, { windows: [{ startHour: 1, endHour: 5 }], hour: 3 }));
		expect(row).toMatchObject({ name: "bridge-budget", extractionsToday: 10, paused: true, withinWindow: true });
	});
});
