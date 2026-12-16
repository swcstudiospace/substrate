/**
 * The dataplane router (v1.18 phase 119, NF7): for one data class, the ordered list of stores a read or write should try.
 * Pure: it reads plane states and returns a route; it performs no I/O and holds no state.
 *
 * Contract: with `SUBSTRATE_DATAPLANE_ROUTER` off, or every new plane off or not `ok`, the route equals {@link TODAY}, the fixed
 * route table recorded in `docs/data-planes.md`. A new plane is only ever PREPENDED, and only while its status row is `ok`, so
 * a down plane falls through to today's store. Authoritative classes (`ledger`, `cache`) are never routed.
 */
import type { NatsRowState, PlaneResourceName } from "./fabric/status.ts";

export const DATA_CLASSES = ["vector-recall", "cdc-stream", "telemetry-olap", "event-queue", "ledger", "cache"] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export type StoreName = "qdrant" | "lightrag" | "hindsight" | "redpanda" | "nats-outbox" | "clickhouse" | "databend" | "nats" | "greptime" | "dragonfly";

/** Today's fixed routes (before v1.18): the first store is the primary, the rest are fallbacks. */
export const TODAY: Readonly<Record<DataClass, readonly StoreName[]>> = {
	"vector-recall": ["lightrag", "hindsight"],
	"cdc-stream": ["nats-outbox"],
	"telemetry-olap": ["databend"],
	"event-queue": ["nats"],
	ledger: ["greptime"],
	cache: ["dragonfly"],
};

/** The new plane, if any, that may take the primary slot of a class. Classes absent here have no candidate. */
const CANDIDATE: Partial<Record<DataClass, PlaneResourceName>> = {
	"vector-recall": "qdrant",
	"cdc-stream": "redpanda",
	"telemetry-olap": "clickhouse",
};

export type RouteReason = "router-off" | "authoritative" | "no-candidate" | "plane-not-ok" | "plane-ok";

export interface Route {
	dataClass: DataClass;
	/** Primary first, then fallbacks, no duplicates. */
	stores: readonly StoreName[];
	reason: RouteReason;
}

export type PlaneStates = Partial<Record<PlaneResourceName, NatsRowState>>;

export function routeDataClass(dataClass: DataClass, states: PlaneStates, options: { enabled: boolean }): Route {
	const today = TODAY[dataClass];
	if (!options.enabled) return { dataClass, stores: today, reason: "router-off" };
	if (dataClass === "ledger" || dataClass === "cache") return { dataClass, stores: today, reason: "authoritative" };
	const candidate = CANDIDATE[dataClass];
	if (candidate === undefined) return { dataClass, stores: today, reason: "no-candidate" };
	if (states[candidate] !== "ok") return { dataClass, stores: today, reason: "plane-not-ok" };
	return { dataClass, stores: [candidate, ...today.filter((s) => s !== candidate)], reason: "plane-ok" };
}
