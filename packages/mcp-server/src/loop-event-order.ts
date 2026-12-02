/**
 * GSPL loop event ordering (Graph Engineering upgrade unit 3): gap-aware seq ordering.
 *
 * Pure except for the orderer's own buffer. `createEventOrderer` tracks the
 * smallest not-yet-applied seq (`nextExpected`, starting at 0, the first seq
 * `loop-replay.ts` folds) and a set of buffered seqs waiting on a gap.
 * `push` applies in seq order from `nextExpected`: the expected seq applies
 * and drains every contiguous buffered seq behind it. A later seq within
 * `windowSize` ahead of `nextExpected` is buffered. A seq more than
 * `windowSize` ahead is dead-lettered on that push and never blocks the
 * orderer; it is not retained. A push whose seq was already applied
 * (`seq < nextExpected`) or is already buffered is a no-op (idempotent).
 * `flush` dead-letters every remaining buffered seq (sorted) and clears the
 * buffer; `nextExpected` is left unchanged. Push and flush reports are
 * per-call deltas, not cumulative totals, and list seq numbers only.
 * Deterministic: no timers, no I/O, no randomness.
 */

/** Default `windowSize`: how far ahead of `nextExpected` a seq may buffer. */
export const DEFAULT_WINDOW_SIZE = 16;

/** An event the orderer sequences; only `seq` is read, payload is untouched. */
export interface SequencedEvent {
	seq: number;
	[key: string]: unknown;
}

/** What one `push` / `flush` call did, as seq numbers in ascending order. */
export interface OrdererResult {
	applied: number[];
	buffered: number[];
	deadLettered: number[];
}

/** Options for {@link createEventOrderer}. Plain number form is the window size. */
export interface EventOrdererOptions {
	/** How far ahead of `nextExpected` a seq may buffer; alias `window`. */
	windowSize?: number;
	/** Alias for `windowSize`. */
	window?: number;
	/** First expected seq; defaults to 0. Alias `nextExpected`. */
	startSeq?: number;
	/** Alias for `startSeq`. */
	nextExpected?: number;
}

/** The gap-aware event orderer handle. */
export interface EventOrderer {
	/** Offer one event; returns what this call applied, buffered, or dead-lettered. */
	push(event: SequencedEvent): OrdererResult;
	/** Dead-letter every buffered seq (sorted) and clear the buffer. */
	flush(): OrdererResult;
	/** Smallest seq not yet applied. */
	nextExpected(): number;
	/** Buffered seqs, ascending. */
	bufferedSeqs(): number[];
	/** The window size this orderer was built with. */
	windowSize(): number;
}

/** An empty per-call report. */
function emptyResult(): OrdererResult {
	return { applied: [], buffered: [], deadLettered: [] };
}

/**
 * Build an orderer. The argument is the window size, or options carrying
 * `windowSize`/`window` (default {@link DEFAULT_WINDOW_SIZE}) and an optional
 * `startSeq`/`nextExpected` (default 0). A window of 0 buffers nothing: any
 * out-of-order seq is dead-lettered on its push.
 */
export function createEventOrderer(windowSizeOrOptions?: number | EventOrdererOptions): EventOrderer {
	let windowSize = DEFAULT_WINDOW_SIZE;
	let startSeq = 0;
	if (typeof windowSizeOrOptions === "number") {
		windowSize = windowSizeOrOptions;
	} else if (windowSizeOrOptions !== undefined) {
		windowSize = windowSizeOrOptions.windowSize ?? windowSizeOrOptions.window ?? DEFAULT_WINDOW_SIZE;
		startSeq = windowSizeOrOptions.startSeq ?? windowSizeOrOptions.nextExpected ?? 0;
	}
	if (!Number.isInteger(windowSize) || windowSize < 0) {
		throw new RangeError(`windowSize must be a non-negative integer, got ${windowSize}`);
	}
	if (!Number.isInteger(startSeq) || startSeq < 0) {
		throw new RangeError(`startSeq must be a non-negative integer, got ${startSeq}`);
	}

	let next = startSeq;
	const buffered = new Set<number>();

	return {
		push(event: SequencedEvent): OrdererResult {
			const seq = event.seq;
			if (!Number.isInteger(seq) || seq < 0) {
				throw new RangeError(`seq must be a non-negative integer, got ${seq}`);
			}
			if (seq < next) {
				return emptyResult(); // already applied: idempotent no-op.
			}
			if (buffered.has(seq)) {
				return emptyResult(); // already buffered: idempotent no-op.
			}
			if (seq === next) {
				const applied: number[] = [seq];
				next++;
				while (buffered.has(next)) {
					buffered.delete(next);
					applied.push(next);
					next++;
				}
				return { applied, buffered: [], deadLettered: [] };
			}
			// seq > next: a gap. Buffer within the window, dead-letter past it.
			if (seq - next > windowSize) {
				return { applied: [], buffered: [], deadLettered: [seq] };
			}
			buffered.add(seq);
			return { applied: [], buffered: [seq], deadLettered: [] };
		},
		flush(): OrdererResult {
			const deadLettered = [...buffered].sort((a, b) => a - b);
			buffered.clear();
			return { applied: [], buffered: [], deadLettered };
		},
		nextExpected(): number {
			return next;
		},
		bufferedSeqs(): number[] {
			return [...buffered].sort((a, b) => a - b);
		},
		windowSize(): number {
			return windowSize;
		},
	};
}
