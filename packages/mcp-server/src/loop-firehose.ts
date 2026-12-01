/**
 * GSPL loop firehose (Phase 3, unit U2): spans, metrics and logs from loop
 * producers, normalized under the loop transition's correlation id and sent
 * to Greptime as short-lived raw telemetry.
 *
 * Two parts:
 * - {@link firehoseRecords}: a pure mapping from one `loop.transition` event
 *   plus optional producer telemetry to {@link LoopFirehoseRecord}s. Every
 *   record threads the transition's `correlation_id` verbatim; a missing id
 *   refuses every record (never fabricated) and is counted, not hidden.
 * - {@link ingestFirehose}: hands the metric records to a Greptime client
 *   through its existing `recordMetricSamples` method — the only ingest
 *   method on `GreptimeClient` this mapper can call without fabricating
 *   events. `insertEvent` needs a full hashed `SubstrateEvent`, so span and
 *   log records are not forced into `agent_events`; they are counted as
 *   unsupported by the current client rather than stored in the wrong table.
 *
 * Redaction: labels carry identifiers and counts only. Telemetry-derived
 * strings go through {@link safeFirehoseName}; anything that is not a plain
 * lowercase slug, or that carries a credential marker, falls back to a
 * deterministic name. Log content never enters a record at all: a log record
 * carries only its level.
 *
 * TTL: raw firehose telemetry is short-lived. {@link FIREHOSE_TTL_HINT} is the
 * one-day TTL the ledger docs give the health probe table
 * (`substrate_health`, append-only with a one-day TTL so it never grows);
 * it is passed to the client with every write and stamped on every record.
 */
import type { MetricWriteResult } from "./greptime.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

/** Short raw TTL for firehose telemetry, after the one-day health-table pattern in `docs/greptime-ledger.md`. */
export const FIREHOSE_TTL_HINT = "1d";

/** The telemetry kinds one loop producer can emit. */
export const LOOP_FIREHOSE_KINDS = ["span", "metric", "log"] as const;
export type LoopFirehoseKind = (typeof LOOP_FIREHOSE_KINDS)[number];

/** One normalized firehose record. `labels` carry ids and counts only — never content. */
export interface LoopFirehoseRecord {
	correlationId: string;
	graphId: string;
	nodeId: string;
	kind: LoopFirehoseKind;
	name: string;
	labels: Record<string, string>;
	/** Epoch milliseconds, from the transition's `wall_ts`. */
	ts: number;
	ttlHint: string;
}

/** Producer telemetry for one transition, as reported by the loop producer. Every field is optional and untrusted. */
export interface LoopTelemetry {
	span?: { name?: string; durationMs?: number } | undefined;
	metric?: { name?: string; value?: number } | undefined;
	log?: { level?: string } | undefined;
}

/**
 * The Greptime client surface the firehose uses: exactly the existing
 * `recordMetricSamples` method of `GreptimeClient` (`greptime.ts`), with its
 * real signature. `GreptimeClient` satisfies this interface structurally.
 */
export interface GreptimeClientLike {
	recordMetricSamples(rows: readonly MetricSampleRow[], ttl?: string): Promise<MetricWriteResult>;
}

/** What {@link ingestFirehose} did, as counts. Everything is counted; nothing is silently dropped. */
export interface FirehoseIngestResult {
	/** Metric records the client stored. */
	ingested: number;
	/** Records refused for a missing correlation id, plus rows the client dropped (`drops` summed). */
	refused: number;
	/** Rows the client dropped, by closed reason (`MetricWriteResult.drops` summed). */
	dropped: number;
	/** Span and log records: no ingest method for them on `GreptimeClient` today. */
	unsupported: number;
}

/** A name a producer may carry: a plain lowercase slug, like every series name in this repository. */
const SAFE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Credential markers a slug-shaped secret still carries. Case-insensitive. */
const SECRET_MARKERS = ["ghp_", "gho_", "glpat-", "sk-", "sk_", "xox", "akia", "eyj", "-----"];

/**
 * A telemetry name that is safe to store, or a deterministic fallback when it
 * is not: not a lowercase slug, or carrying a credential marker. A
 * secret-shaped string in telemetry therefore never reaches a record.
 */
export function safeFirehoseName(raw: string | undefined, fallback: string): string {
	if (typeof raw !== "string" || !SAFE_NAME.test(raw)) return fallback;
	const lower = raw.toLowerCase();
	if (SECRET_MARKERS.some((marker) => lower.includes(marker))) return fallback;
	return raw;
}

/** The correlation id a transition carries, or null when it carries none. Never invented. */
function correlationIdOf(transition: LoopTransitionEvent): string | null {
	const id: unknown = transition?.correlation_id;
	return typeof id === "string" && id.length > 0 ? id : null;
}

/** The finite-number form of a telemetry numeric, or null when there is no usable number. */
function finiteNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The transition timestamp as epoch milliseconds; 0 only for an unparseable `wall_ts`, which the parser never emits. */
function tsOf(transition: LoopTransitionEvent): number {
	const parsed = Date.parse(transition.wall_ts);
	return Number.isFinite(parsed) ? parsed : 0;
}

/** A log level from its closed set, else `info`. Anything else is refused, not carried. */
function logLevelOf(level: string | undefined): string {
	return level === "debug" || level === "info" || level === "warn" || level === "error" ? level : "info";
}

/**
 * The records one transition maps to: one span and one metric, plus one log
 * when telemetry carries a log level. Empty when the transition carries no
 * correlation id — every record is refused rather than fabricated. See
 * {@link firehoseRefusedCount} for how many were refused.
 */
export function firehoseRecords(transition: LoopTransitionEvent, telemetry: LoopTelemetry = {}): LoopFirehoseRecord[] {
	const correlationId = correlationIdOf(transition);
	if (correlationId === null) return [];

	const labels: Record<string, string> = {
		correlation_id: correlationId,
		graph_id: transition.graph_id,
		node_id: transition.node_id,
		phase: transition.phase,
		from_state: transition.from_state,
		to_state: transition.to_state,
		seq: String(transition.seq),
		evidence_refs: String(transition.evidence_refs.length),
	};
	const ts = tsOf(transition);
	const base = { correlationId, graphId: transition.graph_id, nodeId: transition.node_id, ts, ttlHint: FIREHOSE_TTL_HINT };

	const records: LoopFirehoseRecord[] = [];

	const spanLabels: Record<string, string> = { ...labels };
	const duration = finiteNumber(telemetry.span?.durationMs);
	if (duration !== null) spanLabels["duration_ms"] = String(duration);
	records.push({
		...base,
		kind: "span",
		name: safeFirehoseName(telemetry.span?.name, "loop.transition.span"),
		labels: spanLabels,
	});

	const metricLabels: Record<string, string> = { ...labels };
	const value = finiteNumber(telemetry.metric?.value);
	if (value !== null) metricLabels["value"] = String(value);
	records.push({
		...base,
		kind: "metric",
		name: safeFirehoseName(telemetry.metric?.name, "loop.transition.metric"),
		labels: metricLabels,
	});

	if (telemetry.log !== undefined) {
		records.push({
			...base,
			kind: "log",
			name: "loop.transition.log",
			labels: { ...labels, level: logLevelOf(telemetry.log.level) },
		});
	}

	return records;
}

/** How many records {@link firehoseRecords} would refuse for this transition and telemetry: 0, or all of them. */
export function firehoseRefusedCount(transition: LoopTransitionEvent, telemetry: LoopTelemetry = {}): number {
	if (correlationIdOf(transition) !== null) return 0;
	return telemetry.log === undefined ? 2 : 3;
}

/**
 * Ingest firehose records through the client's existing `recordMetricSamples`
 * method, once, with {@link FIREHOSE_TTL_HINT}. Metric records become one
 * sample row each: series is the record's name, value is the record's
 * `value` label (default 1, the transition itself), count is the number of
 * transitions folded into the row (1). Records without a correlation id are
 * refused and counted; span and log records are counted unsupported —
 * `GreptimeClient` has no span or log ingest method, and nothing here
 * pretends otherwise. Rows the client drops are reported from its own
 * `drops`, never hidden.
 */
export async function ingestFirehose(client: GreptimeClientLike, records: readonly LoopFirehoseRecord[]): Promise<FirehoseIngestResult> {
	let refused = 0;
	let unsupported = 0;
	const rows: MetricSampleRow[] = [];
	for (const record of records) {
		if (typeof record.correlationId !== "string" || record.correlationId.length === 0) {
			refused += 1;
			continue;
		}
		if (record.kind !== "metric") {
			unsupported += 1;
			continue;
		}
		const value = Number(record.labels["value"]);
		rows.push({
			tsMs: record.ts,
			series: record.name,
			labels: { ...record.labels },
			value: Number.isFinite(value) ? value : 1,
			count: 1,
		});
	}
	if (rows.length === 0) return { ingested: 0, refused, dropped: 0, unsupported };

	const written = await client.recordMetricSamples(rows, FIREHOSE_TTL_HINT);
	const dropped = Object.values(written.drops).reduce((sum, count) => sum + (count ?? 0), 0);
	return { ingested: written.stored, refused: refused + dropped, dropped, unsupported };
}
