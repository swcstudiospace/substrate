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
 * never hold the gate shut on their own.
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
	registry?: readonly SubjectEntry[];
}

export class OutboxShedGate {
	private readonly thresholdRows: number;
	private readonly resumeRows: number;
	private readonly registry: readonly SubjectEntry[];
	private depth: number | null = null;
	private authoritativeDepth: number | null = null;
	private depthShedding = false;
	private breaker: BreakerState = "closed";
	private shed = 0;
	private passed = 0;

	constructor(options: OutboxShedGateOptions = {}) {
		this.thresholdRows = options.thresholdRows ?? OUTBOX_DEPTH_SLO_ROWS;
		this.resumeRows = options.resumeRows ?? OUTBOX_DEPTH_RESUME_ROWS;
		if (!Number.isInteger(this.thresholdRows) || !Number.isInteger(this.resumeRows) || !(this.thresholdRows > 0) || !(this.resumeRows >= 0) || this.resumeRows > this.thresholdRows) {
			throw new RangeError("shed threshold must be a positive integer and the resume level an integer between 0 and the threshold");
		}
		this.registry = options.registry ?? FABRIC_SUBJECTS;
	}

	/**
	 * Feeds one reading. A depth of null (the store could not answer) keeps the previous shedding decision rather than
	 * guessing the backlog is empty.
	 */
	observe(reading: { depth: number | null; breaker?: BreakerState; authoritativeDepth?: number | null }): void {
		// Only a supplied breaker replaces the last decision; an unreadable reading keeps it.
		if (reading.breaker !== undefined) this.breaker = reading.breaker;
		// A supplied authoritativeDepth (including null: the split could not be read) replaces the stored one. An
		// omitted one must not resurrect a stale stored depth from an older backlog — resume then uses total depth.
		if (reading.authoritativeDepth !== undefined) this.authoritativeDepth = reading.authoritativeDepth;
		if (reading.depth === null) return;
		this.depth = reading.depth;
		// Start and resume on the same metric: the non-shed (authoritative) backlog when this reading splits it
		// out, else the total. Triggering on the total but resuming on the authoritative backlog would flap —
		// with derived pending alone above the threshold and authoritative at/below resume, successive readings
		// would shed, resume, shed, resume. Shed derived rows stay pending and count toward the total, so
		// resuming on the total could never happen while shedding is on if derived pending alone exceeded
		// the resume level either.
		const resumeDepth = reading.authoritativeDepth !== undefined && reading.authoritativeDepth !== null ? reading.authoritativeDepth : reading.depth;
		if (!this.depthShedding && resumeDepth >= this.thresholdRows) this.depthShedding = true;
		else if (this.depthShedding && resumeDepth <= this.resumeRows) this.depthShedding = false;
	}

	/** The non-shed backlog in a per-subject pending count map: subjects the registry classes authoritative (unregistered included). */
	authoritativeDepthFromCounts(counts: ReadonlyMap<string, number>): number {
		let total = 0;
		for (const [subject, count] of counts) if (subjectClass(subject, this.registry) !== "derived") total += count;
		return total;
	}

	cause(): ShedCause | null {
		if (this.depthShedding) return "depth";
		if (this.breaker !== "closed") return "breaker";
		return null;
	}

	/** Whether a publish to `subject` goes ahead now. Authoritative subjects always do. */
	admits(subject: string): boolean {
		if (this.cause() === null) return true;
		return subjectClass(subject, this.registry) === "authoritative";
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
