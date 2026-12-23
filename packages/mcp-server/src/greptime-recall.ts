/**
 * The greptime recall leg (v1.17 phase 113, MF7). A memory search offers the caller's own recent graph events that name a query term, for
 * the graphs its served entries belong to. The leg sits behind `SUBSTRATE_RECALL_GREPTIME` (default off) and never throws. The caller reads
 * the rows (`readLedgerBounded`, under the ledger budget). Every row is reduced by `reduceEvent` before it is matched or offered, so the
 * redaction and the summary cap that the ledger reads apply here too. This module matches, filters, caps and dedupes; it reads nothing.
 */
import { reduceEvent, type ReducedEvent } from "./memory-graph.ts";
import type { DerivedMemoryHit } from "./memory-recall.ts";
import type { MergedMemoryResults } from "./memory-search.ts";
import { normalizeRecallText } from "./anda/wiring.ts";

// XFD-76 mode/gate lives in the leaf `greptime-mode.ts` (config imports it without pulling this stack in); re-exported here for existing callers.
export { assertGreptimeEnforceAllowed, greptimeEvidenceRow, parseGreptimeRecallMode, RECORDED_GREPTIME_SOAK_ROWS, resolveGreptimeRecallMode, type GreptimeRecallMode } from "./greptime-mode.ts";

/** The newest events read per served graph. */
export const GREPTIME_RECALL_ROWS = 100;
/** The most served graphs read in one search. */
export const GREPTIME_RECALL_MAX_GRAPHS = 3;
/** The most events one search may offer. */
export const GREPTIME_RECALL_MAX_HITS = 5;
const TERM_MIN_CHARS = 3;
const TERM_MAX = 8;

/** The distinct query terms of at least three letters or digits, lowercased, at most eight. */
export function queryTerms(query: string): string[] {
	const terms = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((term) => term.length >= TERM_MIN_CHARS);
	return [...new Set(terms)].slice(0, TERM_MAX);
}

/**
 * The reduced events that belong to `surface` and whose reduced summary names a query term, in the order the rows came (newest first), at
 * most `max`. A row that reduces to no id is skipped.
 */
export function greptimeEventsFor(rows: readonly Record<string, unknown>[], query: string, surface: string, max: number): ReducedEvent[] {
	const terms = queryTerms(query);
	if (terms.length === 0 || max <= 0) return [];
	const events: ReducedEvent[] = [];
	for (const row of rows) {
		const event = reduceEvent(row);
		if (event.id === "" || event.surface !== surface) continue;
		const haystack = event.summary.toLowerCase();
		if (!terms.some((term) => haystack.includes(term))) continue;
		events.push(event);
		if (events.length >= max) break;
	}
	return events;
}

/**
 * The derived hits for `events`: each is deduped by id and by normalised text against everything already served, and at most
 * {@link GREPTIME_RECALL_MAX_HITS} are offered. Each carries its bank and its kind.
 */
export function greptimeAdditions(served: Pick<MergedMemoryResults, "entries" | "derived">, events: readonly ReducedEvent[]): DerivedMemoryHit[] {
	const seenIds = new Set<string>([...served.entries.map((entry) => entry.id), ...served.derived.map((hit) => hit.id)]);
	const seenTexts = new Set<string>([...served.entries.map((entry) => normalizeRecallText(entry.text)), ...served.derived.map((hit) => normalizeRecallText(hit.text))]);
	const additions: DerivedMemoryHit[] = [];
	for (const event of events) {
		if (additions.length >= GREPTIME_RECALL_MAX_HITS) break;
		const key = normalizeRecallText(event.summary);
		if (seenIds.has(event.id) || seenTexts.has(key)) continue;
		seenIds.add(event.id);
		seenTexts.add(key);
		additions.push({
			bank: "greptime",
			id: event.id,
			text: event.summary,
			derived: true,
			tags: ["greptime:agent_events", ...(event.kind === "" ? [] : [`kind:${event.kind}`])],
		});
	}
	return additions;
}
