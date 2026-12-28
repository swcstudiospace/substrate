/**
 * Security, governance and cost report rows (phase 137, XFD-85…90): per-plane
 * usage showback (counts and bytes only — currency is never computed here),
 * the data-residency inventory over the existing store registry, audit-record
 * completeness for plane calls, and the retention table with a dry-run expiry
 * listing. Every builder is pure and report-only: nothing is priced, routed,
 * deleted or sent. The router-matrix leg of the residency inventory (XFD-22,
 * phase 131) is read from `PLACEMENT`: every data class lists each store it may
 * name with that store's class and egress.
 */
import type { SubstrateConfig } from "../config.ts";
import { PLACEMENT, TODAY, type DataClass, type PlacementPolicy, type Residency, type StoreName } from "../dataplane-router.ts";
import { classifyEndpoint, hasEndpointTarget, type EndpointClass } from "../db-endpoints.ts";
import { LEDGER_TTL, type RetentionPlan } from "../loop-retention.ts";
import type { PlaneCallResult, PlaneProbeResult, PlaneSnapshot } from "../planes/plane-kit.ts";
import { SPACETIME_URL } from "../planes/spacetime.ts";
import { DB_PLANES, FABRIC_RESOURCES, RESOURCE_OF_PLANE, type FabricFacts, type FabricResourceName } from "./types.ts";

/** One plane's usage reading: requests served, and bytes in each direction when measured. */
export interface ShowbackReading {
	plane: string;
	requests: number;
	bytesIn: number | null;
	bytesOut: number | null;
}

/**
 * One showback row: counts and bytes, never a price. `priced` is the literal
 * `false` so a reader can prove no currency math reached this surface; an
 * unmeasured count is `null`, never a fabricated zero.
 */
export interface ShowbackRow {
	plane: string;
	requests: number | null;
	bytesIn: number | null;
	bytesOut: number | null;
	priced: false;
}

function countOrNull(value: number | null): number | null {
	return value !== null && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

/** The showback row for one reading. Pure. */
export function showbackRow(reading: ShowbackReading): ShowbackRow {
	return {
		plane: reading.plane,
		requests: countOrNull(reading.requests),
		bytesIn: countOrNull(reading.bytesIn),
		bytesOut: countOrNull(reading.bytesOut),
		priced: false,
	};
}

/** Showback rows for every reading, in input order. Pure. */
export function buildShowbackRows(readings: readonly ShowbackReading[]): ShowbackRow[] {
	return readings.map(showbackRow);
}

/**
 * The showback row a plane snapshot already counts: every served call
 * (succeeded or failed) is a request; skipped calls served nothing (an off
 * plane increments `skipped` on every call) and are never counted. Bytes
 * the plane did not measure read `null`, never zero. Pure.
 */
export function showbackRowFromSnapshot(plane: string, snapshot: PlaneSnapshot): ShowbackRow {
	return showbackRow({ plane, requests: snapshot.succeeded + snapshot.failed, bytesIn: snapshot.bytesIn ?? null, bytesOut: snapshot.bytesOut ?? null });
}

// ── Data-residency inventory (XFD-86, minimal) ──────────────────────────────

/** Whether a store holds the only copy of its data (`authoritative`) or a rebuildable mirror (`derived`). */
export type StoreClass = "authoritative" | "derived";

/** Every store the inventory knows: the fabric registry, every store `PLACEMENT` names, and the planes beside them. */
export type ResidencyStore = FabricResourceName | StoreName | "r2" | "iceberg" | "superset";

/**
 * The classification of every store: the ledger, the index (with its NATS
 * outbox table) and the R2 ledger archive hold state nothing else can rebuild;
 * every cache, mirrored plane, hosted copy and dashboard store is derived.
 */
export const STORE_CLASSIFICATION: Readonly<Record<ResidencyStore, StoreClass>> = {
	dragonfly: "derived",
	"timescaledb-index": "authoritative",
	timescaledb: "authoritative",
	"nats-outbox": "authoritative",
	greptime: "authoritative",
	r2: "authoritative",
	lightrag: "derived",
	hindsight: "derived",
	anda: "derived",
	tei: "derived",
	databend: "derived",
	"tailscale-proxy": "derived",
	corpus: "derived",
	qdrant: "derived",
	redpanda: "derived",
	clickhouse: "derived",
	nats: "derived",
	iceberg: "derived",
	superset: "derived",
	"timescaledb-cloud": "derived",
	"dragonfly-cloud": "derived",
	"databend-cloud": "derived",
	"spacetimedb-cloud": "derived",
};

/** A store was routed to or listed without anyone deciding whether it is authoritative or derived. */
export class UnclassifiedStoreError extends Error {
	constructor(store: string) {
		super(`store ${store} has no residency classification`);
		this.name = "UnclassifiedStoreError";
	}
}

/** The class of `store`; throws {@link UnclassifiedStoreError} rather than guessing one. Pure. */
export function classifyStore(store: string): StoreClass {
	if (!Object.hasOwn(STORE_CLASSIFICATION, store)) throw new UnclassifiedStoreError(store);
	return STORE_CLASSIFICATION[store as ResidencyStore];
}

/** The stores the fabric registry has no row for; their endpoint classes come from {@link storeEndpointsOf}. */
export const UNREGISTERED_STORES = ["qdrant", "redpanda", "clickhouse", "nats", "r2", "iceberg", "superset", "timescaledb-cloud", "dragonfly-cloud", "databend-cloud", "spacetimedb-cloud"] as const satisfies readonly ResidencyStore[];
export type UnregisteredStore = (typeof UNREGISTERED_STORES)[number];

/** A configured store's endpoint class, or null when it is configured but its URL names no class. A store that is not configured has no entry. */
export type StoreEndpoints = Partial<Record<UnregisteredStore, EndpointClass | null>>;

/** The endpoint classes of the stores outside the fabric registry, from the boot settings. No URL leaves this function. */
export function storeEndpointsOf(config: Pick<SubstrateConfig, "extraPlanes" | "fabricDataplane" | "superset" | "spacetime" | "spacetimeControl" | "cloudPlanes" | "dbEndpoints">, icebergCatalogUrl: string | null): StoreEndpoints {
	const { allow, cloudSuffixes, classes } = config.dbEndpoints;
	const out: StoreEndpoints = {};
	const named = (store: UnregisteredStore, url: string | null | undefined) => {
		if (url === null || url === undefined || url === "") return;
		out[store] = hasEndpointTarget(url) ? classifyEndpoint("tei", url, allow, cloudSuffixes) : null;
	};
	named("qdrant", config.extraPlanes.qdrant.url);
	named("redpanda", config.extraPlanes.redpanda.proxyUrl);
	named("clickhouse", config.extraPlanes.clickhouse.url);
	if (config.fabricDataplane.nats !== "off") named("nats", config.fabricDataplane.natsUrl);
	named("r2", config.fabricDataplane.r2?.endpoint);
	named("iceberg", icebergCatalogUrl);
	named("superset", config.superset?.url);
	if (config.spacetime !== null || config.spacetimeControl !== null) named("spacetimedb-cloud", SPACETIME_URL);
	if (config.cloudPlanes.index !== null) out["timescaledb-cloud"] = config.cloudPlanes.index.endpointClass;
	const databend = config.cloudPlanes.databend;
	if (databend !== null && databend.mode !== "off") out["databend-cloud"] = databend.endpointClass;
	if (classes.dragonfly === "cloud-tls") out["dragonfly-cloud"] = "cloud-tls";
	return out;
}

/** Where data of one endpoint class can leave the host. `unknown` is fail-closed: the class was never named, so no egress is invented. */
export type EgressClass = "none-loopback" | "tailscale" | "direct-internet" | "unconfigured" | "unknown";

/** The egress class of an endpoint class. Pure. An unrecognised class reads `unknown`, never a guessed `direct-internet`. */
export function egressOf(endpointClass: EndpointClass | null | undefined): EgressClass {
	if (endpointClass === undefined || endpointClass === null) return "unconfigured";
	switch (endpointClass) {
		case "loopback":
			return "none-loopback";
		case "proxy":
			return "tailscale";
		case "direct":
		case "cloud-tls":
			return "direct-internet";
		default:
			return "unknown";
	}
}

/** One store in the residency inventory: its class, its resource and where its data can egress. */
export interface ResidencyRow {
	resource: FabricResourceName | UnregisteredStore;
	storeClass: StoreClass;
	egress: EgressClass;
}

/** What the inventory reads: the endpoint classes and configuration the boot already names. `FabricFacts` satisfies it. */
export interface ResidencyFacts extends Pick<FabricFacts, "endpoints" | "hindsightEndpoint" | "lightragEndpoint" | "corpusQuarantine" | "corpusDrift" | "storeEndpoints"> {
	services?: Partial<Record<keyof FabricFacts["services"], { configured: boolean }>>;
	tei: { endpointClass: EndpointClass | null };
	anda: { endpointClass: EndpointClass | null };
	databend: { endpointClass: EndpointClass | null };
	corpus: { enabled: boolean; unread: FabricFacts["corpus"]["unread"]; readings: FabricFacts["corpus"]["readings"] };
}

/**
 * The residency inventory: one row per fabric resource and per store outside
 * that registry, classified authoritative/derived, with the egress its
 * configured endpoint class allows (`unconfigured` while no endpoint is set,
 * `unknown` when the facts carry no {@link StoreEndpoints} to say). Pure.
 */
export function residencyInventory(facts: ResidencyFacts): ResidencyRow[] {
	const egressByResource = new Map<FabricResourceName, EgressClass>();
	// Only a named (non-null) class sets egress here. A configured store whose class is absent/null
	// (never named by the boot, or unclassifiable at config time) falls through to the configured
	// fallback below and reads `unknown`, never an invented `unconfigured`/`direct-internet`.
	const setIfNamed = (resource: FabricResourceName, endpointClass: EndpointClass | null | undefined) => {
		if (endpointClass !== undefined && endpointClass !== null) egressByResource.set(resource, egressOf(endpointClass));
	};
	for (const plane of DB_PLANES) setIfNamed(RESOURCE_OF_PLANE[plane], facts.endpoints[plane]);
	setIfNamed("tei", facts.tei.endpointClass);
	setIfNamed("anda", facts.anda.endpointClass);
	setIfNamed("databend", facts.databend.endpointClass);
	// Configured-but-unclassifiable DB/other planes: an absent endpoint class with a positively
	// configured service is `unknown`, never `unconfigured` via the fallback below. An absent
	// services reading proves nothing about configuration, so it falls through to `unconfigured`.
	for (const plane of DB_PLANES) {
		const resource = RESOURCE_OF_PLANE[plane];
		if (facts.endpoints[plane] === undefined && facts.services?.[resource]?.configured) egressByResource.set(resource, "unknown");
	}
	if (facts.tei.endpointClass === null && facts.services?.tei?.configured === true) egressByResource.set("tei", "unknown");
	if (facts.anda.endpointClass === null && facts.services?.anda?.configured === true) egressByResource.set("anda", "unknown");
	if (facts.databend.endpointClass === null && facts.services?.databend?.configured === true) egressByResource.set("databend", "unknown");
	setIfNamed("hindsight", facts.hindsightEndpoint);
	setIfNamed("lightrag", facts.lightragEndpoint);
	// An explicitly-present null endpoint is `unknown` egress only for a positively configured
	// store: the boot emits it when a URL was set but unclassifiable (hindsightEnv.urlSet /
	// config.lightrag), and the services reading then proves configuration. Null with an
	// unconfigured or absent services reading proves nothing was configured, so it falls
	// through to the `unconfigured` fallback below rather than overstating egress.
	if ("hindsightEndpoint" in facts && facts.hindsightEndpoint === null && facts.services?.hindsight?.configured === true) egressByResource.set("hindsight", "unknown");
	if ("lightragEndpoint" in facts && facts.lightragEndpoint === null && facts.services?.lightrag?.configured === true) egressByResource.set("lightrag", "unknown");
	// The proxy's egress is `tailscale` only while some configured plane actually rides it (any plane, not just DB planes);
	// with no proxy rider the facts cannot prove the proxy itself is unconfigured (it may serve non-DB planes), so the
	// fallback below reads `unknown` when any endpoint is named, `unconfigured` only when nothing is configured.
	const anyProxy = [...Object.values(facts.endpoints), facts.tei.endpointClass, facts.anda.endpointClass, facts.databend.endpointClass, facts.hindsightEndpoint, facts.lightragEndpoint].includes("proxy");
	if (anyProxy) egressByResource.set("tailscale-proxy", egressOf("proxy"));
	// Corpus `enabled` only means SUBSTRATE_CORPUS=on; it does not prove a loopback source, so egress is unknown, never none-loopback.
	if (facts.corpus.enabled) egressByResource.set("corpus", "unknown");
	const registered: ResidencyRow[] = FABRIC_RESOURCES.map((resource) => {
		let egress = egressByResource.get(resource);
		if (egress === undefined) {
			// `tailscale-proxy`/`corpus` are not service readings: with no proxy plane / corpus disabled they are
			// unconfigured, never `unknown` via a cast into `facts.services`.
			if (resource === "tailscale-proxy") {
				const anyNamed = [...Object.values(facts.endpoints), facts.tei.endpointClass, facts.anda.endpointClass, facts.databend.endpointClass, facts.hindsightEndpoint, facts.lightragEndpoint].some((c) => c !== undefined && c !== null);
				egress = anyNamed ? "unknown" : "unconfigured";
			} else if (resource === "corpus") {
				// Disabled corpus with gathered evidence (readings, an unread reason, or quarantine/drift counts) may still be read via ingest roots: unknown, never unconfigured.
				const hasEvidence = facts.corpus.unread !== null || Object.values(facts.corpus.readings).some((v) => v !== null) || facts.corpusQuarantine !== undefined || facts.corpusDrift !== undefined;
				egress = hasEvidence ? "unknown" : "unconfigured";
			} else {
				// A configured store whose endpoint class the boot did not name has
				// unknown egress: never invent a direct-internet classification.
				const reading: { configured?: boolean } | undefined = facts.services?.[resource];
				egress = reading?.configured ? "unknown" : "unconfigured";
			}
		}
		return { resource, storeClass: STORE_CLASSIFICATION[resource], egress };
	});
	const { storeEndpoints } = facts;
	const unregistered: ResidencyRow[] = UNREGISTERED_STORES.map((resource) => {
		let egress: EgressClass = "unknown";
		if (storeEndpoints !== undefined) {
			const endpointClass = storeEndpoints[resource];
			egress = endpointClass === undefined ? "unconfigured" : endpointClass === null ? "unknown" : egressOf(endpointClass);
		}
		return { resource, storeClass: STORE_CLASSIFICATION[resource], egress };
	});
	return [...registered, ...unregistered];
}

/** The names `PLACEMENT` uses that the inventory lists under another row: the outbox is a table of the index. */
const INVENTORY_ROW_OF: Partial<Record<StoreName, ResidencyRow["resource"]>> = { timescaledb: "timescaledb-index", "nats-outbox": "timescaledb-index" };

/** One data class under placement: its residency, the class of its primary store today, and every store it may name with its egress. */
export interface PlacementResidencyRow {
	dataClass: DataClass;
	residency: Residency;
	storeClass: StoreClass;
	stores: { store: StoreName; storeClass: StoreClass; egress: EgressClass }[];
}

/** The residency view per `PLACEMENT` data class. Throws {@link UnclassifiedStoreError} on a store nobody classified. Pure. */
export function placementResidency(inventory: readonly ResidencyRow[], placement: Readonly<Record<string, PlacementPolicy>> = PLACEMENT): PlacementResidencyRow[] {
	const egress = new Map(inventory.map((row) => [row.resource, row.egress]));
	return Object.values(placement).map(({ dataClass, residency, stores }) => ({
		dataClass,
		residency,
		storeClass: classifyStore(TODAY[dataClass][0] ?? ""),
		stores: stores.map((store) => ({ store, storeClass: classifyStore(store), egress: egress.get(INVENTORY_ROW_OF[store] ?? (store as ResidencyRow["resource"])) ?? "unknown" })),
	}));
}

/** The served residency view: the inventory and the same facts per data class. */
export interface ResidencyView {
	stores: ResidencyRow[];
	placement: PlacementResidencyRow[];
}

export function residencyView(facts: ResidencyFacts): ResidencyView {
	const stores = residencyInventory(facts);
	return { stores, placement: placementResidency(stores) };
}

// ── Audit-record completeness (XFD-88) ──────────────────────────────────────

/** The closed outcome vocabulary of a plane audit record. No other value reaches an audit record. A failed probe reads as its `failed-*` outcome, like a failed call. */
export const AUDIT_OUTCOMES = ["succeeded", "skipped-off", "failed-timeout", "failed-error", "failed-breaker-open", "probed-ok"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/**
 * One audit record: a plane name and a closed outcome. That is the whole
 * shape by construction, so no URL, key, payload or error text can reach it.
 */
export interface PlaneAuditRecord {
	plane: string;
	outcome: AuditOutcome;
}

/**
 * The audit record for one settled plane call or probe. Pure. A result is `probed-ok` only when it is a probe: a
 * bare `{ ok: true }` or `outcome: "probed"`, with no carried value. A carried value, or any other outcome
 * (a NATS publish settles as `outcome: "published"` with no value), is a succeeded call.
 */
export function auditRecordForResult(plane: string, result: PlaneCallResult<unknown> | PlaneProbeResult | { ok: true }): PlaneAuditRecord {
	// Guard every field read: a mis-typed runtime result (null, non-object, no `ok`) is a failed
	// call, never a throw and never a guessed probe outcome.
	if (result === null || typeof result !== "object" || !("ok" in result)) return { plane, outcome: "failed-error" };
	if (result.ok) {
		const outcome = "outcome" in result ? (result as { outcome?: unknown }).outcome : undefined;
		// PlaneProbeResult is `{ok:true, outcome:"probed"}` with no carried value (plane-kit.ts); a probe
		// carrying an explicit `value: undefined` is still that probe. Only a truthy carried value
		// proves a call result: a probe carrying a falsy-but-defined value (0, false, "") stays probed.
		const carried = "value" in result ? (result as { value?: unknown }).value : undefined;
		if (outcome === "probed" && !carried) return { plane, outcome: "probed-ok" };
		if ("value" in result) return { plane, outcome: "succeeded" };
		// A bare `{ ok: true }` with no probe outcome proves neither, so it records as a succeeded call.
		return { plane, outcome: "succeeded" };
	}
	const failure = result as { outcome?: unknown; reason?: unknown };
	// A named failure reason outranks a mis-typed `outcome`: a failed probe/call carrying
	// `outcome: "skipped"` alongside `reason: "timeout"`/`"breaker-open"` must keep that
	// distinction. Only a genuine skip (reason `off`, or no recognised failure reason) is skipped-off.
	if (failure.reason === "breaker-open") return { plane, outcome: "failed-breaker-open" };
	if (failure.reason === "timeout") return { plane, outcome: "failed-timeout" };
	if (failure.outcome === "skipped") return { plane, outcome: "skipped-off" };
	// Failed probes and failed calls share this shape (`outcome: "failed"` + `reason`), so both
	// read here by reason alone; a missing/unrecognised reason is `failed-error`, never a crash.
	return { plane, outcome: failure.reason === "timeout" ? "failed-timeout" : "failed-error" };
}

// ── Retention table and dry-run expiry (XFD-89) ─────────────────────────────

/** What must hold before a plane's expiry may even be proposed. */
export type RetentionGate = "ledger-archive" | "per-plane-flag" | "none";

/** One row of the retention table: a plane, its TTL when one is enforced, and its gate. */
export interface RetentionRow {
	plane: string;
	/** The enforced TTL, or `null` while the plane expires nothing. */
	ttl: string | null;
	gate: RetentionGate;
}

/**
 * The retention table per plane that exists on main. The ledger expires at
 * `LEDGER_TTL` only behind the verified-archive gate; the index sweeps only
 * under its own flag; every other plane here expires nothing in code.
 */
/**
 * Retention-plane aliases to fabric resource names: the ledger is the
 * Greptime plane and the index is TimescaleDB (`postgres` is the index's
 * data-plane name). Candidates and table lookups are normalised through
 * {@link retentionPlaneOf} so either vocabulary reaches the same row.
 */
export const RETENTION_RESOURCE_ALIASES: Readonly<Record<string, string>> = {
	ledger: "greptime",
	index: "timescaledb-index",
	postgres: "timescaledb-index",
};

/** Back-compatible export name for {@link RETENTION_RESOURCE_ALIASES}. */
export const RETENTION_PLANE_ALIASES = RETENTION_RESOURCE_ALIASES;

/** The fabric resource name for a retention plane name (`ledger`/`index`/`postgres` map onto `greptime`/`timescaledb-index`). Pure. */
export function retentionPlaneOf(plane: string): string {
	return RETENTION_RESOURCE_ALIASES[plane] ?? plane;
}

export const RETENTION_TABLE: readonly RetentionRow[] = [
	{ plane: "greptime", ttl: LEDGER_TTL, gate: "ledger-archive" },
	{ plane: "timescaledb-index", ttl: null, gate: "per-plane-flag" },
	{ plane: "dragonfly", ttl: null, gate: "none" },
	{ plane: "databend", ttl: null, gate: "none" },
	{ plane: "qdrant", ttl: null, gate: "none" },
	{ plane: "redpanda", ttl: null, gate: "none" },
	{ plane: "clickhouse", ttl: null, gate: "none" },
	{ plane: "nats", ttl: null, gate: "none" },
	{ plane: "lightrag", ttl: null, gate: "none" },
	{ plane: "hindsight", ttl: null, gate: "none" },
	{ plane: "anda", ttl: null, gate: "none" },
	{ plane: "tei", ttl: null, gate: "none" },
	{ plane: "tailscale-proxy", ttl: null, gate: "none" },
	{ plane: "corpus", ttl: null, gate: "none" },
	{ plane: "r2", ttl: null, gate: "none" },
	{ plane: "iceberg", ttl: null, gate: "none" },
];

/** One expiry candidate as injected by the caller: a plane, an id and its age in days. */
export interface ExpiryCandidate {
	plane: string;
	id: string;
	ageDays: number;
}

/** The gate state of one candidate in a dry run. */
export type ExpiryGateState = "candidate" | "blocked-archive-gate" | "blocked-per-plane-flag" | "blocked-no-gate" | "blocked-unknown-gate" | "no-ttl" | "not-expired";

/** Optional dry-run inputs: per-plane flag state for `per-plane-flag` gates (absent means every such gate is blocked), and a retention table override for callers modelling a future plane. */
export interface DryRunExpiryOptions {
	perPlaneFlags?: Readonly<Record<string, boolean>>;
	table?: readonly RetentionRow[];
}

function ttlDaysOf(ttl: string): number | null {
	const match = /^(\d+)d$/.exec(ttl.trim());
	return match ? Number(match[1]) : null;
}

/** One dry-run expiry row. `deletes` is the literal `false`: a dry run deletes nothing. */
export interface ExpiryRow {
	plane: string;
	id: string;
	ageDays: number;
	gateState: ExpiryGateState;
	deletes: false;
}

/**
 * The dry-run expiry listing for `candidates` against the ledger retention
 * plan: ledger candidates are `candidate` only when the plan proposes the
 * TTL (verified archive covering every expiring day), otherwise
 * `blocked-archive-gate`; a plane with no TTL reads `no-ttl`. Nothing is
 * deleted and no delete callback exists to call. Pure.
 */
export function dryRunExpiry(candidates: readonly ExpiryCandidate[], ledgerPlan: RetentionPlan, options: DryRunExpiryOptions = {}): ExpiryRow[] {
	const rowByPlane = new Map((options.table ?? RETENTION_TABLE).map((row) => [retentionPlaneOf(row.plane), row]));
	// A flag counts when its key, the candidate plane, or the row plane — in either alias or
	// canonical vocabulary — names this plane explicitly on.
	const flagOn = (plane: string): boolean => {
		const flags = options.perPlaneFlags;
		if (flags === undefined) return false;
		const target = retentionPlaneOf(plane);
		return Object.entries(flags).some(([key, value]) => value === true && (key === plane || retentionPlaneOf(key) === target));
	};
	return candidates.map((candidate) => {
		const row = rowByPlane.get(retentionPlaneOf(candidate.plane));
		const flagged = row !== undefined && (flagOn(row.plane) || flagOn(candidate.plane));
		let gateState: ExpiryGateState;
		// The per-plane-flag gate is read before `no-ttl`: the index row (ttl null, per-plane-flag)
		// reads blocked-per-plane-flag until its flag is on, then no-ttl explicitly while no TTL
		// is enforced — the gate is never dead behind the null TTL.
		if (row === undefined) {
			gateState = "no-ttl";
		} else if (row.gate !== "ledger-archive" && row.gate !== "per-plane-flag" && row.gate !== "none") {
			// Unrecognised gate fails closed before the TTL and per-plane-flag checks, so ttl null
			// never masks it as `no-ttl` and a flag can never appear to clear a bogus gate value.
			gateState = "blocked-unknown-gate";
		} else if (row.gate === "per-plane-flag" && !flagged) {
			gateState = "blocked-per-plane-flag";
		} else if (row.ttl === null) {
			gateState = "no-ttl";
		} else {
			const ttlDays = ttlDaysOf(row.ttl);
			// Archive gate first: a ledger candidate whose day the plan does not
			// cover (or whose plan proposes no TTL) reports blocked-archive-gate
			// at any age, so the TTL age check never masks the gate state.
			if (
				row.gate === "ledger-archive" &&
				(!ledgerPlan.setTtlProposed || ledgerPlan.expiringDays === undefined || !ledgerPlan.expiringDays.includes(candidate.id))
			) {
				gateState = "blocked-archive-gate";
			} else if (row.gate === "none") {
				// `none` with any TTL (parseable or not, e.g. `soon`) is contradictory (no gate
				// guards expiry): surface the misconfiguration as blocked at any age, never mask
				// it as not-expired/`no-ttl` and never an ungated candidate. We are in the
				// `ttl !== null` branch, so any string TTL counts here.
				gateState = "blocked-no-gate";
			} else if (!Number.isFinite(candidate.ageDays) || ttlDays === null || !Number.isFinite(ttlDays) || candidate.ageDays < ttlDays) {
				// Fail closed: an unparseable TTL (`ttlDays === null`) is not-expired, never a candidate at any age.
				gateState = "not-expired";
			} else if (row.gate === "per-plane-flag") {
				gateState = flagged ? "candidate" : "blocked-per-plane-flag";
			} else if (row.gate === "ledger-archive") {
				gateState = "candidate";
			} else {
				// Only reachable for gate `none` with an unparseable TTL that passed the age
				// check above (impossible today); fail closed rather than ungated.
				gateState = "blocked-no-gate";
			}
		}
		return { plane: candidate.plane, id: candidate.id, ageDays: candidate.ageDays, gateState, deletes: false };
	});
}
