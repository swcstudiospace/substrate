import { envFlag } from "./env-flag.ts";

/**
 * The v1.18 phase 122 analytics switches (NF22, NF24), read once at boot. Every value defaults off; off is byte-identical to v1.17.
 * They only matter when the plane they feed is on: telemetry needs Redpanda, the sink needs Redpanda and ClickHouse, drift needs
 * the Qdrant embedding sync.
 */
export interface AnalyticsSettings {
	/** `SUBSTRATE_RECALL_TELEMETRY=on`: each memory search publishes one event (query hash and counts, never text) to Redpanda. */
	recallTelemetry: boolean;
	/** `SUBSTRATE_TOOL_TELEMETRY=on`: each MCP tool call publishes one event (surface, tool, outcome, latency; never arguments) to Redpanda, and the sink drains that topic too. */
	toolTelemetry: boolean;
	/** `SUBSTRATE_TELEMETRY_SINK=on`: a loop drains the telemetry topics into ClickHouse. */
	telemetrySink: boolean;
	/** `SUBSTRATE_EMBEDDING_DRIFT=on`: the embedding sync feeds a per-bank centroid drift detector. */
	embeddingDrift: boolean;
}

export const ANALYTICS_OFF: AnalyticsSettings = { recallTelemetry: false, toolTelemetry: false, telemetrySink: false, embeddingDrift: false };

export function loadAnalyticsSettings(env: Record<string, string | undefined>): AnalyticsSettings {
	return { recallTelemetry: envFlag(env.SUBSTRATE_RECALL_TELEMETRY), toolTelemetry: envFlag(env.SUBSTRATE_TOOL_TELEMETRY), telemetrySink: envFlag(env.SUBSTRATE_TELEMETRY_SINK), embeddingDrift: envFlag(env.SUBSTRATE_EMBEDDING_DRIFT) };
}
