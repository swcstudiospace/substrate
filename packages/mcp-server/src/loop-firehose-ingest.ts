/**
 * GSPL loop firehose span/log ingest (Phase 3, unit U5): span and log
 * records from `loop-firehose.ts` reach Greptime through the client's
 * existing `recordMetricSamples` method — the only ingest seam on
 * `GreptimeClient`. Spans are not stored as native spans: there is no span
 * or log table and no span/log ingest method on the client, so a span
 * record becomes one metric sample whose labels carry `kind: "span"` plus
 * the record's own labels (including `duration_ms` when the producer
 * reported one), and a log record becomes one metric sample carrying
 * `kind: "log"` and its `level` label. Nothing here pretends otherwise,
 * and nothing is invented: no table is created and no native span/log
 * surface is claimed.
 *
 * Rows the real client cannot store (a series outside the allow-list in
 * `metrics-history.ts`, or a label outside that series' closed set) come
 * back in the client's `drops` and are reported, never hidden.
 *
 * Gate: `SUBSTRATE_LOOP_FIREHOSE` (default off). While off, `ingestSpanLog`
 * is a no-op — the client is never touched — and says so with
 * `applied: false`.
 *
 * TTL: every write carries `FIREHOSE_TTL_HINT` ("1d"), the same short raw
 * TTL `loop-firehose.ts` stamps on its records, so span/log samples expire
 * like the rest of the raw firehose.
 */
import { envFlag } from "./env-flag.ts";
import { FIREHOSE_TTL_HINT, type GreptimeClientLike, type LoopFirehoseRecord } from "./loop-firehose.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

/** What {@link ingestSpanLog} did, as counts. Everything is counted; nothing is silently dropped. */
export interface SpanLogIngestResult {
	/** Whether the flag was on: false means the call was a no-op and the client was never touched. */
	applied: boolean;
	/** Span/log samples the client stored. */
	ingested: number;
	/** Records refused for a missing correlation id, plus rows the client dropped (`drops` summed). */
	refused: number;
	/** Rows the client dropped, by closed reason (`MetricWriteResult.drops` summed). */
	dropped: number;
	/** Metric records: `ingestFirehose` owns those, not this wrapper. */
	unsupported: number;
}

/**
 * The effective `SUBSTRATE_LOOP_FIREHOSE` flag: `1`, `true`, `yes` or `on`
 * (any case, trimmed) turns span/log ingest on. Anything else — unset
 * included — is off, so a typo never starts a writer.
 */
export function loopFirehoseEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return envFlag(env.SUBSTRATE_LOOP_FIREHOSE);
}

/**
 * Ingest span and log firehose records through the client's existing
 * `recordMetricSamples` method, once, with {@link FIREHOSE_TTL_HINT}. A
 * span record becomes one sample: series is the record's name, value is
 * its `duration_ms` label (default 1 when the producer reported none),
 * count is 1, and its labels carry `kind: "span"` beside the record's own.
 * A log record becomes one sample with value 1 and `kind: "log"` beside its
 * `level` label. Records without a correlation id are refused and counted;
 * metric records are counted unsupported here (see `ingestFirehose`). Rows
 * the client drops are reported from its own `drops`, never hidden. With
 * the flag off the client is never called and the result says so.
 */
export async function ingestSpanLog(
	client: GreptimeClientLike,
	records: readonly LoopFirehoseRecord[],
	options: { enabled?: boolean } = {},
): Promise<SpanLogIngestResult> {
	const enabled = options.enabled ?? loopFirehoseEnabled();
	if (!enabled) return { applied: false, ingested: 0, refused: 0, dropped: 0, unsupported: 0 };

	let refused = 0;
	let unsupported = 0;
	const rows: MetricSampleRow[] = [];
	for (const record of records) {
		if (typeof record.correlationId !== "string" || record.correlationId.length === 0) {
			refused += 1;
			continue;
		}
		if (record.kind === "span") {
			const duration = Number(record.labels["duration_ms"]);
			rows.push({
				tsMs: record.ts,
				series: record.name,
				labels: { ...record.labels, kind: "span" },
				value: Number.isFinite(duration) ? duration : 1,
				count: 1,
			});
		} else if (record.kind === "log") {
			rows.push({
				tsMs: record.ts,
				series: record.name,
				labels: { ...record.labels, kind: "log" },
				value: 1,
				count: 1,
			});
		} else {
			unsupported += 1;
		}
	}
	if (rows.length === 0) return { applied: true, ingested: 0, refused, dropped: 0, unsupported };

	const written = await client.recordMetricSamples(rows, FIREHOSE_TTL_HINT);
	const dropped = Object.values(written.drops).reduce((sum, count) => sum + (count ?? 0), 0);
	return { applied: true, ingested: written.stored, refused: refused + dropped, dropped, unsupported };
}
