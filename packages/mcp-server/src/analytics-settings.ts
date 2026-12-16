/**
 * The v1.18 phase 122 analytics switches (NF22, NF24), read once at boot. Every value defaults off; off is byte-identical to v1.17.
 * They only matter when the plane they feed is on: telemetry needs Redpanda, the sink needs Redpanda and ClickHouse, drift needs
 * the Qdrant embedding sync.
 */
export interface AnalyticsSettings {
	/** `SUBSTRATE_RECALL_TELEMETRY=on`: each memory search publishes one event (query hash and counts, never text) to Redpanda. */
	recallTelemetry: boolean;
	/** `SUBSTRATE_TELEMETRY_SINK=on`: a loop drains the telemetry topic into ClickHouse. */
	telemetrySink: boolean;
	/** `SUBSTRATE_EMBEDDING_DRIFT=on`: the embedding sync feeds a per-bank centroid drift detector. */
	embeddingDrift: boolean;
}

const on = (raw: string | undefined): boolean => (raw?.trim().toLowerCase() ?? "") === "on";

export const ANALYTICS_OFF: AnalyticsSettings = { recallTelemetry: false, telemetrySink: false, embeddingDrift: false };

export function loadAnalyticsSettings(env: Record<string, string | undefined>): AnalyticsSettings {
	return { recallTelemetry: on(env.SUBSTRATE_RECALL_TELEMETRY), telemetrySink: on(env.SUBSTRATE_TELEMETRY_SINK), embeddingDrift: on(env.SUBSTRATE_EMBEDDING_DRIFT) };
}
