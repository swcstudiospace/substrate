/**
 * Brief composition budget (T10): per-section timing, enforced total
 * budget inside the consumer's gateway discipline, and graceful section
 * degradation — never an all-or-nothing timeout at the consumer.
 *
 * Consumer contract: the Ultrathink gateway is ~1.5s fail-open. The
 * composition budget therefore sits INSIDE that envelope
 * (`DEFAULT_BUDGET_MS`, re-exported from `brief-loop-compose.ts`
 * `DEFAULT_GRAPH_BRIEF_BUDGET_MS`, clamped to
 * `GATEWAY_TIMEOUT_MS - GATEWAY_RESERVE_MS`), leaving `GATEWAY_RESERVE_MS`
 * for transport/render after composition. A caller-supplied budget at or
 * above the gateway deadline is clamped to the same ceiling; at or below
 * zero it means "no budget" (brief.ts convention, unchanged).
 *
 * Shed order (declared, `OPTIONAL_SHED_ORDER`): `frontier` is required
 * and is never shed — a brief without position is not a brief. Optional
 * sections shed in this order, which is most-expensive-first by
 * construction: `history` renders one line per node (O(nodes), the
 * largest section), then `drift` (projection snapshot), then `burn`
 * (per-item SLA lines), then `steering` (capped pending list, smallest
 * and most actionable, so it is shed last). Each shed is marked in the
 * brief text and in the budget record; if even `frontier` alone exceeds
 * the budget the brief still arrives, marked degraded — it is never
 * dropped to silence.
 *
 * Warm paths: `warmMarkerFor` is a pure invalidation/warm marker shape
 * consumable by `loop-hotstate.ts` without editing it. It carries the
 * same `frontierCacheKey(graphId)` key and the durable generation the
 * steering fast path checks; a consumer that keeps a hot graph's
 * components warm records the marker, and `isWarmMarkerFresh` replays
 * the generation discipline (generation bump or age beyond TTL means
 * stale, fall back to the durable read). This module never writes the
 * cache itself.
 *
 * Pure: no I/O, no clock reads beyond the injected `clock`, no cache.
 * Every function is fail-open: a throwing section renderer yields an
 * empty section, a degraded record, and a brief that still composes.
 */

import { DEFAULT_GRAPH_BRIEF_BUDGET_MS } from "./brief-loop-compose.ts";
import { frontierCacheKey } from "./loop-hotstate.ts";

/** The graph-loop brief sections, in wave-6 composition order. */
export type BriefSectionName = "frontier" | "history" | "steering" | "burn" | "drift";

/** Sections in composition order. */
export const BRIEF_SECTION_ORDER: readonly BriefSectionName[] = ["frontier", "history", "steering", "burn", "drift"];

/** Sections that are never shed: a brief without frontier position is not a brief. */
export const REQUIRED_SECTIONS: readonly BriefSectionName[] = ["frontier"];

/**
 * Declared shed order for optional sections, most-expensive first by
 * construction (see file header rationale): history (per-node lines),
 * drift, burn, steering (capped, most actionable, shed last).
 */
export const OPTIONAL_SHED_ORDER: readonly BriefSectionName[] = ["history", "drift", "burn", "steering"];

/** The consumer (Ultrathink gateway) fail-open timeout, in milliseconds. */
export const GATEWAY_TIMEOUT_MS = 1500;

/** Headroom reserved inside the gateway for transport/render after composition, in milliseconds. */
export const GATEWAY_RESERVE_MS = 300;

/** The default composition budget: the graph brief budget, inside the gateway envelope. */
export const DEFAULT_BUDGET_MS = DEFAULT_GRAPH_BRIEF_BUDGET_MS;

/** One section's measured composition cost. */
export interface SectionTiming {
	name: BriefSectionName;
	ms: number;
}

/** A rendered section with its measured cost. */
export interface BudgetedSection {
	name: BriefSectionName;
	text: string;
	ms: number;
}

/**
 * The per-section timing record attached to a brief record: what each
 * section cost, what totalled, what was shed to meet the budget, and
 * whether the brief arrived inside the budget.
 */
export interface BriefBudgetRecord {
	graphId: string | null;
	timings: SectionTiming[];
	totalMs: number;
	budgetMs: number;
	gatewayMs: number;
	shedSections: BriefSectionName[];
	withinBudget: boolean;
	degraded: boolean;
	failedSections: BriefSectionName[];
	warm?: WarmMarker;
}

/** Health-surface percentiles for one section, computed over injected records only. */
export interface SectionPercentiles {
	name: BriefSectionName;
	count: number;
	p50Ms: number;
	p95Ms: number;
	maxMs: number;
}

/**
 * A pure warm/invalidation marker for one graph's brief components,
 * consumable by `loop-hotstate.ts`: `cacheKey` is the hotstate frontier
 * key, `generation` is the durable steering generation to check against
 * on read, `markedAtMs` is when the components were kept warm.
 */
export interface WarmMarker {
	graphId: string;
	generation: number;
	sections: readonly BriefSectionName[];
	cacheKey: string;
	markedAtMs: number;
}

/** What {@link composeBudgetedBrief} returns. */
export interface BudgetedBriefResult {
	text: string;
	record: BriefBudgetRecord;
	timings: SectionTiming[];
	budgetMs: number;
	withinBudget: boolean;
	degraded: boolean;
	shedSections: BriefSectionName[];
	failedSections: BriefSectionName[];
}

/** Options for {@link composeBudgetedBrief}. */
export interface BudgetedBriefOptions {
	budgetMs?: number;
	gatewayMs?: number;
	graphId?: string | null;
	generation?: number;
	nowMs?: number;
	clock?: () => number;
}

/**
 * The effective composition budget: the requested budget clamped inside
 * the gateway envelope (`gatewayMs - GATEWAY_RESERVE_MS`). At or below
 * zero the requested budget means "no budget" and is returned unchanged;
 * the default is `DEFAULT_BUDGET_MS`.
 */
export function effectiveBudgetMs(budgetMs?: number, gatewayMs: number = GATEWAY_TIMEOUT_MS): number {
	const requested = budgetMs ?? DEFAULT_BUDGET_MS;
	if (requested <= 0) return requested;
	const ceiling = Math.max(0, gatewayMs - GATEWAY_RESERVE_MS);
	return Math.min(requested, ceiling);
}

/** Sum of section timings, in milliseconds. */
export function totalMs(timings: readonly SectionTiming[]): number {
	return timings.reduce((sum, timing) => sum + timing.ms, 0);
}

/**
 * The most-expensive optional section in a timing set, ties broken by
 * `OPTIONAL_SHED_ORDER`. Returns null when there is no optional section.
 */
export function mostExpensiveOptional(timings: readonly SectionTiming[]): BriefSectionName | null {
	const byName = new Map<BriefSectionName, number>();
	for (const timing of timings) byName.set(timing.name, timing.ms);
	for (const name of OPTIONAL_SHED_ORDER) {
		if (!byName.has(name)) continue;
		let best: BriefSectionName = name;
		for (const candidate of OPTIONAL_SHED_ORDER) {
			const candidateMs = byName.get(candidate);
			if (candidateMs !== undefined && candidateMs > (byName.get(best) ?? -Infinity)) best = candidate;
		}
		return best;
	}
	return null;
}


/**
 * Shed optional sections, in `OPTIONAL_SHED_ORDER`, until the remaining
 * total fits `budgetMs` or only required sections remain. A budget at or
 * below zero means "no budget": nothing sheds. Required sections never
 * shed, even when they alone exceed the budget. Returns the kept
 * sections and the shed names, in shed order.
 */
export function shedToBudget(
	sections: readonly BudgetedSection[],
	budgetMs: number,
): { kept: BudgetedSection[]; shedSections: BriefSectionName[] } {
	const shedSections: BriefSectionName[] = [];
	if (budgetMs <= 0) return { kept: [...sections], shedSections };
	const shed = new Set<BriefSectionName>();
	const remaining = (): number =>
		sections.reduce((sum, section) => (shed.has(section.name) ? sum : sum + section.ms), 0);
	for (const name of OPTIONAL_SHED_ORDER) {
		if (remaining() <= budgetMs) break;
		if ((REQUIRED_SECTIONS as readonly BriefSectionName[]).includes(name)) continue;
		if (!sections.some((section) => section.name === name)) continue;
		shed.add(name);
		shedSections.push(name);
	}
	return { kept: sections.filter((section) => !shed.has(section.name)), shedSections };
}

/**
 * Render each section thunk under the clock, recording `{ name, ms }`
 * per section. A throwing thunk yields an empty section; timing is
 * still recorded. Timings are returned in `BRIEF_SECTION_ORDER`.
 */
export function timeSections(
	renderers: Readonly<Partial<Record<BriefSectionName, () => string>>>,
	clock: () => number = Date.now,
): { sections: BudgetedSection[]; timings: SectionTiming[]; failedSections: BriefSectionName[] } {
	const sections: BudgetedSection[] = [];
	const failedSections: BriefSectionName[] = [];
	for (const name of BRIEF_SECTION_ORDER) {
		const render = renderers[name];
		if (render === undefined) continue;
		const started = clock();
		let text = "";
		try {
			text = render();
		} catch {
			failedSections.push(name);
			text = "";
		}
		const ms = Math.max(0, clock() - started);
		sections.push({ name, text, ms });
	}
	return { sections, timings: sections.map((section) => ({ name: section.name, ms: section.ms })), failedSections };
}

/**
 * Build the budget record for one composition: timings, total, budget,
 * shed set, and whether the brief arrived inside the budget. The budget
 * is the effective (gateway-clamped) budget.
 */
export function buildBriefBudgetRecord(
	sections: readonly BudgetedSection[],
	options: { budgetMs?: number; gatewayMs?: number; graphId?: string | null; failedSections?: readonly BriefSectionName[]; warm?: WarmMarker } = {},
): BriefBudgetRecord {
	const gatewayMs = options.gatewayMs ?? GATEWAY_TIMEOUT_MS;
	const budgetMs = effectiveBudgetMs(options.budgetMs, gatewayMs);
	const timings = sections.map((section) => ({ name: section.name, ms: section.ms }));
	const total = totalMs(timings);
	const { shedSections } = shedToBudget(sections, budgetMs);
	const withinBudget = budgetMs <= 0 || total - shedSections.reduce((sum, name) => sum + (timings.find((t) => t.name === name)?.ms ?? 0), 0) <= budgetMs;
	const failedSections = [...(options.failedSections ?? [])];
	const record: BriefBudgetRecord = {
		graphId: options.graphId ?? null,
		timings,
		totalMs: total,
		budgetMs,
		gatewayMs,
		shedSections,
		withinBudget,
		degraded: shedSections.length > 0 || failedSections.length > 0 || !withinBudget,
		failedSections,
	};
	if (options.warm !== undefined) record.warm = options.warm;
	return record;
}

/**
 * Compose the budgeted brief: time each section, shed optional sections
 * in the declared order until the total fits the effective budget, join
 * kept sections in wave-6 order with `"\n\n"`, and mark any shed in the
 * text. Never throws and never returns silence: even a lone required
 * section over budget arrives, marked degraded.
 */
export function composeBudgetedBrief(
	renderers: Readonly<Partial<Record<BriefSectionName, () => string>>>,
	options: BudgetedBriefOptions = {},
): BudgetedBriefResult {
	const clock = options.clock ?? Date.now;
	const { sections, failedSections } = timeSections(renderers, clock);
	const warm =
		options.graphId !== null && options.graphId !== undefined && options.graphId !== ""
			? warmMarkerFor(options.graphId, options.generation ?? 0, sections.map((section) => section.name), options.nowMs ?? Date.now())
			: undefined;
	const record = buildBriefBudgetRecord(sections, { ...options, failedSections, ...(warm !== undefined ? { warm } : {}) });
	const { kept } = shedToBudget(sections, record.budgetMs);
	const parts = kept.map((section) => section.text).filter((text) => text !== "");
	let text = parts.join("\n\n");
	if (record.shedSections.length > 0) {
		const line = `Degraded: shed ${record.shedSections.join(", ")} to meet brief budget ${record.budgetMs}ms (total ${record.totalMs}ms)`;
		text = text === "" ? line : `${text}\n\n${line}`;
	}
	return {
		text,
		record,
		timings: record.timings,
		budgetMs: record.budgetMs,
		withinBudget: record.withinBudget,
		degraded: record.degraded,
		shedSections: record.shedSections,
		failedSections: record.failedSections,
	};
}

/** Nearest-rank percentile over a sorted-ascending sample. Empty samples never occur: callers skip empty groups. */
function nearestRank(sortedAscending: readonly number[], percentile: number): number {
	const rank = Math.max(1, Math.ceil((percentile / 100) * sortedAscending.length));
	return sortedAscending[Math.min(rank, sortedAscending.length) - 1] ?? 0;
}

/**
 * Health-surface percentiles: p50/p95 (nearest-rank) and max per
 * section, computed over the injected records only. Records carrying no
 * samples for a section contribute nothing for that section, and an
 * empty record list yields no rows — data is never invented.
 */
export function computeSectionPercentiles(records: readonly BriefBudgetRecord[]): SectionPercentiles[] {
	const samples = new Map<BriefSectionName, number[]>();
	const order: BriefSectionName[] = [];
	for (const record of records) {
		for (const timing of record.timings) {
			if (!Number.isFinite(timing.ms)) continue;
			if (!samples.has(timing.name)) {
				samples.set(timing.name, []);
				order.push(timing.name);
			}
			samples.get(timing.name)?.push(timing.ms);
		}
	}
	return order.map((name) => {
		const values = [...(samples.get(name) ?? [])].sort((a, b) => a - b);
		return {
			name,
			count: values.length,
			p50Ms: nearestRank(values, 50),
			p95Ms: nearestRank(values, 95),
			maxMs: values.at(-1) ?? 0,
		};
	});
}

/**
 * A pure warm marker for one graph: the hotstate frontier key plus the
 * durable generation the reader must check, and when the components
 * were kept warm. Consumable by `loop-hotstate.ts` (`cacheFrontier` /
 * `frontierInvalidator`) without editing it; this module writes nothing.
 */
export function warmMarkerFor(
	graphId: string,
	generation: number,
	sections: readonly BriefSectionName[],
	markedAtMs: number = Date.now(),
): WarmMarker {
	return { graphId, generation, sections: [...sections], cacheKey: frontierCacheKey(graphId), markedAtMs };
}

/**
 * Generation-discipline freshness for a warm marker: fresh only when
 * the durable generation still matches and the marker is no older than
 * `maxStaleMs` at `nowMs`. A mismatch is a miss, never a failure.
 */
export function isWarmMarkerFresh(marker: WarmMarker, currentGeneration: number, nowMs: number, maxStaleMs: number): boolean {
	if (marker.generation !== currentGeneration) return false;
	return nowMs - marker.markedAtMs <= maxStaleMs;
}

/**
 * Consumer-side receipt under gateway discipline: the brief is always
 * received (composition is fail-open), never silence. `timedOutSilence`
 * is always false; when the composition total exceeds the gateway the
 * brief still arrives degraded, marked by `withinGateway`.
 */
export function receiveBriefWithinGateway(
	result: BudgetedBriefResult,
	gatewayMs: number = GATEWAY_TIMEOUT_MS,
): { received: true; text: string; latencyMs: number; withinGateway: boolean; timedOutSilence: false } {
	return {
		received: true,
		text: result.text,
		latencyMs: result.record.totalMs,
		withinGateway: result.record.totalMs <= gatewayMs,
		timedOutSilence: false,
	};
}
