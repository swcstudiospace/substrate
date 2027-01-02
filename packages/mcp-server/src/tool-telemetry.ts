/**
 * Tool telemetry (v1.24 phase 167, DM-167-02). One event per MCP tool call goes to the Redpanda topic `fabric-telemetry.tool`;
 * the telemetry sink (`recall-telemetry.ts`) drains it into the ClickHouse table `substrate_tool_events`. The event carries the
 * surface, the bounded tool label, the outcome and the latency: never arguments, never text.
 */
import { randomUUID } from "node:crypto";
import type { RedpandaPlane } from "./planes/redpanda.ts";
import type { PublishOutcome, SinkFeed } from "./recall-telemetry.ts";

export const TOOL_TELEMETRY_TOPIC = "fabric-telemetry.tool";
export const TOOL_EVENTS_TABLE = "substrate_tool_events";

/** Applied by the operator, as migration `0002` of `clickhouse-migrations.ts`: see docs/runbooks/clickhouse-telemetry.md. */
export const TOOL_EVENTS_DDL = `CREATE TABLE IF NOT EXISTS ${TOOL_EVENTS_TABLE} (
	event_id String,
	at DateTime64(3, 'UTC'),
	surface LowCardinality(String),
	tool LowCardinality(String),
	outcome LowCardinality(String),
	latency_ms UInt32
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (surface, tool, event_id)
TTL toDateTime(at) + INTERVAL 30 DAY`;

export interface ToolTelemetryEvent {
	eventId: string;
	/** ISO instant. */
	at: string;
	surface: string;
	tool: string;
	outcome: "ok" | "error" | "denied";
	latencyMs: number;
}

/**
 * What the tool door reports about one call.
 * `sessionId` is in-process only, for recall-nudge suppression, and must never be copied into a `ToolTelemetryEvent`.
 */
export type ToolCallReport = Pick<ToolTelemetryEvent, "surface" | "tool" | "outcome" | "latencyMs"> & { readonly sessionId?: string };

/** The event id is random: the calls of one batch share surface, tool and instant, and each is its own row. */
export function buildToolEvent(report: ToolCallReport, atMs: number, eventId: string = randomUUID()): ToolTelemetryEvent {
	return {
		eventId,
		at: new Date(atMs).toISOString(),
		surface: report.surface,
		tool: report.tool,
		outcome: report.outcome,
		latencyMs: Math.max(0, Math.min(4_294_967_295, Math.round(report.latencyMs))),
	};
}

/** Parses one topic record's value; null when it is not a well-formed event. Fields the event does not declare are dropped. */
export function parseToolEvent(value: string): ToolTelemetryEvent | null {
	try {
		const v: Partial<ToolTelemetryEvent> | null = JSON.parse(value);
		if (v === null || typeof v !== "object") return null;
		const { eventId, at, surface, tool, outcome, latencyMs } = v;
		if (typeof eventId !== "string" || eventId === "" || typeof at !== "string" || Number.isNaN(Date.parse(at))) return null;
		if (typeof surface !== "string" || surface === "" || typeof tool !== "string" || tool === "") return null;
		if (outcome !== "ok" && outcome !== "error" && outcome !== "denied") return null;
		if (typeof latencyMs !== "number" || !Number.isFinite(latencyMs) || latencyMs < 0) return null;
		return { eventId, at, surface, tool, outcome, latencyMs };
	} catch {
		return null;
	}
}

/** One ClickHouse row for an event; the column names are the DDL's. */
export function toToolRow(event: ToolTelemetryEvent): Record<string, unknown> {
	return { event_id: event.eventId, at: event.at.replace("T", " ").replace("Z", ""), surface: event.surface, tool: event.tool, outcome: event.outcome, latency_ms: event.latencyMs };
}

/** The telemetry sink's feed for this topic. */
export const TOOL_SINK_FEED: SinkFeed = {
	topic: TOOL_TELEMETRY_TOPIC,
	table: TOOL_EVENTS_TABLE,
	row(value) {
		const event = parseToolEvent(value);
		return event === null ? null : toToolRow(event);
	},
};

/** Fire-and-forget safe: never throws. */
export async function publishToolEvent(plane: Pick<RedpandaPlane, "publish">, event: ToolTelemetryEvent): Promise<PublishOutcome> {
	try {
		const result = await plane.publish(TOOL_TELEMETRY_TOPIC, { key: event.surface, value: JSON.stringify(event), dedupeKey: event.eventId });
		return result.ok ? "published" : result.outcome === "skipped" ? "skipped" : "failed";
	} catch {
		return "failed";
	}
}
