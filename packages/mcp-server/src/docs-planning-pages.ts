/**
 * The `.planning/` pages of the planning refresh: their keys, hashes and the decision of what changed since the last pass.
 * Pure; `docs-ingest.ts` re-exports it.
 */
import { createHash } from "node:crypto";
import { stripRemoteImages } from "@substrate/corpus";
import type { IngestPage } from "./docs-ingest.ts";
import { planningPageKey } from "./planning-hash-store.ts";

function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * A `.planning/` page read from one planning checkout. It carries the checkout's key (`planningSessionId`); its hash state
 * and its LightRAG document are held under `<checkout>:<path>` (`planningPageKey`).
 */
export type PlanningPage = IngestPage & { checkout: string };

/** Upper bound on pages hashed per poll tick; extra pages are ignored, never fetched. */
const PLANNING_HASH_MAX_PAGES = 200;

/**
 * The stable hash of one poll tick: the sorted `key + sha` pairs, so reorderings do not read as changes and one edited page
 * does. Capped to `maxPages` pairs so a runaway checkout cannot grow the digest input.
 */
export function planningContentHash(pages: readonly PlanningPage[], maxPages: number = PLANNING_HASH_MAX_PAGES): string {
	const pairs = pages
		.map((page) => `${planningPageKey(page.checkout, page.path)}\n${sha256(page.body)}`)
		.sort()
		.slice(0, Math.max(1, maxPages));
	return sha256(pairs.join("\n"));
}

/**
 * Roots a planning scrape sweeps. The whole `.planning/` tree — phase
 * plans ride the same refresh as the project brief — narrowed from the
 * ingest roots so a planning poll never reads `docs/` or `README.md`.
 */
export const PLANNING_SCAN_ROOTS: readonly string[] = [".planning/"];

/**
 * Sanitize one planning page for the vector insert: remote images are
 * stripped (local image paths stay for the gates) and surrounding
 * whitespace is trimmed so trailing-newline churn does not read as a
 * content change. Pure — the gate refusals in `ingestDocs` still apply
 * to the sanitized body before anything uploads.
 */
export function sanitizePlanningBody(body: string): { body: string; stripped: number } {
	const stripped = stripRemoteImages(body);
	return { body: stripped.body.trim(), stripped: stripped.stripped };
}

/**
 * The per-page content hash the incremental update keys on: the sha of
 * the sanitized body, so the trigger and the ingest skip agree on what
 * "unchanged" means.
 */
export function planningPageSha(page: Pick<IngestPage, "body">): string {
	return sha256(sanitizePlanningBody(page.body).body);
}

/**
 * The pages that moved since the last indexed per-page hashes, keyed by {@link planningPageKey}. `previous === null` is the
 * first poll (every page not yet indexed triggers); otherwise only new or changed pages trigger, so an unchanged poll indexes
 * nothing. Pure — the caller owns the sleep between polls and persists the returned `hash`.
 */
export interface PlanningIngestTrigger {
	triggered: boolean;
	/** The roots this decision covers (`PLANNING_SCAN_ROOTS` unless overridden). */
	roots: readonly string[];
	/** Repo paths of the new or changed pages, sorted. A path two checkouts share appears once for each that moved. */
	paths: string[];
	/** The hash-state keys (`planningPageKey`) of those pages, sorted: what selects the pages to ingest. */
	keys: string[];
	/** `planning-initial`, `planning-changed:<n>` or `planning-unchanged`. */
	reason: string;
	/** The tick hash the next poll compares against. */
	hash: string;
}

export function planningIngestTrigger(
	pages: readonly PlanningPage[],
	previous: ReadonlyMap<string, string> | null,
	roots: readonly string[] = PLANNING_SCAN_ROOTS,
): PlanningIngestTrigger {
	const hash = planningContentHash(pages);
	const moved = previous === null ? pages : pages.filter((page) => previous.get(planningPageKey(page.checkout, page.path)) !== planningPageSha(page));
	const paths = moved.map((page) => page.path).sort();
	const keys = moved.map((page) => planningPageKey(page.checkout, page.path)).sort();
	if (previous === null) return { triggered: keys.length > 0, roots, paths, keys, reason: "planning-initial", hash };
	if (keys.length === 0) return { triggered: false, roots, paths, keys, reason: "planning-unchanged", hash };
	return { triggered: true, roots, paths, keys, reason: `planning-changed:${keys.length}`, hash };
}

/**
 * Settle one LightRAG ingest's scrape state from its counts: nothing attempted or nothing failed is `SUCCESS` (an unchanged
 * incremental tick is not a failure), some failures is `PARTIAL`, total failure is `ERROR`.
 */
export function planningScrapeStateForOutcome(total: number, failed: number): "SUCCESS" | "PARTIAL" | "ERROR" {
	if (total === 0 || failed === 0) return "SUCCESS";
	if (failed < total) return "PARTIAL";
	return "ERROR";
}
