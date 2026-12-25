/**
 * The v1.18 plane flags, read once at boot (NF1, NF3, NF4, NF5, NF7, NF8). Every value is off or unset by default. A plane
 * whose mode is not off must name a valid URL: boot refuses otherwise, naming the variable and never echoing the value.
 */
import { loadIcebergSettings } from "./iceberg.ts";
import { type PlaneMode, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

export interface ExtraPlaneSettings {
	qdrant: { mode: PlaneMode; url: string | null; apiKey: string | undefined };
	redpanda: { mode: PlaneMode; proxyUrl: string | null };
	clickhouse: { mode: PlaneMode; url: string | null; user: string | undefined; password: string | undefined };
	/** `SUBSTRATE_VECTOR_SYNC=on`: memory entries are embedded and upserted into Qdrant. */
	vectorSync: boolean;
	/** `SUBSTRATE_CDC_RELAY=on`: the outbox relay also publishes to Redpanda. */
	cdcRelay: boolean;
	/** `SUBSTRATE_DATAPLANE_ROUTER=on`: the router may prepend an ok plane to a data class's route. */
	router: boolean;
	/** `SUBSTRATE_ICEBERG`, parsed (and validated) here at boot so consumers read config, not the env. Optional only for hand-built literals. */
	icebergMode?: PlaneMode;
}

const on = (raw: string | undefined): boolean => (raw?.trim().toLowerCase() ?? "") === "on";
const nonEmpty = (raw: string | undefined): string | undefined => (raw !== undefined && raw.trim() !== "" ? raw.trim() : undefined);

/** Throws {@link import("./plane-kit.ts").PlaneConfigError} naming the flag only. */
export function loadExtraPlaneSettings(env: Record<string, string | undefined>): ExtraPlaneSettings {
	const qdrantMode = parsePlaneMode("SUBSTRATE_QDRANT", env.SUBSTRATE_QDRANT);
	const redpandaMode = parsePlaneMode("SUBSTRATE_REDPANDA", env.SUBSTRATE_REDPANDA);
	const clickhouseMode = parsePlaneMode("SUBSTRATE_CLICKHOUSE", env.SUBSTRATE_CLICKHOUSE);
	// The server opens no catalog: the lakehouse runs from `scripts/iceberg-lakehouse.ts`. A bad value still refuses boot here, so one shared env file cannot hold it unseen.
	const icebergMode = loadIcebergSettings(env).mode;
	return {
		qdrant: { mode: qdrantMode, url: qdrantMode === "off" ? null : parsePlaneUrl("SUBSTRATE_QDRANT_URL", env.SUBSTRATE_QDRANT_URL), apiKey: nonEmpty(env.SUBSTRATE_QDRANT_API_KEY) },
		redpanda: { mode: redpandaMode, proxyUrl: redpandaMode === "off" ? null : parsePlaneUrl("SUBSTRATE_REDPANDA_PROXY_URL", env.SUBSTRATE_REDPANDA_PROXY_URL) },
		clickhouse: { mode: clickhouseMode, url: clickhouseMode === "off" ? null : parsePlaneUrl("SUBSTRATE_CLICKHOUSE_URL", env.SUBSTRATE_CLICKHOUSE_URL), user: nonEmpty(env.SUBSTRATE_CLICKHOUSE_USER), password: nonEmpty(env.SUBSTRATE_CLICKHOUSE_PASSWORD) },
		vectorSync: on(env.SUBSTRATE_VECTOR_SYNC),
		cdcRelay: on(env.SUBSTRATE_CDC_RELAY),
		router: on(env.SUBSTRATE_DATAPLANE_ROUTER),
		icebergMode,
	};
}

/** True when any v1.18 plane is not off, so the status output and the boot path have something to do. */
export const anyExtraPlane = (s: ExtraPlaneSettings): boolean => s.qdrant.mode !== "off" || s.redpanda.mode !== "off" || s.clickhouse.mode !== "off";
