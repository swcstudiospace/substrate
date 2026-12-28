/**
 * The unified resource fabric (phase 51, SOTA-07): shared types.
 *
 * Every value a report can carry is a name, an enum, a count or a fixed phrase. No URL, host, port, token or error text
 * is typed into the fabric, so none can reach a status, a suggestion or a compliance check.
 */
import type { SloBreach, SloReadings, SloThresholds } from "@substrate/corpus";
import type { DbPlane, EndpointClass } from "../db-endpoints.ts";
import type { TeiModelSource } from "../planes/tei.ts";
import type { PlaneEconomicsRow } from "../embed-economics.ts";
import type { EmbedPlaneSnapshot } from "../embed-router.ts";
import type { NexusState } from "../anda/fsm.ts";
import type { CloudStatusRow, NatsStatusRow, PlaneResourceName, PlaneStatusRow } from "./status.ts";
import type { NatsSnapshot } from "../planes/nats.ts";
import type { RegistryView } from "./subjects.ts";
import type { PlaneSnapshot } from "../planes/plane-kit.ts";
import type { CognitionStats } from "../cognition-runtime.ts";
import type { AnalyticsStats } from "../extra-planes-analytics.ts";
import type { RecallEnhanceStats } from "../recall-enhance-runtime.ts";
import type { AnchorStatusRow, ArchiveRead, ArchiveStatusRow, OutboxLagReading, OutboxStatusRow, R2StatusRow } from "./status.ts";
import type { R2Usage } from "../r2.ts";
import type { LagSources, PlaneLagRow } from "./lag.ts";
import type { ResidencyView, ShowbackRow, ShowbackReading, StoreEndpoints } from "./governance.ts";

/** The resources the fabric reports, in report order. */
export const FABRIC_RESOURCES = [
	"dragonfly",
	"timescaledb-index",
	"greptime",

	"lightrag",
	"hindsight",
	"anda",
	"tei",
	"databend",
	"tailscale-proxy",
	"corpus",
] as const;
export type FabricResourceName = (typeof FABRIC_RESOURCES)[number];

/** The resources that have their own health reading. `tailscale-proxy` is derived from the endpoint classes and `corpus` from the docs plane's objectives. */
export type ServiceName = Exclude<FabricResourceName, "tailscale-proxy" | "corpus">;

/** The data planes that carry an endpoint class (phase 48), in the order the boot names them. */
export const DB_PLANES: readonly DbPlane[] = ["greptime", "postgres", "dragonfly"];

/** Which resource a data plane is. The index plane is the TimescaleDB index. */
export const RESOURCE_OF_PLANE: Readonly<Record<DbPlane, ServiceName>> = {
	greptime: "greptime",
	postgres: "timescaledb-index",
	dragonfly: "dragonfly",
};

export type FabricState = "ok" | "degraded" | "unavailable" | "unconfigured";
export type FabricEndpointClass = EndpointClass | "unset" | "not-applicable";
export type FabricSeverity = "info" | "attention";
export type BreakerReading = "closed" | "open" | "half-open" | "off";
export type CostReading = "ok" | "over-budget" | "unpriced" | "unavailable" | "unconfigured" | "unknown";

/** DG-1a gate probe verdict (phase 80, DG-1a): the Dragonfly readiness reading, in the same `ok`/`degraded`/`unavailable`/`unconfigured` vocabulary the fabric uses. `reasons` are bounded phrases; `metrics` are numbers, strings or `null` (`unknown`). Never a URL, host or error text. */
export type DragonflyReadinessState = "ok" | "degraded" | "unavailable" | "unconfigured";
export interface DragonflyReadinessVerdict {
	state: DragonflyReadinessState;
	reasons: string[];
	metrics: Record<string, number | string | null>;
	checkedAt: string;
}

/** The MCP tools this module serves. Each one is read-only and fail-open. */
export const FABRIC_TOOLS = ["fabric_status", "fabric_optimize", "fabric_compliance"] as const;

/**
 * The embedding service's reading (phase 64): a model name, where that name came from, a dimension and a latency.
 * Never a URL or a key. `model` is the pin, else the model learned from an embed, else the last one `/info` named;
 * `modelSource` says which, and is `none` only while `model` is null.
 */
export interface FabricTeiDetail {
	model: string | null;
	observedModel: string | null;
	modelSource: TeiModelSource;
	dimension: number | null;
	latencyMs: number | null;
}

/** The Anda nexus's reading: its version, the last latency the client saw, its lifecycle state — the Nexus FSM state (`NexusState`) the client snapshot carries (A1) — and, when the client has counted any, its terminal operation-machine outcomes by closed `OperationState` name. Never a URL or a key. */
export interface FabricAndaDetail {
	version: string | null;
	latencyMs: number | null;
	lifecycle: NexusState;
	operations?: { [state: string]: number };
}

/** The Databend warehouse's reading (ADR 0016): the server version the probe last named, the warehouse database and the last latency the client saw. Never a URL or a key. */
export interface FabricDatabendDetail {
	version: string | null;
	database: string;
	latencyMs: number | null;
}

/** One objective of the corpus row: the reading (`null` while nobody has measured it) against the threshold it is judged by. */
export interface SloLine {
	reading: number | null;
	threshold: number;
}

/** The corpus row's detail (phase 70): the three readings with their thresholds, and the objectives that are breached. Numbers and names only. */
export interface CorpusDetail {
	freshnessS: SloLine;
	recall5: SloLine;
	ingestDocsPerS: SloLine;
	breaches: SloBreach[];
}

export interface FabricResourceStatus {
	resource: FabricResourceName;
	endpointClass: FabricEndpointClass;
	state: FabricState;
	/** A fixed phrase naming where the reading came from. Never an error text. */
	source: string;
	checkedAt: string;
	/** Present on the `tei`, `anda` and `databend` rows (only when configured) and on the `corpus` row. */
	detail?: FabricTeiDetail | CorpusDetail | FabricAndaDetail | FabricDatabendDetail;
}

export interface FabricStatus {
	checkedAt: string;
	resources: FabricResourceStatus[];
	counts: Record<FabricState, number>;
	/** The fabric outbox row (v1.17 MF5): `unknown` while its flag is off or the relay has not drained, never `ok` on a guess. Absent when it was not gathered. */
	outbox?: OutboxStatusRow;
	/** The NATS row (v1.17 MF5): `unknown` until a probe has answered. Absent when no plane snapshot was gathered. */
	nats?: NatsStatusRow;
	/** The v1.18 plane rows (NF6: qdrant, redpanda, clickhouse): `unknown` until a probe has answered. Absent when no plane snapshots were gathered, so output is unchanged with every plane off. */
	planes?: PlaneStatusRow[] | undefined;
	/** The hosted store rows (v1.19 phase 131). Absent while no hosted store is configured, so output is unchanged. */
	cloud?: CloudStatusRow[] | undefined;
	/** The v1.18 recall intelligence counters (phase 120). Absent with every switch off, so output is unchanged. */
	recallEnhance?: RecallEnhanceStats | undefined;
	/** The v1.18 cognition counters (phase 121). Absent with every switch off, so output is unchanged. */
	cognition?: CognitionStats | undefined;
	/** The v1.18 analytics counters (phase 122). Absent while no plane is up, so output is unchanged. */
	analytics?: AnalyticsStats | undefined;
	/** The archive row (v1.17 MF5): last verified period and age. Absent when not gathered. */
	archive?: ArchiveStatusRow;
	/** Per-plane sync lag against its freshness budget (XFD-32), one row per configured derived plane. Absent when none is. */
	lag?: PlaneLagRow[];
	/** The R2 operation row (XFD-19). Absent while `SUBSTRATE_R2_BUDGET_ALERT` is off. */
	r2?: R2StatusRow;
	/** The devnet anchor row (XFD-67): the gap in hours since the newest anchored hour. Absent when the anchors table was not read. */
	anchor?: AnchorStatusRow;
	/** Per-plane usage showback rows (phase 137, XFD-85): counts and bytes only, never priced. Absent when no usage was gathered. */
	showback?: ShowbackRow[];
	/** The data-residency inventory and its view per `PLACEMENT` data class (XFD-86). Absent when the store endpoints were not gathered. */
	residency?: ResidencyView;
}

/** `resource` is `railway` for a cost finding: the Railway control plane is an input to the suggestions, not a row. */
export interface FabricSuggestion {
	id: string;
	resource: FabricResourceName | "railway";
	action: string;
	evidence: string;
	severity: FabricSeverity;
}

export type FabricCheckStatus = "PASS" | "FAIL" | "NOT_APPLICABLE";

export interface FabricCheck {
	id: string;
	status: FabricCheckStatus;
	evidence: string;
}

export interface FabricCompliance {
	checkedAt: string;
	checks: FabricCheck[];
	counts: Record<FabricCheckStatus, number>;
}

/** One service's reading, as the gather step saw it. Booleans and enums only. */
export interface ServiceReading {
	/** A URL, a store or a key is configured for it. */
	configured: boolean;
	/** Configured, but deliberately not in use: an endpoint refused by policy, or a cache switched off. */
	held: boolean;
	/** The health answer. `null` when there is none (not probed yet, or no answer in time). */
	answered: boolean | null;
	breaker: BreakerReading;
	/** The resource's own degradation signal: a cache in degraded mode, a ledger that is not writable, a Hindsight backlog. */
	degraded: boolean;
	source: string;
}

/** What the corpus row judges: the three readings against the thresholds, and why the readings are missing when they could not be read in time. */
export interface CorpusSloFacts {
	/** `SUBSTRATE_CORPUS=on`. */
	enabled: boolean;
	readings: SloReadings;
	thresholds: SloThresholds;
	unread: "timeout" | "failed" | null;
}

/** What the corpus source answers with: the readings the server holds, and why the manifest read behind them failed when it did. */
export interface CorpusSourceReading {
	readings: SloReadings;
	unread: "timeout" | "failed" | null;
}

export interface FabricFacts {
	checkedAt: string;
	endpointPolicy: "warn" | "enforce";
	/** The class of each configured data plane. An unconfigured plane has no entry. */
	endpoints: Partial<Record<DbPlane, EndpointClass>>;
	services: Record<ServiceName, ServiceReading>;
	/** The embedding service: the class of `TEI_URL` (null when unset) and what the client has seen. */
	tei: { endpointClass: EndpointClass | null } & FabricTeiDetail;
	/** The Anda nexus: the class of its URL (null when unset) and what the client has seen. */
	anda: { endpointClass: EndpointClass | null } & FabricAndaDetail;
	/** The Databend warehouse: the class of `DATABEND_URL` (null when unset) and what the client has seen. */
	databend: { endpointClass: EndpointClass | null } & FabricDatabendDetail;
	cache: { mode: "off" | "on" | "degraded"; hits: number; misses: number; errors: number; bypasses: number; stale?: number; wouldServeStale?: number; refreshes?: number; coalesced?: number } | null;
	eventBusEnabled: boolean | null;
	/** The Hindsight retain outbox: retains parked for delivery. */
	outbox: { parked: number; oldestAt: string | null };
	/** The fabric outbox row (v1.17 MF5), as `gatherOutboxRow` reads it. Absent when the row was not gathered: no `outbox` row is served. */
	outboxRelay?: OutboxStatusRow;
	/** The NATS row (v1.17 MF5), built from the plane's snapshot at gather time. Absent when no plane snapshot was gathered: no `nats` row is served. */
	nats?: NatsStatusRow;
	planes?: PlaneStatusRow[] | undefined;
	cloud?: CloudStatusRow[] | undefined;
	recallEnhance?: RecallEnhanceStats | undefined;
	cognition?: CognitionStats | undefined;
	analytics?: AnalyticsStats | undefined;
	/** The archive row (v1.17 MF5), built from the last verified period at gather time. Absent when no source was gathered: no `archive` row is served. */
	archive?: ArchiveStatusRow;
	/** The per-plane lag rows (XFD-32). Absent when no derived plane is configured. */
	lag?: PlaneLagRow[];
	/** The R2 operation row (XFD-19). Absent while its flag is off. */
	r2?: R2StatusRow;
	/** Per-plane usage showback rows (phase 137), built from plane snapshots at gather time. Absent when no snapshot was gathered: no `showback` rows are served. */
	showback?: ShowbackRow[];
	/** The endpoint classes of the stores outside the fabric registry (XFD-86). Absent: no residency view is served. */
	storeEndpoints?: StoreEndpoints;
	/** The class of the Hindsight URL, when the boot names a URL: null when set but unclassifiable. Absent: residency reads the configured fallback. */
	hindsightEndpoint?: EndpointClass | null;
	/** The class of the LightRAG URL, when the boot names a URL: null when set but unclassifiable. Absent: residency reads the configured fallback. */
	lightragEndpoint?: EndpointClass | null;
	railway: { status: CostReading; projectedMonthlyUsd: number | null; budgetUsd: number | null };
	corpus: CorpusSloFacts;
	/** DG-1a gate probe verdict (phase 80) when a probe source was present; `null` or absent when it was not. */
	dragonflyReadiness?: DragonflyReadinessVerdict | null;
	/** Both embedding planes' standing and economics (A2, SB-9 carried into facts). Absent: no economics rule fires. */
	embedding?: { planes: EmbedPlaneSnapshot[]; economics: PlaneEconomicsRow[] };
	/** B9: memory-expiry mode and expired-tagged lines in the last composed brief. Absent: no coherence check. */
	memoryExpiry?: { mode: string; expiredServedInLastBrief: number };
	/** C14: STATE-reflect lag reading (seconds + stale verdict). Absent: no freshness check. */
	stateReflect?: { lagSeconds: number | null; stale: boolean };
	/** D2: warehouse coverage freshness (newest ingested stamp, its lag against checkedAt, total rows, and the bound that lag is judged by). Absent when the warehouse is unconfigured or unread: no freshness rule fires. */
	warehouse?: { newestIngestedAt: string | null; lagSeconds: number | null; totalRows: number; thresholdS: number; andaRecallWorst: number | null };
	/** C13: records parked in the event dead-letter store. Absent: no DLQ rule fires. */
	deadLetterDepth?: number;
	/** C11: hourly-anchor coverage (lag hours, uncovered eligible hours). Absent: no anchor rule fires. */
	anchor?: { lagHours: number | null; uncovered: number; more: boolean; newestAnchoredHour?: string | null };
	/** D15: claimed nodes past lease expiry (stale swarm-bridge holds). Absent: no lease rule fires. */
	leaseHealth?: { expiredHeld: number };
	/** D20: nexus formation mirrors dead-lettered (often a missing host-provisioned space). Absent: no rule fires. */
	andaMirror?: { deadLettered: number };
	/** E22: p95 event-ingest lag over the newest ledger records (ms + sample size). Absent: no ingest-lag check. */
	ingestLag?: { p95Ms: number | null; sample: number };
	/** E27: realm daemon lease hints (read-only). Absent: no realm lease rule fires. */
	realmLeases?: { held: number; expired: number };
	/** E25: provenance of the last successful LightRAG query (chunk metadata + graph counts). Absent: no recall rule fires. */
	recallProvenance?: { chunks: number; withDocumentId: number; withSourceUrl: number; entities: number; relations: number };
	/** E28: live leases whose holder stopped beating (2 TTLs). Absent: no heartbeat-drift check fires. */
	leaseDrift?: { staleHeartbeat: number };
	/** F31: per-layer rollup refresh age in seconds (v51 rollup_freshness). Absent or empty layers: no rollup rule fires. */
	rollupFreshness?: { layers: Array<{ layer: string; ageSeconds: number }> };
	/** F32: graph_history live-row estimate and newest event age in seconds. Absent or null fields: no history rule fires. */
	historySpan?: { rowsEstimate: number | null; newestAgeSeconds: number | null };
	/** F35: Hindsight bank operation backlog from the inventory probe. Absent: no bank-failure rule fires. */
	hindsightOps?: { failed: number; pending: number; banksWithFailures: number; oldestLastWriteAgeSeconds: number | null };
	/** F36: memory entries past their reverify_after deadline. Absent: no reverify rule fires. */
	reverifyBacklog?: { due: number };
	/** F37: Anda persist/decision failure counts and the last parity reading. Absent: no anda health rule fires. */
	andaHealth?: { persistFailures: number; ledgerFailed: number; parityQueries: number; worstRecallAtK: number | null; probeGate: { checks: number; skips: number }; lastRunState: string | null };
	/** F38: recent composed-recall runs summarized (counts + mean worst-store recall@K). Absent: no recall-parity rule fires. */
	andaRecallRuns?: { runs: number; scored: number; meanRecallAtK: number | null };
	/** F2/F3 warehouse shadow counters (brief shadow/included/unavailable, merge shadow/merged and would-add hits). Absent: no warehouse-shadow-parity check. */
	warehouseShadow?: { briefShadow: number; briefIncluded: number; briefUnavailable: number; mergeShadow: number; mergeMerged: number; mergeWouldAddHits: number };
	/** F39: event-bus publish failures and subscription drops. Absent: no bus-drops rule fires. */
	busHealth?: { publishFailures: number; subscriptionDrops: number };
	/** F39: held nodes whose requires/blocks predecessor is not completed. Absent: no rule fires. */
	requiresIncomplete?: { held: number };
	/** F40: corpus files drifted from their stored checksum/seq. Absent: no drift rule fires. */
	corpusDrift?: { drifted: number };
	/** G48: held nodes gated by an incomplete predecessor. Absent: no gate-open rule fires. */
	gateOpen?: { held: number };
	/** G49: age of the last anchor verification in this process (hours, computed in gather against checkedAt). Absent when no verifyGraph stamp exists: no anchor-verify rule fires. */
	anchorVerify?: { ageHours: number; ok: boolean; trusted: boolean };
	/** G41: events parked in the event buffer awaiting retry. Absent: no event-buffer rule fires. */
	eventBuffer?: { pending: number; oldestAt: string | null; max?: number; durable?: boolean };
	/** G42: dead-letter records evicted at the bound since boot. Absent: no eviction rule fires. */
	deadLetterEvicted?: number;
	/** G44: doc-refresh failures parked in their dead-letter store. Absent: no doc-refresh rule fires. */
	docRefreshDeadLetterDepth?: number;
	/** G46/H59: corpus manifest counts (quarantined active rows, tombstoned, active) plus change/ingest ages in seconds. Absent: no quarantine rule fires. */
	corpusQuarantine?: { quarantined: number; tombstoned: number; active: number; changeAgeS: number | null; ingestAgeS: number | null };
	/** G47: counts from the last corpus neardup comparison. Absent: no neardup rule fires. */
	lastNeardup?: { compared: number; pairs: number; truncated: boolean };
	/** G45: recent Anda ledger decision links summarized. Absent: no anda-decisions rule fires. */
	andaDecisions?: { runs: number; withTxRef: number };
	/** H51: skill proposals awaiting an approve/decline decision, deployment-wide. Absent: no skills-pending rule fires. */
	skillsProposed?: { pending: number };
	/** H53: age and verdict of the last Greptime ledger write probe. Present only when a probe has run (lastProbeAt set); absent keeps writeUnread semantics. */
	greptimeWriteProbe?: { ok: boolean | null; ageSeconds: number | null };
	/** H56: shared-context keys counted by a capped scan. Absent: no shared-context rule fires. */
	sharedContext?: { keys: number; truncated: boolean };
}

/** The synchronous part of the health reading: counters and breaker states that need no probe. */
export interface FabricHealthView {
	cache: {
		enabled: boolean;
		connected: boolean;
		mode: "off" | "on" | "degraded";
		hits: number;
		misses: number;
		errors: number;
		bypasses: number;
		stale?: number;
		wouldServeStale?: number;
		refreshes?: number;
		coalesced?: number;
	};
	eventBus: { enabled: boolean; publishFailures?: number; subscriptionDrops?: number };
	/** What the embedding client has seen (phase 64). */
	tei: FabricTeiDetail;
	/** What the Anda client has seen. */
	anda: FabricAndaDetail;
	/** What the Databend warehouse client has seen (ADR 0016). */
	databend: FabricDatabendDetail;
	/** Both embedding planes' standing and economics (SB-9): per-plane state, accounting and the declared cost rows. */
	embedding: { planes: EmbedPlaneSnapshot[]; economics: PlaneEconomicsRow[] };
	/** B9: the memory-expiry mode and expired-tagged lines in the last composed brief. */
	memoryExpiry: { mode: string; expiredServedInLastBrief: number };
	/** C14: the last cached STATE-freshness reading (lag seconds + stale verdict). */
	stateReflect: { lagSeconds: number | null; stale: boolean };
	/** C13: records parked in the event dead-letter store right now. */
	deadLetterDepth: number;
	/** D20: formation-outbox dead-lettered count; null when the wiring is absent. */
	andaMirrorDead: number | null;
	/** E25: the last successful LightRAG query's recall provenance; null until one succeeds. */
	recallProvenance: { chunks: number; withDocumentId: number; withSourceUrl: number; entities: number; relations: number } | null;
	/** F35: Hindsight bank operation backlog (failed/pending sums over present banks); null when the inventory is off or its probe has not answered ok. */
	hindsightOps: { failed: number; pending: number; banksWithFailures: number; oldestLastWriteAgeSeconds: number | null } | null;
	/** F37: Anda persist/decision failure counts and the last parity reading; null when the wiring is absent. */
	andaHealth: { persistFailures: number; ledgerFailed: number; parityQueries: number; worstRecallAtK: number | null; probeGate: { checks: number; skips: number }; lastRunState: string | null } | null;
	/** F2/F3 warehouse shadow counters; null or absent when no warehouse feature has run. */
	warehouseShadow?: { briefShadow: number; briefIncluded: number; briefUnavailable: number; mergeShadow: number; mergeMerged: number; mergeWouldAddHits: number } | null;
	/** F40: corpus files graphed as drifted in this process; null when the corpus is off. */
	corpusDrifted: number | null;
	/** G41: events parked in the event buffer awaiting retry (pending + oldest parked time). */
	eventBuffer: { pending: number; oldestAt: string | null; max?: number; durable?: boolean };
	/** G42: dead-letter records evicted at the bound since boot. */
	deadLetterEvicted: number;
	/** G44: doc-refresh failures parked in their dead-letter store; 0 until a DocRefresher is wired into it. */
	docRefreshDeadLetterDepth: number;
	/** G47: counts from the last corpus neardup comparison; null until one runs. */
	lastNeardup: { compared: number; pairs: number; truncated: boolean } | null;
	/** G49: reduced stamp of the last verifyGraph in this process (real-clock ms + ok/trusted); null until one runs. In-memory only: a restart resets it. */
	anchorVerify: { atMs: number; ok: boolean; trusted: boolean } | null;
	breakers: Record<"greptime" | "index" | "cache" | "hindsight" | "lightrag" | "tei" | "anda" | "databend", { readonly state: "closed" | "open" | "half-open" } | null>;
}

/**
 * The probes behind the health reading. Each settles on its own, so the fabric can give a plane that does not answer in
 * time its own unavailable reading while the other planes keep theirs.
 */
export interface FabricHealthParts {
	/** `up` is the ping's answer; `eventsWritable` is the ledger's write verdict; `writeTimedOut` is a write still waiting at its bound; `writeUnread` is no write verdict yet. */
	greptime: Promise<{ readonly up: boolean; readonly eventsWritable: boolean; readonly writeTimedOut: boolean; readonly writeUnread: boolean; readonly lastProbeAt: number | null; readonly lastProbeOk: boolean | null }>;
	index: Promise<boolean>;
	hindsight: Promise<boolean | null>;

	lightrag: Promise<boolean | null>;
	/** `null` when TEI is not configured; otherwise whether `/health` and `/info` answered and the model is the pinned one. */
	tei: Promise<boolean | null>;
	/** `null` when Anda is not configured or off; otherwise whether it answered. */
	anda: Promise<boolean | null>;
	/** `null` when the warehouse is not configured; otherwise whether it answered. */
	databend: Promise<boolean | null>;
}

/** The structural view of the Railway cost report that the fabric reads. */
export interface FabricCostView {
	status: CostReading;
	projectedMonthlyUsd: number | null;
	budgetUsd: number | null;
}

/** The configuration the fabric reads. Classes and presence only: no URL is in this view. */
export interface FabricConfigView {
	endpointPolicy: "warn" | "enforce";
	endpointClasses: Partial<Record<DbPlane, EndpointClass>>;
	configured: Record<ServiceName, boolean>;
	/** The class of `TEI_URL`; null when it is unset. */
	teiEndpoint: EndpointClass | null;
	/** The class of the Anda URL; null when it is unset. */
	andaEndpoint: EndpointClass | null;
	/** The class of `DATABEND_URL`; null when it is unset. */
	databendEndpoint: EndpointClass | null;
	/** The class of `HINDSIGHT_URL`; null when set but unclassifiable. Optional so older test sources keep the configured fallback. */
	hindsightEndpoint?: EndpointClass | null;
	/** The class of the effective LightRAG URL; null when set but unclassifiable. Optional so older test sources keep the configured fallback. */
	lightragEndpoint?: EndpointClass | null;
	/** The Dragonfly URL was refused by policy: the cache is off, and the boot record says why. */
	dragonflyRefused: boolean;
	/** `SUBSTRATE_CORPUS=on`. */
	corpusEnabled: boolean;
	/** The docs plane's three objectives. */
	docsSlo: SloThresholds;
	/** D2: the warehouse freshness bound in seconds (`SUBSTRATE_DATABEND_FRESHNESS_S`); gather carries it into facts.warehouse.thresholdS. */
	databendFreshnessS: number;
	storeEndpoints?: StoreEndpoints;
}
/** D2/F16: what the warehouse coverage source answers with: the newest ingested stamp, total rows, and the worst scored Anda recall@K the warehouse holds (`andaRecallWorst`, null when no scored run is mirrored yet). */
export interface WarehouseCoverageReading {
	newestIngestedAt: string | null;
	totalRows: number;
	andaRecallWorst?: number | null;
}

/**
 * F16: the warehouse Anda recall floor (v1.15 W2). The worst scored Anda recall@K the warehouse
 * holds (`andaRecallWorst` on {@link FabricFacts.warehouse}) at or above this passes the
 * `anda-recall-floor` compliance check; below it fails; no scored run yet is not applicable.
 * Same gauge value as `WAREHOUSE_RECALL_FLOOR` in `./optimize.ts`, restated here beside the
 * `andaRecallWorst` reading it judges so the compliance builder stays pure over types.
 */
export const ANDA_RECALL_WORST_FLOOR = 0.5;

/**
 * NX compliance: the Anda operations error budget. The share of terminal
 * operations in `error` or `degraded` (`facts.anda.operations`) at or below
 * this passes the `anda-operations-budget` check; above it fails. No recorded
 * operations is not applicable, never a pass.
 */
export const ANDA_ERROR_BUDGET_MAX = 0.05;


export interface FabricSources {
	now(): string;
	/** The probes for this read. Calls in one window share them, and each settles on its own. */
	health(): FabricHealthParts;
	/** The synchronous counters and breaker states, read at the moment of the call. */
	snapshot(): FabricHealthView;
	railwayCost(): Promise<FabricCostView>;
	/**
	 * The corpus readings (phase 70). Read under the same per-source deadline as the planes; a manifest read that failed or ran out
	 * of its own, shorter bound is reported in `unread`, never swallowed.
	 */
	corpus(): Promise<CorpusSourceReading>;
	outbox(): { size: number; oldestAt: string | null };
	/** The fabric outbox lag (v1.17 MF5). Absent when the outbox flag is off: the served `outbox` row is then unknown. */
	fabricOutbox?(): Promise<OutboxLagReading>;
	/** The last verified ledger archive period (v1.17 MF5). Absent: no `archive` row is served. */
	archiveRead?(): Promise<ArchiveRead | null>;
	/** The R2 calls this process counted (XFD-19), or null with no R2 endpoint set. Absent while the flag is off: no `r2` row is served. */
	r2Usage?(): R2Usage | null;
	/** One lag reader per configured derived plane (XFD-32). Absent, or empty: no `lag` rows are served. */
	planeLag?(): LagSources;
	/** The NATS plane's snapshot (v1.17 MF5). Absent when no plane is running: no `nats` row is served. */
	natsSnapshot?(): NatsSnapshot | null;
	/** XFD-10: the subject-registry view; null or absent when no snapshot file is configured. */
	subjectRegistry?(): RegistryView | null;
	/** The v1.18 planes' snapshots (NF6). A plane absent from the record gets no row; a `null` entry reads off and `unknown`. A `null` map reads not gathered, like an absent source: no `planes`/`showback` rows are served. Only a returned map (even `{}`) counts as gathered. */
	planeSnapshots?(): Partial<Record<PlaneResourceName, PlaneSnapshot | null>>;
	/** The hosted store rows (v1.19 phase 131), read at the moment of the call. Absent while none is configured. */
	cloudRows?(checkedAt: string): CloudStatusRow[];
	/** Showback readings of the traffic-serving stores that have no plane snapshot here: the hosted copies and R2 (XFD-85). NATS is read from `natsSnapshot`. */
	showbackReadings?(): ShowbackReading[];
	/** The v1.18 recall intelligence counters (phase 120). Absent or null with every switch off: no field is served. */
	recallEnhanceStats?(): RecallEnhanceStats | null;
	/** The v1.18 cognition counters (phase 121). Absent or null with every switch off: no field is served. */
	cognitionStats?(): CognitionStats | null;
	/** The v1.18 analytics counters (phase 122). Absent or null while no plane is up: no field is served. */
	analyticsStats?(): AnalyticsStats | null;
	/** DG-1a gate probe (phase 80): the Dragonfly readiness verdict behind the cache's connection. Absent keeps today's `health().cache` row exactly; `null` likewise. */
	dragonflyProbe?(): Promise<DragonflyReadinessVerdict | null>;
	/** C11: hourly-anchor coverage read. Absent keeps today's facts exactly; `null` likewise. */
	anchorCoverage?(): Promise<{ lagHours: number | null; uncovered: number; more: boolean; newestAnchoredHour?: string | null } | null>;
	/** D15: expired-lease hold count. Absent keeps today's facts exactly; `null` likewise. */
	leaseHealth?(): Promise<number | null>;
	/** E22: p95 ingest lag over the newest event_ingest records. Absent keeps today's facts exactly; `null` likewise. */
	ingestLag?(): Promise<{ p95Ms: number | null; sample: number } | null>;
	/** E27: realm lease hint counts, read-only from leases.json. Absent keeps today's facts exactly; `null` likewise. */
	realmLeases?(): Promise<{ held: number; expired: number } | null>;
	/** E28: stale-heartbeat live-lease count. Absent keeps today's facts exactly; `null` likewise. */
	leaseDrift?(): Promise<number | null>;
	/** F31: per-layer rollup refresh ages. Absent keeps today's facts exactly; `null` (v51 unapplied) likewise. */
	rollupFreshness?(): Promise<Array<{ layer: string; ageSeconds: number }> | null>;
	/** F32: graph_history span (estimate + newest age). Absent keeps today's facts exactly; `null` (v50 unapplied) likewise. */
	historySpan?(): Promise<{ rowsEstimate: number | null; newestAgeSeconds: number | null } | null>;
	/** F36: memory entries past reverify_after. Absent keeps today's facts exactly; `null` likewise. */
	reverifyBacklog?(): Promise<number | null>;
	/** F38: recent composed-recall run summary. Absent keeps today's facts exactly; `null` likewise. */
	andaRecallRuns?(): Promise<{ runs: number; scored: number; meanRecallAtK: number | null } | null>;
	/** F39: held nodes with an incomplete requires/blocks predecessor. Absent keeps today's facts exactly; `null` likewise. */
	requiresIncomplete?(): Promise<number | null>;
	/** G48: held nodes gated by an incomplete predecessor. Absent keeps today's facts exactly; `null` likewise. */
	gateOpen?(): Promise<number | null>;
	/** G46/H59: corpus manifest quarantine counts plus change/ingest ages. Absent keeps today's facts exactly; `null` likewise. */
	corpusQuarantine?(): Promise<{ quarantined: number; tombstoned: number; active: number; changeAgeS: number | null; ingestAgeS: number | null } | null>;
	/** G45: recent Anda decision-link summary. Absent keeps today's facts exactly; `null` likewise. */
	andaDecisions?(): Promise<{ runs: number; withTxRef: number } | null>;
	/** H51: skill proposals awaiting an approve/decline decision, deployment-wide. Absent keeps today's facts exactly; `null` likewise. */
	skillsProposed?(): Promise<number | null>;
	/** H56: shared-context key count from a capped scan. Absent keeps today's facts exactly; `null` likewise. */
	sharedContextKeys?(): Promise<{ count: number; truncated: boolean } | null>;
	/** D2/F16: warehouse coverage summary (newest ingested stamp + total rows + worst scored Anda recall@K); gather computes the lag against checkedAt. Absent keeps facts.warehouse undefined; `null` (unconfigured or unavailable) likewise. */
	warehouseCoverage?(): Promise<
		WarehouseCoverageReading | null>;
	config: FabricConfigView;
}
