/**
 * XFD-79 (Phase 136): golden-question recall eval harness — report-only.
 *
 * Fixed fixtures (questions with the ids each plane must surface) are judged
 * against an injected per-plane port. The harness reports per-plane hit
 * counts and turns any drop below the recorded baseline into a LABELED
 * finding (`kind: "regression"`), never a silent pass and never a throw:
 * report-only by design, so CI reads the finding rather than a crash. A plane
 * whose port fails (a live twin leg that is down) is skipped clean — listed
 * under `skippedPlanes`, contributing no finding and no hits.
 */
import type { RecallSourceName } from "./anda/recall-compose.ts";

/** The planes the golden set judges: the compose fan-out plus the greptime leg. */
export type GoldenPlane = RecallSourceName | "greptime";

/** Every judged plane, in report order. */
export const GOLDEN_PLANES: readonly GoldenPlane[] = ["anda", "index", "hindsight", "lightrag", "greptime"];

/** One fixed golden question: per plane, the ids that count as hits when present in that plane's top K. */
export interface GoldenRecallFixture {
	query: string;
	expected: Partial<Record<GoldenPlane, readonly string[]>>;
}

/**
 * The standing golden set (XFD-79 fixtures). Ids are the plane-local ids the
 * twin legs serve for these fixed questions; the harness judges presence in
 * the top K, so a fixture only earns a hit when the plane actually surfaces it.
 */
export const GOLDEN_RECALL_FIXTURES: readonly GoldenRecallFixture[] = [
	{
		query: "deploy freeze policy",
		expected: {
			anda: ["anda-deploy-freeze"],
			index: ["idx-deploy-freeze"],
			hindsight: ["hind-deploy-freeze"],
			lightrag: ["lr-deploy-freeze"],
			greptime: ["grep-deploy-freeze"],
		},
	},
	{
		query: "memory recall budget",
		expected: {
			anda: ["anda-recall-budget"],
			index: ["idx-recall-budget"],
			hindsight: ["hind-recall-budget"],
			lightrag: ["lr-recall-budget"],
		},
	},
	{
		query: "provenance anchor proof",
		expected: {
			index: ["idx-anchor-proof"],
			hindsight: ["hind-anchor-proof"],
			greptime: ["grep-anchor-proof"],
		},
	},
];

/** The per-plane leg: the top ids it returns for one query, best first. It may reject; a rejection skips the plane clean. */
export interface GoldenPlanePort {
	topIds(plane: GoldenPlane, query: string, k: number): Promise<readonly string[]>;
}

/** One labeled eval finding. A regression is a finding, never a silent pass. */
export interface GoldenFinding {
	kind: "regression";
	plane: GoldenPlane;
	detail: string;
	baselineHits: number;
	actualHits: number;
}

/** One plane's tally over the golden set. */
export interface GoldenPlaneTally {
	plane: GoldenPlane;
	hits: number;
	expected: number;
	queries: number;
}

/** The report-only outcome of one eval run. */
export interface GoldenEvalReport {
	perPlane: GoldenPlaneTally[];
	findings: GoldenFinding[];
	skippedPlanes: GoldenPlane[];
	regressions: number;
}

/** The most ids per plane answer judged, unless the caller says otherwise. */
export const GOLDEN_RECALL_TOP_K = 5;

/**
 * Run the golden set against `port` and compare per-plane hit counts with
 * `baseline` (hits per plane). A plane below baseline yields one labeled
 * `regression` finding. A rejecting plane is skipped clean. Never throws for
 * a regression or a down leg — report-only.
 */
export async function evaluateGoldenRecall(
	port: GoldenPlanePort,
	baseline: Readonly<Partial<Record<GoldenPlane, number>>>,
	fixtures: readonly GoldenRecallFixture[] = GOLDEN_RECALL_FIXTURES,
	topK: number = GOLDEN_RECALL_TOP_K,
): Promise<GoldenEvalReport> {
	const tallies = new Map<GoldenPlane, GoldenPlaneTally>(GOLDEN_PLANES.map((plane) => [plane, { plane, hits: 0, expected: 0, queries: 0 }]));
	const skipped = new Set<GoldenPlane>();
	for (const plane of GOLDEN_PLANES) {
		const tally = tallies.get(plane);
		if (tally === undefined) continue;
		for (const fixture of fixtures) {
			const expected = fixture.expected[plane];
			if (expected === undefined || expected.length === 0) continue;
			// Count every fixture in the denominator even once the plane is
			// down: a skipped plane reports the full golden denominator, not
			// the partial prefix that ran before it failed.
			tally.queries += 1;
			tally.expected += expected.length;
			if (skipped.has(plane)) continue;
			let ids: readonly string[];
			try {
				ids = await port.topIds(plane, fixture.query, topK);
			} catch {
				skipped.add(plane);
				tally.hits = 0;
				continue;
			}
			const top = new Set(ids.slice(0, topK));
			for (const id of expected) {
				if (top.has(id)) tally.hits += 1;
			}
		}
	}
	const perPlane = GOLDEN_PLANES.map((plane) => tallies.get(plane) ?? { plane, hits: 0, expected: 0, queries: 0 });
	const findings: GoldenFinding[] = [];
	for (const tally of perPlane) {
		if (skipped.has(tally.plane)) continue;
		// No recorded baseline for the plane: nothing to regress from, so no
		// finding — never manufacture a perfect-score baseline.
		const baselineHits = baseline[tally.plane];
		if (baselineHits === undefined) continue;
		if (tally.hits < baselineHits) {
			findings.push({
				kind: "regression",
				plane: tally.plane,
				detail: `golden recall regression on ${tally.plane}: ${tally.hits} hits below baseline ${baselineHits}`,
				baselineHits,
				actualHits: tally.hits,
			});
		}
	}
	return { perPlane, findings, skippedPlanes: GOLDEN_PLANES.filter((plane) => skipped.has(plane)), regressions: findings.length };
}
