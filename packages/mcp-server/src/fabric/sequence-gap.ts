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
 * Forgotten aggregates also leave the pending-gap map (F-3): their gap/missing totals move to unattributed counters, so
 * no raw aggregate id is retained past the bound and the `aggregates` count never exceeds the tracked window.
 * `peekAlert` snapshots per-aggregate pending counts; `commitAlert` subtracts only that snapshot (F-2), so gaps arriving
 * between peek and commit stay pending for the next window instead of being counted again.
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

interface PendingGap {
	gaps: number;
	missing: number;
}

interface PeekSnapshot {
	alert: SequenceGapAlert;
	/** Monotonic per-detector alert sequence, stamped at peek time so successive windows in the same millisecond dedupe distinctly. */
	alertSeq: number;
	entries: Map<string, { entry: PendingGap; gaps: number; missing: number }>;
	unattributed: PendingGap;
	unattributedAggregates: number;
	evictedEntries: number;
	evictedGaps: number;
	evictedMissing: number;
}

export class SequenceGapDetector {
	private readonly last = new Map<string, number>();
	private readonly maxAggregates: number;
	private readonly now: () => number;
	private readonly pending = new Map<string, PendingGap>();
	private unattributed: PendingGap = { gaps: 0, missing: 0 };
	/** Aggregates whose pending gaps were moved to the unattributed counters on eviction. */
	private unattributedAggregates = 0;
	/** Snapshots in peek order, bounded to the last 16; the WeakMap is the lookup (exact alert object), the queue only bounds retention. */
	private readonly snapshotOrder: PeekSnapshot[] = [];
	private readonly liveSnapshots = new Set<PeekSnapshot>();
	private readonly snapshotByAlert = new WeakMap<object, PeekSnapshot>();
	/** Alert sequence by alert object, kept past commit so a retried flush derives the same dedupe key for the same alert. */
	private readonly alertSeqByAlert = new WeakMap<object, number>();
	private nextAlertSeq = 0;
	private windowStart: number;
	/** The alert a flush peeked but has not committed yet, so a retry reuses its window bounds and dedupe key verbatim. */
	private uncommittedAlert: SequenceGapAlert | null = null;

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
		if (sequence <= previous) {
			this.remember(aggregate, previous);
			return { status: "late" };
		}
		this.remember(aggregate, sequence);
		if (sequence === previous + 1) return { status: "in-order" };
		const missing = sequence - previous - 1;
		const entry = this.pending.get(aggregate) ?? { gaps: 0, missing: 0 };
		entry.gaps += 1;
		entry.missing += missing;
		this.pending.set(aggregate, entry);
		return { status: "gap", missing };
	}

	private totals(): { gaps: number; missing: number } {
		let gaps = this.unattributed.gaps;
		let missing = this.unattributed.missing;
		for (const entry of this.pending.values()) {
			gaps += entry.gaps;
			missing += entry.missing;
		}
		return { gaps, missing };
	}

	/** The window's alert, or null when no gap was seen. Does not reset: see `commitAlert`. */
	peekAlert(): SequenceGapAlert | null {
		const { gaps, missing } = this.totals();
		if (gaps === 0) return null;
		// No evicted ids are retained to de-duplicate against: an evicted aggregate that re-gaps counts in
		// both the pending entries and the unattributed total, so `aggregates` is an upper bound there.
		const alert: SequenceGapAlert = { gaps, missing, aggregates: this.pending.size + this.unattributedAggregates, window_start_ms: this.windowStart, window_end_ms: this.now() };
		const entries = new Map<string, { entry: PendingGap; gaps: number; missing: number }>();
		for (const [aggregate, entry] of this.pending) entries.set(aggregate, { entry, gaps: entry.gaps, missing: entry.missing });
		// Keyed by the returned alert object (WeakMap), never by counts/timestamps: identical totals at the same
		// now() from repeated peeks must not collapse into one snapshot whose per-aggregate split another peek
		// overwrote. Intervening peeks never evict an in-flight snapshot; only the 16-oldest bound prunes.
		const alertSeq = ++this.nextAlertSeq;
		const snapshot: PeekSnapshot = { alert: { ...alert }, alertSeq, entries, unattributed: { ...this.unattributed }, unattributedAggregates: this.unattributedAggregates, evictedEntries: 0, evictedGaps: 0, evictedMissing: 0 };
		this.snapshotOrder.push(snapshot);
		this.liveSnapshots.add(snapshot);
		this.snapshotByAlert.set(alert, snapshot);
		this.alertSeqByAlert.set(alert, alertSeq);
		while (this.snapshotOrder.length > 16) {
			const oldest = this.snapshotOrder.shift() as PeekSnapshot;
			this.liveSnapshots.delete(oldest);
		}
		return alert;
	}

	/**
	 * The alert a flush has peeked but not yet committed, or a fresh peek. A retried flush reuses it verbatim — same
	 * window bounds, same dedupe key — even if the clock moved or new gaps arrived since the failed attempt; the new
	 * gaps are not in its snapshot, so committing it leaves them pending for the next window.
	 */
	/** Dedupe key for an alert: window bounds plus its monotonic peek sequence, so successive [t,t] windows stay distinct while a retry of the same alert reuses its key. */
	alertDedupeKey(alert: SequenceGapAlert): string {
		const seq = this.alertSeqByAlert.get(alert) ?? this.snapshotByAlert.get(alert)?.alertSeq;
		return seq === undefined ? `seqgap:${alert.window_start_ms}:${alert.window_end_ms}` : `seqgap:${alert.window_start_ms}:${alert.window_end_ms}:${seq}`;
	}

	peekUncommittedAlert(): SequenceGapAlert | null {
		if (this.uncommittedAlert !== null) {
			// A committed or drained alert is no longer pending: its snapshot is gone (or the totals are).
			if (this.totals().gaps === 0 || this.snapshotByAlert.get(this.uncommittedAlert) === undefined) this.uncommittedAlert = null;
			else return this.uncommittedAlert;
		}
		const alert = this.peekAlert();
		this.uncommittedAlert = alert;
		return alert;
	}

	/**
	 * Resets the window for an alert that was published. Gaps observed since the alert was peeked stay pending in the
	 * next window; with none, the window starts fresh at the peeked alert's end. Only the peeked snapshot is subtracted
	 * (F-2): aggregates reported in that alert are removed even when newer gaps kept the totals above zero.
	 */
	commitAlert(alert: SequenceGapAlert): void {
		const snapshot = this.snapshotByAlert.get(alert);
		this.windowStart = snapshot?.alert.window_end_ms ?? alert.window_end_ms;
		if (snapshot !== undefined) {
			const queued = this.snapshotOrder.indexOf(snapshot);
			if (queued >= 0) this.snapshotOrder.splice(queued, 1);
			this.liveSnapshots.delete(snapshot);
			this.snapshotByAlert.delete(alert);
			this.unattributed.gaps = Math.max(0, this.unattributed.gaps - snapshot.unattributed.gaps - snapshot.evictedGaps);
			this.unattributed.missing = Math.max(0, this.unattributed.missing - snapshot.unattributed.missing - snapshot.evictedMissing);
			this.unattributedAggregates = Math.max(0, this.unattributedAggregates - snapshot.unattributedAggregates - snapshot.evictedEntries);
			for (const [aggregate, reported] of snapshot.entries) {
				const current = this.pending.get(aggregate);
				if (current === reported.entry) {
					current.gaps = Math.max(0, current.gaps - reported.gaps);
					current.missing = Math.max(0, current.missing - reported.missing);
					if (current.gaps === 0 && current.missing === 0) this.pending.delete(aggregate);
				} else {
					// Evicted since the peek (its counts moved to unattributed) or re-added as a new entry:
					// the reported amount lives in unattributed, and any new entry is untouched.
					this.unattributed.gaps = Math.max(0, this.unattributed.gaps - reported.gaps);
					this.unattributed.missing = Math.max(0, this.unattributed.missing - reported.missing);
					this.unattributedAggregates = Math.max(0, this.unattributedAggregates - 1);
				}
			}
			return;
		}
		// Fallback for an alert not produced by peekAlert (no per-aggregate snapshot exists): consume whole
		// (gaps, missing) pairs in order — unattributed first, then pending entries — never gaps and missing
		// independently across aggregates, which would split one gap's missing across two aggregates and could
		// leave an entry with gaps=0 but missing>0 (or delete one whose missing was never taken). Within an
		// entry, missing is taken proportionally to the gaps taken from that entry (all of it when all its gaps go).
		let gapsLeft = Math.max(0, alert.gaps);
		let missingLeft = Math.max(0, alert.missing);
		const takeFrom = (entry: PendingGap): void => {
			if (gapsLeft <= 0 || entry.gaps <= 0) return;
			const takeGaps = Math.min(entry.gaps, gapsLeft);
			// Taking every gap of an entry must take all its missing, or a gaps=0/missing>0 orphan is
			// left stranded (peekAlert returns null at gaps===0 and nothing can clear the missing).
			// An alert that cannot cover the entry whole therefore leaves it intact for the next
			// window instead of discarding the excess missing or orphaning it.
			if (takeGaps === entry.gaps && missingLeft < entry.missing) return;
			const takeMissing = takeGaps === entry.gaps ? entry.missing : Math.min(entry.missing, missingLeft, Math.floor((entry.missing * takeGaps) / entry.gaps));
			entry.gaps -= takeGaps;
			entry.missing -= takeMissing;
			gapsLeft -= takeGaps;
			missingLeft = Math.max(0, missingLeft - takeMissing);
		};
		takeFrom(this.unattributed);
		if (this.unattributed.gaps === 0 && this.unattributed.missing === 0) this.unattributedAggregates = 0;
		for (const [aggregate, entry] of [...this.pending]) {
			takeFrom(entry);
			if (entry.gaps === 0 && entry.missing === 0) this.pending.delete(aggregate);
		}
	}

	/** The window's alert, or null when no gap was seen. Resets the window either way. */
	drainAlert(): SequenceGapAlert | null {
		const alert = this.peekAlert();
		// Clear the uncommitted alert too: otherwise the drained alert stays reachable via the field (and its
		// WeakMap snapshot) and peekUncommittedAlert would republish its stale counts for new gaps after a drain.
		this.uncommittedAlert = null;
		this.pending.clear();
		this.unattributed = { gaps: 0, missing: 0 };
		this.unattributedAggregates = 0;
		this.snapshotOrder.length = 0;
		this.liveSnapshots.clear();
		this.windowStart = alert?.window_end_ms ?? this.now();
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
			// F-3: evict the raw id from pending gaps too; totals survive as unattributed counters.
			const pending = this.pending.get(oldest);
			if (pending !== undefined) {
				this.unattributed.gaps += pending.gaps;
				this.unattributed.missing += pending.missing;
				this.unattributedAggregates += 1;
				// Purge the raw id from every retained snapshot; its reported amounts move to the snapshot's
				// evicted counters so commit subtracts them from unattributed (where the totals now live).
				for (const snapshot of this.liveSnapshots) {
					const reported = snapshot.entries.get(oldest);
					if (reported !== undefined) {
						snapshot.evictedEntries += 1;
						snapshot.evictedGaps += reported.gaps;
						snapshot.evictedMissing += reported.missing;
						snapshot.entries.delete(oldest);
					}
				}
				this.pending.delete(oldest);
			}
		}
	}
}

/**
 * Publishes the window's alert, if any, through `publish` (an outbox enqueue or a plane publish). The dedupe key is the
 * window's bounds plus the alert's monotonic peek sequence (see `alertDedupeKey`), so successive windows flushed in the
 * same millisecond cannot collide while a retry of the same alert reuses its key. The window is committed only after
 * `publish` resolves, so a rejected publish leaves the alert intact for a retried flush. Resolves to the alert sent, or null.
 */
export async function flushSequenceGapAlert(
	detector: SequenceGapDetector,
	publish: (subject: string, payload: SequenceGapAlert, dedupeKey: string) => Promise<void>,
): Promise<SequenceGapAlert | null> {
	const alert = detector.peekUncommittedAlert();
	if (alert === null) return null;
	await publish(SEQUENCE_GAP_SUBJECT, alert, detector.alertDedupeKey(alert));
	detector.commitAlert(alert);
	return alert;
}
