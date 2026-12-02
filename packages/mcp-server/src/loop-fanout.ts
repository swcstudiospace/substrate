/**
 * GSPL loop fanout (Phase 3, unit U7): one `loop.transition` drives every
 * store writer — clock, firehose, graph, hotstate, notary — through
 * {@link fanoutTransition}.
 *
 * The caller hands the already-parsed transition and its writers (each a
 * `{ name, write }` pair wrapping one store's write call) to
 * `fanoutTransition`. The fanout invokes each writer exactly once, in
 * order, with the same transition — never a copy, never a second call —
 * awaiting async writers and accepting sync ones.
 *
 * Failure isolation: one writer throwing or rejecting never fails the
 * event and never stops the remaining writers. The failed writer is
 * reported by name only: `error` carries the thrown error's `name`
 * (e.g. `"TypeError"`), never its message or content, so no payload
 * detail leaks into the report. The function itself always resolves
 * with a {@link FanoutReport}; it never rejects for a writer failure.
 */
export interface FanoutWriter<T> {
	name: string;
	write: (transition: T) => void | Promise<void>;
}

/** One writer's outcome. A failure names the error class only — never its message. */
export interface FanoutWriterResult {
	name: string;
	ok: boolean;
	error?: string;
}

/**
 * What `fanoutTransition` returns: writer names applied and failed, in call
 * order, plus the per-writer detail (`results` carries the error name for
 * each failed writer; `applied`/`failed` are the name lists of it).
 */
export interface FanoutReport {
	applied: string[];
	failed: string[];
	results: FanoutWriterResult[];
}

/**
 * Drive one transition through every writer, calling each exactly once in
 * order. Per-writer errors are caught and reported; the event is never
 * failed for one writer.
 */
export async function fanoutTransition<T>(
	transition: T,
	writers: readonly FanoutWriter<T>[],
): Promise<FanoutReport> {
	const applied: string[] = [];
	const failed: string[] = [];
	const results: FanoutWriterResult[] = [];
	for (const writer of writers) {
		try {
			await writer.write(transition);
			applied.push(writer.name);
			results.push({ name: writer.name, ok: true });
		} catch (error) {
			failed.push(writer.name);
			results.push({
				name: writer.name,
				ok: false,
				error: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}
	return { applied, failed, results };
}
