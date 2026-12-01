/**
 * Projection ingest lag, per project (Phase 93).
 *
 * Phase 92 gave every ingested file a provenance sidecar (`prov_generated_at`,
 * `prov_class`) and recall carries it inline as `generated-at` / `ingested-at`
 * / `class` (`toFileProvenance`). This module reads those instants — it never
 * re-derives them from checksums, sequences or the store — and turns them into
 * the two things the SLOs need:
 *
 * - per-project lag: `now` minus `generated-at` of the newest *unreflected*
 *   projection change, i.e. a change noted with a `generated-at` newer than
 *   anything ingest has reflected for that project;
 * - end-to-end file-change-to-graph latency: `ingested-at` minus
 *   `generated-at` of one reflected change, recorded on the histogram whose
 *   edge is the SLO itself.
 *
 * `project` is a configured repo name, bounded like `dataset` and `plane` —
 * never a caller-minted id — so it needs no series cap. The registry series
 * stay unlabelled (one worst-lag gauge, one unlabelled latency histogram, one
 * outcome counter); the per-project detail lives in the tracker's map and is
 * read through `readIngestLag`, which is report-only and fail-open: unknown
 * projects read as `lagMs: null`, and nothing here ever throws.
 */
import { type MetricRegistry, cleanAttributes } from "./metrics.ts";

/** p95 of file-change-to-graph latency stays at or under 5 minutes. */
export const INGEST_P95_SLO_MS = 5 * 60 * 1000;

/**
 * A project whose newest unreflected change is this old is labelled `stale`
 * (`degraded: true` on the reading). The label is report-only: withholding a
 * stale brief is default off, so a stale reading never refuses an answer.
 */
export const INGEST_STALE_MS = 15 * 60 * 1000;

/** Worst per-project lag, seconds; no point until a change is waiting. */
export const INGEST_LAG_METRIC = "substrate.corpus.ingest_lag_seconds";
/** End-to-end file-change-to-graph latency, milliseconds. */
export const INGEST_LATENCY_METRIC = "substrate.corpus.ingest.duration";
/** Reflected changes and ingest failures, by closed outcome. */
export const INGEST_TOTAL_METRIC = "substrate.corpus.ingest.total";
/** Bounded plane retries spent on drift-suspect batches. */
export const INGEST_RETRIES_METRIC = "substrate.corpus.ingest.retries";
/** Changes noted but not yet reflected, all projects. */
export const INGEST_BACKLOG_METRIC = "substrate.corpus.ingest.backlog";

/**
 * The latency histogram's edges. `INGEST_P95_SLO_MS` is a boundary on purpose,
 * for the same reason `800` is one of `LATENCY_BUCKETS_MS`: the p95 objective
 * is decided by the exact share at or below its own edge
 * (`exactFractionAtOrBelow`), not by interpolation inside a bucket.
 */
export const INGEST_LATENCY_BUCKETS_MS: readonly number[] = [
	25, 50, 100, 250, 500, 1000, 2500, 5000, 15000, 60000, INGEST_P95_SLO_MS,
];

/** The closed outcomes of `substrate.corpus.ingest.total`: reflected, or failed to reflect. */
export const INGEST_OUTCOMES = ["success", "error"] as const;
export type IngestOutcome = (typeof INGEST_OUTCOMES)[number];

/**
 * One project's lag reading. `lagMs` is null when nothing is waiting (or the
 * project is unknown); `asOf` is the newest unreflected `generated-at` as
 * written, or null with no waiting change; `degraded` is the stale label.
 */
export interface IngestLagReading {
	lagMs: number | null;
	asOf: string | null;
	degraded: boolean;
}

/** One project's counts: reflected, waiting, failed, and retries spent. */
export interface IngestLagCounts {
	success: number;
	backlog: number;
	error: number;
	retries: number;
}

interface ProjectLag {
	/** Newest unreflected `generated-at`, ms since epoch, or null when clear. */
	newestMs: number | null;
	/** The same instant as written, echoed back as `asOf`. */
	newestIso: string | null;
	/** `generated-at` values noted while already reflected; reset on ingest. */
	waiting: number;
	/** Highest `generated-at` ingest has reflected, ms since epoch. */
	reflectedMs: number | null;
	success: number;
	error: number;
	retries: number;
}

/** A Phase 92 instant as written, or null when the header carried none. */
function instantMs(value: string | null | undefined): number | null {
	if (typeof value !== "string" || value.length === 0) return null;
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? ms : null;
}

function blank(): ProjectLag {
	return { newestMs: null, newestIso: null, waiting: 0, reflectedMs: null, success: 0, error: 0, retries: 0 };
}

const FAIL_OPEN_READING: IngestLagReading = { lagMs: null, asOf: null, degraded: false };

/**
 * Per-project ingest lag, read from Phase 92 provenance instants.
 *
 * The ingest path calls `noteChange` when it sees a projection header's
 * `generated-at` and `noteIngested` when the plane reflects it (carrying the
 * row's `generated-at` and `ingested-at`); `noteError` / `noteRetry` count
 * what did not reflect first try. All four are instrumentation: invalid input
 * is ignored, never thrown. A registry is optional — without one the tracker
 * still answers `readIngestLag`, it just exports nothing.
 */
export class IngestLagTracker {
	private readonly projects = new Map<string, ProjectLag>();

	constructor(private readonly registry: MetricRegistry | null = null) {}

	/** One projection change seen with this `generated-at` (the header instant as written). */
	noteChange(project: string, generatedAt: string | null): void {
		try {
			if (typeof project !== "string" || project.length === 0) return;
			const at = instantMs(generatedAt);
			if (at === null) return;
			const state = this.projects.get(project) ?? blank();
			if (state.reflectedMs !== null && at <= state.reflectedMs) {
				this.projects.set(project, state);
				return;
			}
			if (state.newestMs === null || at >= state.newestMs) {
				state.newestMs = at;
				state.newestIso = typeof generatedAt === "string" ? generatedAt : null;
			}
			state.waiting += 1;
			this.projects.set(project, state);
		} catch {
			// Fail-open: instrumentation never breaks the ingest it measures.
		}
	}

	/**
	 * One change reflected by the plane. Records the end-to-end latency
	 * (`ingested-at` minus `generated-at`, both Phase 92 fields as written)
	 * and clears every change at or below the reflected instant.
	 */
	noteIngested(project: string, generatedAt: string | null, ingestedAt: string | null): void {
		try {
			if (typeof project !== "string" || project.length === 0) return;
			const generatedMs = instantMs(generatedAt);
			const ingestedMs = instantMs(ingestedAt);
			const state = this.projects.get(project) ?? blank();
			state.success += 1;
			if (generatedMs !== null && (state.reflectedMs === null || generatedMs > state.reflectedMs)) {
				state.reflectedMs = generatedMs;
			}
			if (generatedMs !== null && state.newestMs !== null && generatedMs >= state.newestMs) {
				state.newestMs = null;
				state.newestIso = null;
				state.waiting = 0;
			} else if (state.waiting > 0) {
				state.waiting -= 1;
			}
			this.projects.set(project, state);
			if (generatedMs !== null && ingestedMs !== null && ingestedMs >= generatedMs) {
				this.registry
					?.histogram(INGEST_LATENCY_METRIC, {
						description: "End-to-end file-change-to-graph latency",
						unit: "ms",
						bounds: INGEST_LATENCY_BUCKETS_MS,
					})
					.record(ingestedMs - generatedMs, cleanAttributes({}));
			}
			this.registry
				?.counter(INGEST_TOTAL_METRIC, { description: "Projection changes reflected or failed", unit: "{change}" })
				.add(1, cleanAttributes({ outcome: "success" }));
		} catch {
			// Fail-open: instrumentation never breaks the ingest it measures.
		}
	}

	/** One change that failed to reflect (a refused or unavailable plane write). */
	noteError(project: string): void {
		try {
			if (typeof project !== "string" || project.length === 0) return;
			const state = this.projects.get(project) ?? blank();
			state.error += 1;
			this.projects.set(project, state);
			this.registry
				?.counter(INGEST_TOTAL_METRIC, { description: "Projection changes reflected or failed", unit: "{change}" })
				.add(1, cleanAttributes({ outcome: "error" }));
		} catch {
			// Fail-open: instrumentation never breaks the ingest it measures.
		}
	}

	/** One bounded plane retry spent on a drift-suspect batch. */
	noteRetry(project: string): void {
		try {
			if (typeof project !== "string" || project.length === 0) return;
			const state = this.projects.get(project) ?? blank();
			state.retries += 1;
			this.projects.set(project, state);
			this.registry
				?.counter(INGEST_RETRIES_METRIC, { description: "Bounded plane retries on drift-suspect batches", unit: "{retry}" })
				.add(1, cleanAttributes({}));
		} catch {
			// Fail-open: instrumentation never breaks the ingest it measures.
		}
	}

	/**
	 * Installs the two unlabelled gauges on the registry: the worst per-project
	 * lag in seconds (no point until a change is waiting) and the total waiting
	 * count. Computed at snapshot time, so a lag nobody polls still grows.
	 */
	observeWorstLag(now: () => number = Date.now): void {
		try {
			if (this.registry === null) return;
			const lag = this.registry.gauge(INGEST_LAG_METRIC, {
				description: "Worst per-project projection ingest lag",
				unit: "s",
			});
			lag.observe = () => {
				const worst = this.worstMs(now());
				return worst === null ? null : worst / 1000;
			};
			const backlog = this.registry.gauge(INGEST_BACKLOG_METRIC, {
				description: "Projection changes noted but not yet reflected",
				unit: "{change}",
			});
			backlog.observe = () => {
				let total = 0;
				for (const state of this.projects.values()) total += state.waiting;
				return total;
			};
		} catch {
			// Fail-open: instrumentation never breaks the ingest it measures.
		}
	}

	/** The worst waiting lag across projects, ms, or null when nothing waits. Never throws. */
	worstMs(nowMs: number = Date.now()): number | null {
		try {
			let worst: number | null = null;
			for (const state of this.projects.values()) {
				if (state.newestMs === null) continue;
				const lag = Math.max(0, nowMs - state.newestMs);
				if (worst === null || lag > worst) worst = lag;
			}
			return worst;
		} catch {
			return null;
		}
	}

	/** One project's counts. Never throws; unknown projects read zero. */
	counts(project: string): IngestLagCounts {
		try {
			const state = typeof project === "string" ? this.projects.get(project) : undefined;
			if (state === undefined) return { success: 0, backlog: 0, error: 0, retries: 0 };
			return { success: state.success, backlog: state.waiting, error: state.error, retries: state.retries };
		} catch {
			return { success: 0, backlog: 0, error: 0, retries: 0 };
		}
	}

	/** One project's reading. Never throws; the standalone `readIngestLag` delegates here. */
	read(project: string, nowMs: number = Date.now()): IngestLagReading {
		try {
			if (typeof project !== "string" || project.length === 0) return { ...FAIL_OPEN_READING };
			if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) return { ...FAIL_OPEN_READING };
			const state = this.projects.get(project);
			if (state === undefined || state.newestMs === null) return { ...FAIL_OPEN_READING };
			const lagMs = Math.max(0, nowMs - state.newestMs);
			return { lagMs, asOf: state.newestIso, degraded: lagMs >= INGEST_STALE_MS };
		} catch {
			return { ...FAIL_OPEN_READING };
		}
	}
}

/**
 * One project's lag reading (the package's lag-read function): `now` minus
 * the `generated-at` of its newest unreflected projection change.
 *
 * Never throws and fails open: an unknown project, an unreadable clock, or any
 * internal fault reads `{ lagMs: null, asOf: null, degraded: false }`, so a
 * missing reading withholds nothing and refuses nothing (withhold default off).
 * `degraded` is the stale label: true once the lag reaches `INGEST_STALE_MS`.
 */
export function readIngestLag(
	tracker: IngestLagTracker | null | undefined,
	project: string,
	nowMs: number = Date.now(),
): IngestLagReading {
	try {
		if (tracker === null || tracker === undefined) return { ...FAIL_OPEN_READING };
		return tracker.read(project, nowMs);
	} catch {
		return { ...FAIL_OPEN_READING };
	}
}
