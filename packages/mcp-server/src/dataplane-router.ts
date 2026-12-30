/**
 * The dataplane router (v1.18 phase 119, NF7): for one data class, the ordered list of stores a read or write should try.
 * Pure: it reads plane states and returns a route; it performs no I/O and holds no state.
 *
 * Contract: with `SUBSTRATE_DATAPLANE_ROUTER` off, or every new plane off or not `ok`, the route equals {@link TODAY}, the fixed
 * route table recorded in `docs/data-planes.md`. A new plane is only ever PREPENDED, and only while its status row is `ok`, so
 * a down plane falls through to today's store. Authoritative classes (`ledger`, `cache`) are never routed.
 *
 * {@link routeRecall} (v1.19 XFD-65) is the recall read path's gate: of the derived recall stores it keeps the ones whose health
 * allows a call and names why each other one was skipped. The memory index is not in it: it always answers.
 * a down plane falls through to today's store. Authoritative classes (`ledger`, `index`, `coordination`) are never routed here;
 * `cache` is derived-cloud-ok via {@link placeRoute} (F-6), so it is not authoritative in this router either.
 *
 * XFD-22 adds placement: every data class has a {@link PlacementPolicy} (its residency and the stores it may ever name), and
 * {@link placeRoute} puts a cloud store in front of a local route only when the policy, the access and the store's state allow
 * it. The local route always stays behind it, so a cloud store that goes down falls back to the local ones.
 */
import type { NatsRowState, PlaneResourceName } from "./fabric/status.ts";

export const DATA_CLASSES = ["vector-recall", "cdc-stream", "telemetry-olap", "event-queue", "ledger", "cache", "index", "index-read", "coordination", "presence"] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export type StoreName = "qdrant" | "lightrag" | "hindsight" | "redpanda" | "nats-outbox" | "clickhouse" | "databend" | "nats" | "greptime" | "dragonfly" | "timescaledb" | CloudStoreName;

/** The hosted stores (v1.19 phase 131). Each holds a derived copy or a cache, never the system of record. */
export const CLOUD_STORES = ["timescaledb-cloud", "dragonfly-cloud", "databend-cloud", "spacetimedb-cloud"] as const;
export type CloudStoreName = (typeof CLOUD_STORES)[number];

/** Today's fixed routes (before v1.18): the first store is the primary, the rest are fallbacks. */
export const TODAY: Readonly<Record<DataClass, readonly StoreName[]>> = {
	"vector-recall": ["lightrag", "hindsight"],
	"cdc-stream": ["nats-outbox"],
	"telemetry-olap": ["databend"],
	"event-queue": ["nats"],
	ledger: ["greptime"],
	cache: ["dragonfly"],
	index: ["timescaledb"],
	"index-read": ["timescaledb"],
	coordination: ["timescaledb"],
	presence: ["dragonfly"],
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
	if (isAuthoritative(dataClass)) return { dataClass, stores: today, reason: "authoritative" };
	const candidate = CANDIDATE[dataClass];
	if (candidate === undefined) return { dataClass, stores: today, reason: "no-candidate" };
	if (states[candidate] !== "ok") return { dataClass, stores: today, reason: "plane-not-ok" };
	return { dataClass, stores: [candidate, ...today.filter((s) => s !== candidate)], reason: "plane-ok" };
}

/** The derived stores a hybrid memory recall may ask, in the order they are reported. */
export const RECALL_STORES = ["qdrant", "lightrag", "anda"] as const;
export type RecallStore = (typeof RECALL_STORES)[number];

/** The states that stop a call. `degraded` does not: a plane whose breaker is half-open needs the call to recover. */
export type RecallSkipReason = Exclude<NatsRowState, "ok" | "degraded">;

export interface RecallRoute {
	stores: readonly RecallStore[];
	skipped: readonly { store: RecallStore; reason: RecallSkipReason }[];
}

/** Which derived recall stores to ask, given each one's state. A store with no reading is `unknown` and is skipped. Router off: every store is asked, as today. Pure. */
export function routeRecall(states: Partial<Record<RecallStore, NatsRowState>>, options: { enabled: boolean }): RecallRoute {
	if (!options.enabled) return { stores: RECALL_STORES, skipped: [] };
	const stores: RecallStore[] = [];
	const skipped: { store: RecallStore; reason: RecallSkipReason }[] = [];
	for (const store of RECALL_STORES) {
		const state = states[store] ?? "unknown";
		if (state === "ok" || state === "degraded") stores.push(store);
		else skipped.push({ store, reason: state });
	}
	return { stores, skipped };
}

/** Whether an answer missed a store that may come back. Such an answer must not be cached, or it would outlive the outage; an `unconfigured` store changes nothing until a restart. */
export function skippedForOutage(skipped: RecallRoute["skipped"] | undefined): boolean {
	return skipped?.some(({ reason }) => reason !== "unconfigured") === true;
}
/** Where a class may live. `derived-cloud-ok`: a cloud copy may answer reads, writes stay local. `cloud-ok`: the cloud store may take both. */
export type Residency = "local-only" | "derived-cloud-ok" | "cloud-ok";

export interface PlacementPolicy {
	dataClass: DataClass;
	residency: Residency;
	/** Every store the class may ever be routed to. */
	stores: readonly StoreName[];
}

/** The systems of record. They stay local whatever a policy says, until an owner decision changes this list. */
const AUTHORITATIVE: readonly DataClass[] = ["ledger", "index", "coordination"];

function isAuthoritative(dataClass: DataClass): boolean {
	return AUTHORITATIVE.includes(dataClass);
}

export function isCloudStore(store: StoreName): store is CloudStoreName {
	return (CLOUD_STORES as readonly string[]).includes(store);
}

const local = (dataClass: DataClass, ...candidates: StoreName[]): PlacementPolicy => ({ dataClass, residency: "local-only", stores: [...candidates, ...TODAY[dataClass]] });
const derived = (dataClass: DataClass, ...candidates: StoreName[]): PlacementPolicy => ({ dataClass, residency: "derived-cloud-ok", stores: [...candidates, ...TODAY[dataClass]] });

/** Today's placement. `presence` is local-only: the SpacetimeDB live board (ADR 0030) is a write-only mirror, never a route. */
export const PLACEMENT: Readonly<Record<DataClass, PlacementPolicy>> = {
	"vector-recall": local("vector-recall", "qdrant"),
	"cdc-stream": local("cdc-stream", "redpanda"),
	"telemetry-olap": derived("telemetry-olap", "databend-cloud", "clickhouse"),
	"event-queue": local("event-queue"),
	ledger: local("ledger"),
	cache: derived("cache", "dragonfly-cloud"),
	index: local("index"),
	"index-read": derived("index-read", "timescaledb-cloud"),
	coordination: local("coordination"),
	presence: local("presence"),
};

/** Why a policy is refused, or null when it is sound: a local-only or authoritative class may name no cloud store. */
export function placementProblem(policy: PlacementPolicy): string | null {
	if (isAuthoritative(policy.dataClass) && policy.residency !== "local-only") return `${policy.dataClass} is authoritative and must be local-only`;
	if (policy.residency === "local-only" && policy.stores.some(isCloudStore)) return `${policy.dataClass} is local-only and may not name a cloud store`;
	return null;
}

export type CloudStates = Partial<Record<CloudStoreName, NatsRowState>>;
export type PlacementReason = "local-only" | "no-cloud-store" | "policy-narrowed" | "local-writes" | "cloud-not-ok" | "cloud-ok" | "policy-mismatch";

export interface PlacedRoute {
	dataClass: DataClass;
	/** Primary first. The last entry is always a local store. */
	stores: readonly StoreName[];
	reason: PlacementReason;
}

/**
 * Applies placement to a local route. Pure. A cloud store is only ever prepended, and only when the class's residency allows it,
 * the access is one it may take and its state is `ok`. A policy that contradicts itself is held to its stricter half: a local-only
 * or authoritative class never gets a cloud store, whatever `stores` names.
 */
export function placeRoute(
	route: Pick<Route, "dataClass" | "stores">,
	cloud: CloudStates,
	options: { access?: "read" | "write"; policy?: PlacementPolicy } = {},
): PlacedRoute {
	const { dataClass } = route;
	const policy = options.policy ?? PLACEMENT[dataClass];
	// No duplicates, and the local fallback is never empty: an empty or all-cloud incoming route falls back to today's local stores, so the last entry is always a local store.
	const ceilingStores = new Set<string>(PLACEMENT[dataClass].stores);
	const localStores = [...new Set(route.stores.filter((store) => !isCloudStore(store) && ceilingStores.has(store)))];
	const stores = localStores.length > 0 ? localStores : TODAY[dataClass].filter((store) => !isCloudStore(store));
	// A caller-supplied policy is only trusted for its own class, and today's placement for the class is the ceiling:
	// a policy may narrow residency or stores, never widen them past what PLACEMENT allows the class.
	const ceiling = PLACEMENT[dataClass];
	if (policy.dataClass !== dataClass) return { dataClass, stores, reason: "policy-mismatch" };
	const rank = (residency: Residency): number => (residency === "local-only" ? 0 : residency === "derived-cloud-ok" ? 1 : 2);
	const residency = rank(policy.residency) < rank(ceiling.residency) ? policy.residency : ceiling.residency;
	if (residency === "local-only" || isAuthoritative(dataClass)) return { dataClass, stores, reason: "local-only" };
	const candidates = policy.stores.filter(isCloudStore).filter((store) => ceiling.stores.includes(store));
	if (candidates.length === 0) {
		// Distinguish a caller policy that narrowed/dropped every cloud store from a class whose ceiling names none.
		const ceilingHasCloud = ceiling.stores.some(isCloudStore);
		return { dataClass, stores, reason: ceilingHasCloud ? "policy-narrowed" : "no-cloud-store" };
	}
	if (options.access === "write" && residency !== "cloud-ok") return { dataClass, stores, reason: "local-writes" };
	const up = [...new Set(candidates.filter((store) => cloud[store] === "ok"))].filter((store) => !(stores as readonly string[]).includes(store));
	if (up.length === 0) return { dataClass, stores, reason: "cloud-not-ok" };
	return { dataClass, stores: [...up, ...stores], reason: "cloud-ok" };
}
