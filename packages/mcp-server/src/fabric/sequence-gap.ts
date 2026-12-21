/**
 * Per-aggregate ordering and sequence-gap detection (v1.19 phase 129, XFD-05).
 *
 * Events about one aggregate (a graph, a lease, a session) carry a per-aggregate sequence number. A consumer feeds each
 * one to `SequenceGapDetector.observe`. The detector never holds an event back: every event is processed as it arrives,
 * and the verdict only says what was seen.
 * - `first`: the first sequence seen for the aggregate since start (no baseline, so no gap can be judged);
 * - `in-order`: exactly one past the last seen;
 * - `gap`: more than one past the last seen; `missing` counts the skipped numbers;
 * - `late`: at or below the last seen (a redelivery or an out-of-order arrival); it does not move the baseline back.
 *
 * Gaps are summarised by `drainAlert` into one `fabric.alert.sequence.gap` envelope carrying counts only (gaps, missing
 * sequence numbers, aggregates affected), never an aggregate id: aggregate ids can name sessions and surfaces. A window with
 * no gap produces no alert.
 *
 * Memory is bounded: past `maxAggregates`, the least recently seen aggregate is forgotten (its next event reads `first`).
 */

export const SEQUENCE_GAP_SUBJECT = "fabric.alert.sequence.gap";
export const DEFAULT_MAX_AGGREGATES = 10_000;

export type SequenceVerdict = { status: "first" } | { status: "in-order" } | { status: "gap"; missing: number } | { status: "late" };

export interface SequenceGapAlert {
	gaps: number;
	missing: number;
	aggregates: number;
	window_start_ms: number;
	window_end_ms: number;
}

export class SequenceGapDetector {
	private readonly last = new Map<string, number>();
	private readonly maxAggregates: number;
	private readonly now: () => number;
	private gaps = 0;
	private missing = 0;
	private readonly gappedAggregates = new Set<string>();
	private windowStart: number;

	constructor(options: { maxAggregates?: number; now?: () => number } = {}) {
		this.maxAggregates = options.maxAggregates ?? DEFAULT_MAX_AGGREGATES;
		if (!Number.isInteger(this.maxAggregates) || this.maxAggregates < 1) throw new RangeError("max aggregates must be a positive integer");
		this.now = options.now ?? Date.now;
		this.windowStart = this.now();
	}

	observe(aggregate: string, sequence: number): SequenceVerdict {
		if (!Number.isSafeInteger(sequence) || sequence < 0) throw new RangeError("sequence must be a non-negative safe integer");
		const previous = this.last.get(aggregate);
		if (previous === undefined) {
			this.remember(aggregate, sequence);
			return { status: "first" };
		}
		if (sequence <= previous) return { status: "late" };
		this.remember(aggregate, sequence);
		if (sequence === previous + 1) return { status: "in-order" };
		const missing = sequence - previous - 1;
		this.gaps += 1;
		this.missing += missing;
		this.gappedAggregates.add(aggregate);
		return { status: "gap", missing };
	}

	/** The window's alert, or null when no gap was seen. Resets the window either way. */
	drainAlert(): SequenceGapAlert | null {
		const end = this.now();
		const alert: SequenceGapAlert | null =
			this.gaps === 0 ? null : { gaps: this.gaps, missing: this.missing, aggregates: this.gappedAggregates.size, window_start_ms: this.windowStart, window_end_ms: end };
		this.gaps = 0;
		this.missing = 0;
		this.gappedAggregates.clear();
		this.windowStart = end;
		return alert;
	}

	/** Aggregates currently tracked. */
	get tracked(): number {
		return this.last.size;
	}

	private remember(aggregate: string, sequence: number): void {
		// Re-insert so Map order is least recently seen first.
		this.last.delete(aggregate);
		this.last.set(aggregate, sequence);
		if (this.last.size > this.maxAggregates) {
			const oldest = this.last.keys().next().value as string;
			this.last.delete(oldest);
		}
	}
}

/**
 * Publishes the window's alert, if any, through `publish` (an outbox enqueue or a plane publish). The dedupe key is the
 * window's bounds, so a retried flush of the same window publishes once. Resolves to the alert sent, or null.
 */
export async function flushSequenceGapAlert(
	detector: SequenceGapDetector,
	publish: (subject: string, payload: SequenceGapAlert, dedupeKey: string) => Promise<void>,
): Promise<SequenceGapAlert | null> {
	const alert = detector.drainAlert();
	if (alert === null) return null;
	await publish(SEQUENCE_GAP_SUBJECT, alert, `seqgap:${alert.window_start_ms}:${alert.window_end_ms}`);
	return alert;
}
