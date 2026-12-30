/**
 * Outbox-depth SLO with breaker-aware shedding (v1.19 phase 129, XFD-07).
 *
 * When the outbox backlog passes its SLO threshold, or the NATS breaker is not closed, the relay spends its drain budget
 * on authoritative subjects first. Derived subjects (alerts, prefetch hints, feedback; the registry's `derived` class)
 * are shed: their publish throws `OutboxShedError`, so the outbox records the attempt and keeps the row pending. Nothing
 * is dropped; a shed row publishes on a later drain once depth is back under the threshold.
 *
 * Shedding stops with hysteresis: it starts at `thresholdRows` and stops only when the non-shed (authoritative)
 * backlog falls to `resumeRows`, so the relay does not flap at the boundary — and shed derived rows still pending
 * never hold the gate shut on their own. When a reading carries no split, total depth is the fallback metric: the
 * resume level is then the trigger itself (total below `thresholdRows`), because shed derived rows stay in the
 * total and could otherwise hold the gate shut forever above `resumeRows`; a fallback backlog stuck at or above
 * the threshold with no progress between readings likewise resumes (latched until total falls below the threshold).
 *
 * The relay feeds the gate once per drain (`observe`) from `FabricOutbox.lag()` and the plane's breaker state; the gate
 * never reads the store itself. `gauge()` is what the status row and metrics read: counts and enums only.
 */
import type { Publish } from "../fabric-outbox.ts";
import type { BreakerState } from "../planes/nats.ts";
import { FABRIC_SUBJECTS, type SubjectEntry, subjectClass } from "./subjects.ts";

/** The SLO: the unpublished backlog the relay should stay under. Documented in docs/fabric-event-backbone.md. */
export const OUTBOX_DEPTH_SLO_ROWS = 5_000;
/** Shedding stops once depth falls to this. */
export const OUTBOX_DEPTH_RESUME_ROWS = 2_500;

export class OutboxShedError extends Error {
	readonly code = "shed-derived" as const;

	constructor() {
		super("publish deferred: derived subject shed while the outbox is past its depth SLO or the broker breaker is open");
		this.name = "OutboxShedError";
	}
}

export type ShedCause = "depth" | "breaker";

export interface OutboxShedGauge {
	depth: number | null;
	authoritativeDepth: number | null;
	thresholdRows: number;
	shedding: boolean;
	cause: ShedCause | null;
	shed: number;
	passed: number;
}

export interface OutboxShedGateOptions {
	thresholdRows?: number;
	resumeRows?: number;
	/** The subject registry, or a reader for one that can change (XFD-10's snapshot). A reader must be an O(1) reference return (the service closure returns `SubjectRegistryCache.view().entries`, which is the frozen snapshot array or the static array, never a clone or a scan); the gate calls it once per `admits()` and once per `authoritativeDepthFromCounts()`. */
	registry?: readonly SubjectEntry[] | (() => readonly SubjectEntry[]);
	/** Consumer-lag admission (CF-EVENTS-08) for a derived subject the gate itself admits; false defers its publish. */
	optional?: (subject: string) => boolean;
}

export class OutboxShedGate {
	private readonly thresholdRows: number;
	private readonly resumeRows: number;
	private readonly registry: () => readonly SubjectEntry[];
	private readonly optional: ((subject: string) => boolean) | undefined;
	private depth: number | null = null;
	private authoritativeDepth: number | null = null;
	private depthShedding = false;
	/** Whether the current depth-shedding episode was triggered by a total-depth (no-split) reading. */
	private sheddingFromFallback = false;
	/** After a stagnation resume, total-depth readings do not re-trigger shedding until total falls below the threshold. */
	private fallbackLatched = false;
	/** Readings since the stagnation latch engaged; the latch expires after a bounded count (F-6). */
	private fallbackLatchReadings = 0;
	/** Total depth when the latch engaged; growth past it re-arms shedding at once (F-6). */
	private fallbackLatchDepth = 0;
	private breaker: BreakerState = "closed";
	private shed = 0;
	private passed = 0;

	constructor(options: OutboxShedGateOptions = {}) {
		this.thresholdRows = options.thresholdRows ?? OUTBOX_DEPTH_SLO_ROWS;
		this.resumeRows = options.resumeRows ?? OUTBOX_DEPTH_RESUME_ROWS;
		if (!Number.isInteger(this.thresholdRows) || !Number.isInteger(this.resumeRows) || !(this.thresholdRows > 0) || !(this.resumeRows >= 0) || this.resumeRows > this.thresholdRows) {
			throw new RangeError("shed threshold must be a positive integer and the resume level an integer between 0 and the threshold");
		}
		const registry = options.registry ?? FABRIC_SUBJECTS;
		this.registry = typeof registry === "function" ? registry : () => registry;
		this.optional = options.optional;
	}

	/**
	 * Feeds one reading. A depth of null (the store could not answer) keeps the previous shedding decision rather than
	 * guessing the backlog is empty.
	 */
	observe(reading: { depth: number | null; breaker?: BreakerState; authoritativeDepth?: number | null }): void {
		// Only a supplied breaker replaces the last decision; an unreadable reading keeps it.
		if (reading.breaker !== undefined) this.breaker = reading.breaker;
		// An unreadable depth (null) keeps the last decision AND the last split: overwriting
		// authoritativeDepth here would clear the split while shedding continues (F-4).
		if (reading.depth === null) return;
		// The latest (readable) reading's split is the stored one: an omitted or null authoritativeDepth clears it, so
		// gauge() never reports a stale split from an older backlog after a depth-only reading.
		this.authoritativeDepth = reading.authoritativeDepth ?? null;
		const previousDepth = this.depth;
		this.depth = reading.depth;
		const split = reading.authoritativeDepth ?? null;
		if (split !== null) {
			// Split readings trigger and resume on the authoritative backlog only; shed derived rows pending in
			// the total neither trigger nor hold the gate shut.
			this.fallbackLatched = false;
			this.fallbackLatchReadings = 0;
			this.fallbackLatchDepth = 0;
			if (!this.depthShedding && split >= this.thresholdRows) {
				this.depthShedding = true;
				this.sheddingFromFallback = false;
			} else if (this.depthShedding && split <= this.resumeRows) {
				this.depthShedding = false;
				this.sheddingFromFallback = false;
			}
			// In the hysteresis band (resumeRows < split < thresholdRows) shedding continues and sheddingFromFallback
			// is preserved: if split readings then become unavailable, the fallback stagnation resume must still be
			// able to fire, or a derived-only backlog at/above the threshold would hold the gate shut indefinitely.
			return;
		}
		// Fallback (no split): total depth is the metric, but shed derived rows stay in that total, so resuming
		// only at resumeRows could deadlock on a derived-only backlog above resumeRows. Resume once total falls
		// below the trigger instead; a total stuck at/above the threshold with no progress between readings is
		// likewise only shed rows remaining, so resume and latch against re-triggering until total drops below it.
		if (reading.depth < this.thresholdRows) {
			this.fallbackLatched = false;
			this.fallbackLatchReadings = 0;
		}
		if (!this.depthShedding) {
			if (this.fallbackLatched && reading.depth >= this.thresholdRows) {
				// Bounded latch (F-6): growth past the latched depth, or a bounded number of
				// latched readings, re-arms shedding instead of latching until below threshold.
				this.fallbackLatchReadings += 1;
				if (reading.depth > this.fallbackLatchDepth || this.fallbackLatchReadings >= 5) {
					this.fallbackLatched = false;
					this.fallbackLatchReadings = 0;
					this.depthShedding = true;
					this.sheddingFromFallback = true;
				}
			} else if (!this.fallbackLatched && reading.depth >= this.thresholdRows) {
				this.depthShedding = true;
				this.sheddingFromFallback = true;
			}
		} else if (reading.depth < this.thresholdRows) {
			this.depthShedding = false;
			this.sheddingFromFallback = false;
		} else if (this.sheddingFromFallback && previousDepth !== null && reading.depth >= previousDepth) {
			this.depthShedding = false;
			this.sheddingFromFallback = false;
			this.fallbackLatched = true;
			this.fallbackLatchReadings = 0;
			this.fallbackLatchDepth = reading.depth;
		} else if (!this.sheddingFromFallback) {
			// Split-triggered episode now reading fallback-only: adopt the fallback so the next stagnant
			// fallback reading can resume, instead of derived rows holding the gate shut until a split returns.
			this.sheddingFromFallback = true;
		}
	}

	/** The non-shed backlog in a per-subject pending count map: subjects the registry classes authoritative (unregistered included). */
	authoritativeDepthFromCounts(counts: ReadonlyMap<string, number>): number {
		let total = 0;
		const entries = this.registry();
		for (const [subject, count] of counts) if (subjectClass(subject, entries) !== "derived") total += count;
		return total;
	}

	cause(): ShedCause | null {
		if (this.depthShedding) return "depth";
		if (this.breaker !== "closed") return "breaker";
		return null;
	}

	/** Whether a publish to `subject` goes ahead now. Authoritative subjects always do. */
	admits(subject: string): boolean {
		const calm = this.cause() === null;
		if (calm && this.optional === undefined) return true;
		if (subjectClass(subject, this.registry()) === "authoritative") return true;
		return calm && this.optional?.(subject) !== false;
	}

	/**
	 * Counts one claim-time deferral and returns the error to record on the row. The relay's claim-time path never
	 * reaches `wrap` for shed rows, so it calls this instead — the counter and the recorded error fire either way.
	 */
	noteShed(): OutboxShedError {
		this.shed += 1;
		return new OutboxShedError();
	}

	/** Counts one admitted publish that landed (the relay's claim-time path calls this instead of `wrap`). */
	notePassed(): void {
		this.passed += 1;
	}

	/** Wraps a publish: a shed subject throws {@link OutboxShedError} without calling `publish`. */
	wrap(publish: Publish): Publish {
		return async (subject, payload, msgId) => {
			if (!this.admits(subject)) {
				throw this.noteShed();
			}
			await publish(subject, payload, msgId);
			this.passed += 1;
		};
	}

	gauge(): OutboxShedGauge {
		const cause = this.cause();
		return { depth: this.depth, authoritativeDepth: this.authoritativeDepth, thresholdRows: this.thresholdRows, shedding: cause !== null, cause, shed: this.shed, passed: this.passed };
	}
}
