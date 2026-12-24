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
import type { DbEndpointSettings } from "./config.ts";

/** The planes the golden set judges: the compose fan-out plus the greptime leg. */
export type GoldenPlane = RecallSourceName | "greptime";

/** Every judged plane, in report order. */
export const GOLDEN_PLANES: readonly GoldenPlane[] = ["anda", "index", "hindsight", "lightrag", "greptime"];

/**
 * The eval planes the environment points anywhere but loopback. The twin variable is the operator's word; the
 * configured endpoints have to bear it out before anything is read.
 */
export function remoteGoldenPlanes(env: Record<string, string | undefined>, classes: Pick<DbEndpointSettings, "anda" | "hindsight" | "lightrag">): GoldenPlane[] {
	const urls = [
		["anda", env.ANDA_NEXUS_URL?.trim() || env.ANDA_BRAIN_URL?.trim()],
		["hindsight", env.HINDSIGHT_URL?.trim()],
		["lightrag", env.SUBSTRATE_LIGHTRAG_URL?.trim() || env.LIGHTRAG_URL?.trim()],
	] as const;
	return urls.flatMap(([plane, url]) => (url && classes[plane] !== "loopback" ? [plane] : []));
}

/** One fixed golden question: per plane, the ids that count as hits when present in that plane's top K. */
export interface GoldenRecallFixture {
	query: string;
	expected: Partial<Record<GoldenPlane, readonly string[]>>;
}

/**
 * The standing golden set (XFD-79 fixtures). Empty until ids are verified
 * against a live plane serving them: shipping invented ids as the default
 * set would report permanent regressions (or zero hits) against any real
 * port. Callers wire the eval to their own verified fixtures instead; the
 * harness judges presence in the top K, so a fixture only earns a hit when
 * the plane actually surfaces it.
 */
export const GOLDEN_RECALL_FIXTURES: readonly GoldenRecallFixture[] = [];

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
/** Per-call deadline for one `port.topIds`: a hung leg skips clean instead of blocking the eval forever. */
export const GOLDEN_RECALL_CALL_TIMEOUT_MS = 10_000;

async function topIdsWithin(port: GoldenPlanePort, plane: GoldenPlane, query: string, topK: number, timeoutMs: number): Promise<readonly string[]> {
	// The port is called exactly once here; its promise is wrapped in a settled outcome up front, so a
	// rejection landing after the timeout is consumed and can never surface as an unhandled rejection.
	// `timeoutMs` ≤ 0 or NaN is already expired (immediate timeout); only an infinite deadline is unbounded.
	if (timeoutMs !== Number.POSITIVE_INFINITY && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) throw new Error("golden recall: plane call timed out");
	let started: Promise<readonly string[]>;
	try {
		started = Promise.resolve(port.topIds(plane, query, topK));
	} catch (error) {
		started = Promise.reject(error);
	}
	const settled = started.then(
		(value) => ({ kind: "value" as const, value }),
		(error: unknown) => ({ kind: "error" as const, error }),
	);
	if (timeoutMs === Number.POSITIVE_INFINITY) {
		const outcome = await settled;
		if (outcome.kind === "error") throw outcome.error;
		return outcome.value;
	}
	const EXPIRED = Symbol("golden-recall-deadline");
	let resolveExpired!: (value: typeof EXPIRED) => void;
	const expired = new Promise<typeof EXPIRED>((resolve) => {
		resolveExpired = resolve;
	});
	// Finite deadlines above the setTimeout ceiling (2^31-1 ms, ~24.8 days) overflow to an immediate fire in
	// Node/Bun; schedule in chunks (as recall-compose withinDeadline does) so a multi-week deadline is honoured, not unbounded.
	// Ref'd while awaited so a hung plane that is the only pending handle cannot let the process exit before the deadline.
	const MAX_TIMEOUT_MS = 2_147_483_647;
	let handle!: ReturnType<typeof setTimeout>;
	let remainingMs = timeoutMs;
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
		if (raced === EXPIRED) throw new Error("golden recall: plane call timed out");
		if (raced.kind === "error") throw raced.error;
		return raced.value;
	} finally {
		clearTimeout(handle);
	}
}

export async function evaluateGoldenRecall(
	port: GoldenPlanePort,
	baseline: Readonly<Partial<Record<GoldenPlane, number>>>,
	fixtures: readonly GoldenRecallFixture[] = GOLDEN_RECALL_FIXTURES,
	topK: number = GOLDEN_RECALL_TOP_K,
	timeoutMs: number = GOLDEN_RECALL_CALL_TIMEOUT_MS,
): Promise<GoldenEvalReport> {
	const effectiveTopK = topK === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : Number.isFinite(topK) && topK > 0 ? Math.max(1, Math.floor(topK)) : 0;
	// A misconfigured topK (≤0/NaN) makes hits impossible: skip/no-op whole rather than manufacturing regressions. +Infinity is unbounded, not misconfigured.
	if (effectiveTopK === 0) {
		return {
			perPlane: GOLDEN_PLANES.map((plane) => ({ plane, hits: 0, expected: 0, queries: 0 })),
			findings: [],
			skippedPlanes: [...GOLDEN_PLANES],
			regressions: 0,
		};
	}
	const tallies = new Map<GoldenPlane, GoldenPlaneTally>(GOLDEN_PLANES.map((plane) => [plane, { plane, hits: 0, expected: 0, queries: 0 }]));
	const skipped = new Set<GoldenPlane>();
	for (const plane of GOLDEN_PLANES) {
		const tally = tallies.get(plane);
		if (tally === undefined) continue;
		for (const fixture of fixtures) {
			const expected = fixture.expected[plane];
			if (expected === undefined || expected.length === 0) continue;
			// Only fixtures actually queried count in the denominator; hits
			// observed before a mid-run failure are preserved, and fixtures
			// never reached after the failure are not counted.
			if (skipped.has(plane)) continue;
			let top: Set<string>;
			try {
				const ids = await topIdsWithin(port, plane, fixture.query, effectiveTopK, timeoutMs);
				if (!Array.isArray(ids)) throw new Error(`golden recall: plane ${plane} returned non-array ids`);
				top = new Set(ids.slice(0, effectiveTopK));
			} catch {
				skipped.add(plane);
				continue;
			}
			// Count only fixtures actually answered, so a failed fixture does not inflate the
			// denominator asymmetrically across planes in the same report.
			tally.queries += 1;
			tally.expected += expected.length;
			for (const id of expected) {
				if (top.has(id)) tally.hits += 1;
			}
		}
	}
	// No probe for a baselined-but-never-queried plane: probing it with a fixture query that does
	// not expect it proves nothing (a throw there may mean "cannot answer this query", not "down",
	// and a healthy empty answer is no evidence for the baseline), so it is neither skipped nor
	// regressed — absence of fixtures for the plane is absence of evidence, handled below.
	const perPlane = GOLDEN_PLANES.map((plane) => tallies.get(plane) ?? { plane, hits: 0, expected: 0, queries: 0 });
	const findings: GoldenFinding[] = [];
	for (const tally of perPlane) {
		if (skipped.has(tally.plane)) continue;
		// No recorded baseline for the plane: nothing to regress from, so no
		// finding — never manufacture a perfect-score baseline.
		const baselineHits = baseline[tally.plane];
		if (baselineHits === undefined) continue;
		// Never queried (empty default fixtures, or no fixture expected this
		// plane): hits 0 is absence of evidence, not a drop below baseline.
		if (tally.queries === 0 || tally.expected === 0) continue;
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
