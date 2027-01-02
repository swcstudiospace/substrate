/**
 * Recall telemetry (v1.18 phase 122, NF22 and NF23). One event per memory search goes to the Redpanda topic
 * `fabric-telemetry.recall`; a sink drains the topic into the ClickHouse table `substrate_recall_events`; attribution queries read
 * it back. Everything is derived and rebuildable: the events carry a hash of the query, never its text, and counts, never entries.
 *
 * Delivery is at-least-once with a dedupe key (the event id). Duplicates are absorbed twice: the sink drops a key it already
 * applied, and the table is a ReplacingMergeTree on `(surface, event_id)` (queries read it `FINAL`). The sink commits an offset only
 * after the rows are flushed to ClickHouse, so a ClickHouse outage leaves the records on the topic to be redelivered.
 */
import { createHash } from "node:crypto";
import type { BatchInserter, ClickHousePlane } from "./planes/clickhouse.ts";
import { REDPANDA_MAX_POLL } from "./planes/redpanda.ts";
import type { RedpandaPlane, RedpandaRecord } from "./planes/redpanda.ts";
import { dedupingConsumer } from "./cdc-relay.ts";

export const RECALL_TELEMETRY_TOPIC = "fabric-telemetry.recall";
export const RECALL_EVENTS_TABLE = "substrate_recall_events";
/** ClickHouse's read-only table over the lakehouse's `recall_events`, created by an operator: docs/runbooks/iceberg-lakehouse.md. */
export const ICEBERG_RECALL_EVENTS_TABLE = "substrate_iceberg_recall_events";
export const RECALL_TELEMETRY_GROUP = "substrate-recall-telemetry";

/** Applied by the operator (the plane never runs DDL), as migration `0001` of `clickhouse-migrations.ts`: see docs/runbooks/clickhouse-telemetry.md. */
export const RECALL_EVENTS_DDL = `CREATE TABLE IF NOT EXISTS ${RECALL_EVENTS_TABLE} (
	event_id String,
	at DateTime64(3, 'UTC'),
	surface LowCardinality(String),
	query_hash FixedString(16),
	scope_kind LowCardinality(String),
	entries UInt16,
	derived UInt16,
	degraded UInt8,
	latency_ms UInt32,
	hybrid LowCardinality(String)
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (surface, event_id)
TTL toDateTime(at) + INTERVAL 90 DAY`;

export interface RecallTelemetryEvent {
	eventId: string;
	/** ISO instant. */
	at: string;
	surface: string;
	/** First 16 hex characters of the query's sha256. */
	queryHash: string;
	scopeKind: "global" | "repo" | "graph" | "agent" | "person" | "other" | "none";
	entries: number;
	derived: number;
	degraded: boolean;
	latencyMs: number;
	/** The hybrid recall mode in force (`off`, `shadow`, `enforce`). */
	hybrid: string;
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

export function scopeKindOf(scope: string | undefined): RecallTelemetryEvent["scopeKind"] {
	if (scope === undefined || scope === "") return "none";
	const head = scope.split(":", 1)[0] ?? "";
	return head === "global" || head === "repo" || head === "graph" || head === "agent" || head === "person" ? head : "other";
}

export function buildRecallEvent(input: { surface: string; query: string; scope: string | undefined; entries: number; derived: number; degraded: boolean; latencyMs: number; hybrid: string; atMs: number }): RecallTelemetryEvent {
	const queryHash = sha(input.query).slice(0, 16);
	return {
		eventId: sha(`${input.surface}\u0000${queryHash}\u0000${input.atMs}`).slice(0, 32),
		at: new Date(input.atMs).toISOString(),
		surface: input.surface,
		queryHash,
		scopeKind: scopeKindOf(input.scope),
		entries: Math.max(0, Math.min(65_535, Math.floor(input.entries))),
		derived: Math.max(0, Math.min(65_535, Math.floor(input.derived))),
		degraded: input.degraded,
		latencyMs: Math.max(0, Math.min(4_294_967_295, Math.round(input.latencyMs))),
		hybrid: input.hybrid,
	};
}

export type PublishOutcome = "published" | "skipped" | "failed";

/** Fire-and-forget safe: never throws. Counts nothing itself; the caller tallies the outcome. */
export async function publishRecallEvent(plane: Pick<RedpandaPlane, "publish">, event: RecallTelemetryEvent): Promise<PublishOutcome> {
	try {
		const result = await plane.publish(RECALL_TELEMETRY_TOPIC, { key: event.surface, value: JSON.stringify(event), dedupeKey: event.eventId });
		return result.ok ? "published" : result.outcome === "skipped" ? "skipped" : "failed";
	} catch {
		return "failed";
	}
}

/** One ClickHouse row for an event; the column names are the DDL's. */
export function toRow(event: RecallTelemetryEvent): Record<string, unknown> {
	return { event_id: event.eventId, at: event.at.replace("T", " ").replace("Z", ""), surface: event.surface, query_hash: event.queryHash, scope_kind: event.scopeKind, entries: event.entries, derived: event.derived, degraded: event.degraded ? 1 : 0, latency_ms: event.latencyMs, hybrid: event.hybrid };
}

/** Parses one topic record's value; null when it is not a well-formed event (the sink counts and skips it). */
export function parseEvent(value: string): RecallTelemetryEvent | null {
	try {
		const v: Partial<RecallTelemetryEvent> | null = JSON.parse(value);
		if (v === null || typeof v !== "object") return null;
		if (typeof v.eventId !== "string" || v.eventId === "" || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at)) || typeof v.surface !== "string" || v.surface === "" || typeof v.queryHash !== "string") return null;
		for (const n of [v.entries, v.derived, v.latencyMs]) if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
		if (typeof v.degraded !== "boolean" || typeof v.hybrid !== "string" || typeof v.scopeKind !== "string") return null;
		return v as RecallTelemetryEvent;
	} catch {
		return null;
	}
}

/** One topic the sink drains: where its rows go, and how a record's value becomes a row (null: malformed). */
export interface SinkFeed {
	topic: string;
	table: string;
	row(value: string): Record<string, unknown> | null;
}

const RECALL_FEED: SinkFeed = {
	topic: RECALL_TELEMETRY_TOPIC,
	table: RECALL_EVENTS_TABLE,
	row(value) {
		const event = parseEvent(value);
		return event === null ? null : toRow(event);
	},
};

/** Records one sink round takes: the broker poll maximum, named so a short poll can be told from a full one. */
export const SINK_BATCH = REDPANDA_MAX_POLL;
/** Production BatchInserter bounds: maxRows = 4 * REDPANDA_MAX_POLL (4,000) is above a 2 * SINK_BATCH (2,000) two-feed round, so a full round fits before any flush; maxBuffered = 10 * REDPANDA_MAX_POLL (10,000) holds five such rounds. */
export const SINK_INSERTER = { maxRows: REDPANDA_MAX_POLL * 4, maxBuffered: REDPANDA_MAX_POLL * 10 } as const;

export interface SinkTally {
	rounds: number;
	inserted: number;
	malformed: number;
	failedRounds: number;
}

export interface TelemetrySink {
	/** One bounded poll, insert and commit. Never throws. Returns the consume status. */
	runOnce(): Promise<string>;
	readonly tally: SinkTally;
}

/**
 * Drains the recall topic, and any further `feeds`, into ClickHouse under one consumer group. The handler throws when rows remain buffered after the flush (ClickHouse down), so the
 * consumer commits nothing and the batch is redelivered; the dedupe wrapper keeps a redelivery from inserting twice.
 */
export function createTelemetrySink(deps: { redpanda: Pick<RedpandaPlane, "consumeBatch">; inserter: Pick<BatchInserter, "add" | "flush" | "buffered">; feeds?: readonly SinkFeed[]; applied?: number; onCaughtUp?: () => void }): TelemetrySink {
	const tally: SinkTally = { rounds: 0, inserted: 0, malformed: 0, failedRounds: 0 };
	const feeds = new Map([RECALL_FEED, ...(deps.feeds ?? [])].map((feed) => [feed.topic, feed]));
	const topics = [...feeds.keys()];
	const apply = dedupingConsumer(async (record: RedpandaRecord) => {
		const feed = feeds.get(record.topic);
		const row = feed?.row(record.value) ?? null;
		if (feed === undefined || row === null) {
			tally.malformed += 1;
			return;
		}
		await deps.inserter.add(feed.table, row);
		tally.inserted += 1;
	}, { capacity: deps.applied ?? 20_000 });
	return {
		tally,
		async runOnce() {
			tally.rounds += 1;
			const out = await deps.redpanda.consumeBatch(RECALL_TELEMETRY_GROUP, topics, async (records) => {
				await apply(records);
				await deps.inserter.flush();
				if (deps.inserter.buffered > 0) throw new Error("clickhouse did not take the rows");
			}, { max: SINK_BATCH });
			// XFD-32: a poll that came back short of its batch reached the end of the topic, so ClickHouse holds everything up to now.
			if (out.status === "empty" || (out.status === "committed" && out.handled < SINK_BATCH)) deps.onCaughtUp?.();
			if (out.status === "handler-failed" || out.status === "commit-failed" || out.status === "poll-failed") tally.failedRounds += 1;
			return out.status;
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// NF23 attribution

export interface AttributionRow {
	surface: string;
	recalls: number;
	p50Ms: number;
	p95Ms: number;
	avgEntries: number;
	avgDerived: number;
	degradedRate: number;
}

const attributionSql = (source: string): string => `SELECT surface, count() AS recalls, quantile(0.5)(latency_ms) AS p50_ms, quantile(0.95)(latency_ms) AS p95_ms, avg(entries) AS avg_entries, avg(derived) AS avg_derived, countIf(degraded = 1) / count() AS degraded_rate FROM ${source} WHERE at >= parseDateTimeBestEffort({since:String}) AND at < parseDateTimeBestEffort({until:String}) GROUP BY surface ORDER BY recalls DESC, surface ASC`;
export const ATTRIBUTION_SQL = attributionSql(`${RECALL_EVENTS_TABLE} FINAL`);
/** The same aggregates over the Iceberg copy (XFD-17). Its rows are already deduplicated, and `FINAL` does not apply to it. */
export const ICEBERG_ATTRIBUTION_SQL = attributionSql(ICEBERG_RECALL_EVENTS_TABLE);

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v));

/**
 * Latency and volume per surface over a window. An empty window is an honest empty list; a plane that is off or failing is
 * `unavailable`, never a list of zeros. (Per-source cost is not measured: the event carries counts and latency, not spend.)
 */
export async function recallAttribution(plane: Pick<ClickHousePlane, "query">, window: { since: Date; until: Date }, sql: typeof ATTRIBUTION_SQL | typeof ICEBERG_ATTRIBUTION_SQL = ATTRIBUTION_SQL): Promise<{ ok: true; rows: AttributionRow[] } | { ok: false; reason: "unavailable" }> {
	const result = await plane.query(sql, { since: window.since.toISOString(), until: window.until.toISOString() });
	if (!result.ok) return { ok: false, reason: "unavailable" };
	return {
		ok: true,
		rows: result.value.map((r) => ({ surface: String(r.surface), recalls: num(r.recalls), p50Ms: num(r.p50_ms), p95Ms: num(r.p95_ms), avgEntries: num(r.avg_entries), avgDerived: num(r.avg_derived), degradedRate: num(r.degraded_rate) })),
	};
}

export const SERIES_SQL = `SELECT toStartOfFiveMinutes(at) AS bucket, count() AS n, countIf(degraded = 1) AS bad FROM ${RECALL_EVENTS_TABLE} FINAL WHERE at >= parseDateTimeBestEffort({since:String}) AND at < parseDateTimeBestEffort({until:String}) GROUP BY bucket ORDER BY bucket ASC`;

export const ANOMALY_READER_SQL = `SELECT surface AS source, toUnixTimestamp(toStartOfFiveMinutes(at)) * 1000 AS bucket_ms, quantile(0.95)(latency_ms) AS p95_ms, countIf(degraded = 1) / count() AS err FROM ${RECALL_EVENTS_TABLE} FINAL WHERE at >= now() - INTERVAL 6 HOUR GROUP BY source, bucket_ms ORDER BY bucket_ms ASC, source ASC`;

/**
 * The MF29 anomaly detector's series reader, backed by the recall events in ClickHouse: each surface is a "source", its five-minute
 * latency p95 and degraded rate are the two metrics. The newest, still-filling bucket is left out so a half-full bucket is never scored.
 * A plane that is off or failing is `unavailable`, never an empty series.
 */
export function anomalySeriesReader(plane: Pick<ClickHousePlane, "query">, nowMs: () => number = Date.now): () => Promise<{ outcome: "rows"; rows: { source: string; bucketMs: number; latencyP95Ms: number | null; errorRate: number | null }[] } | { outcome: "unavailable" }> {
	return async () => {
		const result = await plane.query(ANOMALY_READER_SQL);
		if (!result.ok) return { outcome: "unavailable" };
		const currentBucket = Math.floor(nowMs() / 300_000) * 300_000;
		const rows = result.value
			.map((r) => ({ source: String(r.source), bucketMs: num(r.bucket_ms), latencyP95Ms: Number.isFinite(num(r.p95_ms)) ? num(r.p95_ms) : null, errorRate: Number.isFinite(num(r.err)) ? num(r.err) : null }))
			.filter((r) => Number.isFinite(r.bucketMs) && r.bucketMs < currentBucket);
		return { outcome: "rows", rows };
	};
}

export interface SeriesPoint {
	atMs: number;
	total: number;
	bad: number;
}

/** The degraded-rate series in five-minute buckets (NF26's input). `unavailable` when the plane is off or failing. */
export async function recallSeries(plane: Pick<ClickHousePlane, "query">, window: { since: Date; until: Date }): Promise<{ ok: true; points: SeriesPoint[] } | { ok: false; reason: "unavailable" }> {
	const result = await plane.query(SERIES_SQL, { since: window.since.toISOString(), until: window.until.toISOString() });
	if (!result.ok) return { ok: false, reason: "unavailable" };
	return { ok: true, points: result.value.map((r) => ({ atMs: Date.parse(`${String(r.bucket).replace(" ", "T")}Z`), total: num(r.n), bad: num(r.bad) })).filter((p) => Number.isFinite(p.atMs)) };
}
