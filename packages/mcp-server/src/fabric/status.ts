/**
 * Aggregate status across the ten fabric resources (phase 51, SOTA-07; the embedding service joined in phase 64, the corpus in phase 70 and the Databend warehouse in ADR 0016). Pure: it reads a facts object and
 * returns rows, so it is testable without a service, a socket or a clock.
 *
 * State rules, applied in this order for a service row:
 *   1. not configured                        -> unconfigured (never ok)
 *   2. configured but held by policy         -> degraded
 *   3. breaker open, or no true answer       -> unavailable
 *   4. breaker half-open, or own degradation -> degraded
 *   5. otherwise                             -> ok
 *
 * The tailscale-proxy row reads only the phase-48 endpoint classes: unconfigured when no data-plane
 * endpoint is set, degraded when any endpoint is direct, ok otherwise. No network probe backs it.
 *
 * The corpus row (phase 70) judges the docs plane's three objectives and reads nothing but the facts: unconfigured when
 * `SUBSTRATE_CORPUS` is off, degraded when a reading breaches its threshold or the readings could not be read in time,
 * ok otherwise. A reading nobody has taken yet is not a breach, so a corpus that has not ingested or been evaluated is ok.
 */
import { sloBreaches } from "@substrate/corpus";
import type { RegistryView } from "./subjects.ts";
import type { CloudStoreName } from "../dataplane-router.ts";
import type { EndpointClass } from "../db-endpoints.ts";
import type { BridgeBudgetSnapshot } from "../bridge-budget.ts";
import { hasAnchorGap } from "../loop-anchor-economics.ts";
import type { NatsMode, NatsSnapshot } from "../planes/nats.ts";
import { R2_BUDGET_WARN, R2_FREE_CLASS_A, R2_FREE_CLASS_B, type R2Usage } from "../r2.ts";
import { residencyView } from "./governance.ts";
import type { PlaneBreakerState, PlaneMode, PlaneSnapshot } from "../planes/plane-kit.ts";
import {
	DB_PLANES,
	type CorpusDetail,
	type FabricFacts,
	type FabricResourceStatus,
	type FabricState,
	type FabricStatus,
	type ServiceName,
	type ServiceReading,
} from "./types.ts";

/** The state of one service row. Pure. */
export function serviceState(reading: ServiceReading): FabricState {
	if (!reading.configured) return "unconfigured";
	if (reading.held) return "degraded";
	if (reading.breaker === "open" || reading.answered !== true) return "unavailable";
	if (reading.breaker === "half-open" || reading.degraded) return "degraded";
	return "ok";
}

/** The endpoint classes of the configured data planes, in boot order. */
export function configuredEndpointClasses(facts: FabricFacts): EndpointClass[] {
	const classes: EndpointClass[] = [];
	for (const plane of DB_PLANES) {
		const endpointClass = facts.endpoints[plane];
		if (endpointClass !== undefined) classes.push(endpointClass);
	}
	return classes;
}

/** The Tailscale layer: the phase-48 endpoint classes, worst first. Pure. */
export function proxyRow(facts: FabricFacts): FabricResourceStatus {
	const classes = configuredEndpointClasses(facts);
	if (classes.length === 0) {
		return {
			resource: "tailscale-proxy",
			endpointClass: "unset",
			state: "unconfigured",
			source: "config.dbEndpoints",
			checkedAt: facts.checkedAt,
		};
	}
	const direct = classes.includes("direct");
	const endpointClass: EndpointClass = direct ? "direct" : classes.includes("cloud-tls") ? "cloud-tls" : classes.includes("proxy") ? "proxy" : "loopback";
	return {
		resource: "tailscale-proxy",
		endpointClass,
		state: direct ? "degraded" : "ok",
		source: "config.dbEndpoints",
		checkedAt: facts.checkedAt,
	};
}

/** The docs plane's objectives as one row. Pure. */
export function corpusRow(facts: FabricFacts): FabricResourceStatus {
	const { enabled, readings, thresholds, unread } = facts.corpus;
	const base = { resource: "corpus", endpointClass: "not-applicable", checkedAt: facts.checkedAt } as const;
	if (!enabled) return { ...base, state: "unconfigured", source: "config.corpus" };
	const breaches = sloBreaches(readings, thresholds);
	const detail: CorpusDetail = {
		freshnessS: { reading: readings.freshnessS, threshold: thresholds.freshnessS },
		recall5: { reading: readings.recall5, threshold: thresholds.recall5 },
		ingestDocsPerS: { reading: readings.ingestDocsPerS, threshold: thresholds.ingestDocsPerS },
		breaches,
	};
	if (unread !== null) return { ...base, state: "degraded", source: `corpus.slo: ${unread}`, detail };
	if (breaches.length > 0) return { ...base, state: "degraded", source: `corpus.slo: breached ${breaches.join(",")}`, detail };
	return { ...base, state: "ok", source: "corpus.slo", detail };
}

/** The ten rows in report order, with per-state counts. Pure. */
export function buildFabricStatus(facts: FabricFacts): FabricStatus {
	const at = facts.checkedAt;
	const resources: FabricResourceStatus[] = [
		serviceRow("dragonfly", facts.endpoints.dragonfly ?? "unset", facts.services.dragonfly, at),
		serviceRow("timescaledb-index", facts.endpoints.postgres ?? "unset", facts.services["timescaledb-index"], at),
		serviceRow("greptime", facts.endpoints.greptime ?? "unset", facts.services.greptime, at),
		serviceRow("lightrag", "not-applicable", facts.services.lightrag, at),
		serviceRow("hindsight", "not-applicable", facts.services.hindsight, at),
		andaRow(facts, at),
		teiRow(facts, at),
		databendRow(facts, at),
		proxyRow(facts),
		corpusRow(facts),
	];
	const counts: FabricStatus["counts"] = { ok: 0, degraded: 0, unavailable: 0, unconfigured: 0 };
	for (const row of resources) counts[row.state] += 1;
	return { checkedAt: at, resources, counts, ...(facts.outboxRelay !== undefined ? { outbox: facts.outboxRelay } : {}), ...(facts.nats !== undefined ? { nats: facts.nats } : {}), ...(Array.isArray(facts.planes) && facts.planes.length > 0 ? { planes: facts.planes } : {}), ...(facts.cloud !== undefined && facts.cloud.length > 0 ? { cloud: facts.cloud } : {}), ...(facts.recallEnhance !== undefined ? { recallEnhance: facts.recallEnhance } : {}), ...(facts.cognition !== undefined ? { cognition: facts.cognition } : {}), ...(facts.analytics !== undefined ? { analytics: facts.analytics } : {}), ...(facts.archive !== undefined ? { archive: facts.archive } : {}), ...(Array.isArray(facts.showback) ? { showback: facts.showback } : {}), ...(facts.storeEndpoints !== undefined ? { residency: residencyView(facts) } : {}), ...(facts.r2 !== undefined ? { r2: facts.r2 } : {}), ...(facts.anchor !== undefined ? { anchor: anchorRow(facts.anchor, at) } : {}) , ...(facts.lag !== undefined ? { lag: facts.lag } : {}) };
}

/** The embedding service's row: its class is `TEI_URL`'s, and a configured one carries the model, its source, the dimension and the latency the client saw. */
function teiRow(facts: FabricFacts, checkedAt: string): FabricResourceStatus {
	const row = serviceRow("tei", facts.tei.endpointClass ?? "unset", facts.services.tei, checkedAt);
	if (!facts.services.tei.configured) return row;
	const { model, observedModel, modelSource, dimension, latencyMs } = facts.tei;
	return { ...row, detail: { model, observedModel, modelSource, dimension, latencyMs } };
}

/** The Databend warehouse's row: its class is `DATABEND_URL`'s, and a configured one carries the version, database and latency the client saw. */
function databendRow(facts: FabricFacts, checkedAt: string): FabricResourceStatus {
	const row = serviceRow("databend", facts.databend.endpointClass ?? "unset", facts.services.databend, checkedAt);
	if (!facts.services.databend.configured) return row;
	const { version, database, latencyMs } = facts.databend;
	return { ...row, detail: { version, database, latencyMs } };
}

/** The Anda nexus's row: its class is its URL's, and a configured one carries the version, the latency, the lifecycle and any counted operation outcomes the client saw. */
function andaRow(facts: FabricFacts, checkedAt: string): FabricResourceStatus {
	const row = serviceRow("anda", facts.anda.endpointClass ?? "unset", facts.services.anda, checkedAt);
	if (!facts.services.anda.configured) return row;
	const { version, latencyMs, lifecycle, operations } = facts.anda;
	return { ...row, detail: { version, latencyMs, lifecycle, ...(operations !== undefined ? { operations } : {}) } };
}

function serviceRow(
	resource: ServiceName,
	endpointClass: FabricResourceStatus["endpointClass"],
	reading: ServiceReading,
	checkedAt: string,
): FabricResourceStatus {
	return { resource, endpointClass, state: serviceState(reading), source: reading.source, checkedAt };
}

/** The bridge budget row (D6): cache hits, ceiling pause and window state as one status entry. Pure; it reads the snapshot the budget built. */
export interface BridgeBudgetRow {
	name: "bridge-budget";
	extractionsToday: number;
	hitRate: number | null;
	breakerState: string;
	queueDepth: number;
	paused: boolean;
	withinWindow: boolean;
}

/** The bridge budget row for `snapshot`, in the status payload's shape. `paused` pauses indexing only; live queries read separately. */
export function budgetRow(snapshot: BridgeBudgetSnapshot): BridgeBudgetRow {
	return {
		name: "bridge-budget",
		extractionsToday: snapshot.extractionsToday,
		hitRate: snapshot.hitRate,
		breakerState: snapshot.breakerState,
		queueDepth: snapshot.queueDepth,
		paused: snapshot.indexingPaused,
		withinWindow: snapshot.withinWindow,
	};
}

/** The v1.18 planes that get a status row. */
export const PLANE_RESOURCES = ["qdrant", "redpanda", "clickhouse"] as const;
export type PlaneResourceName = (typeof PLANE_RESOURCES)[number];

/** A v1.18 plane row (NF6). Counts and enums only, so no URL, key, topic, table or error text can reach it. */
export interface PlaneStatusRow {
	resource: PlaneResourceName;
	state: NatsRowState;
	mode: PlaneMode;
	breaker: PlaneBreakerState;
	source: `${PlaneResourceName}.probe`;
	checkedAt: string;
}

/** A plane row's state, by the NATS rule: `unknown` until a probe answered (never `ok` on a guess), `degraded` while the breaker is not closed, `unavailable` after a failed probe or call, else `ok`. Pure. */
export function planeState(snapshot: PlaneSnapshot): NatsRowState {
	if (snapshot.mode === "off" || snapshot.probe === null) return "unknown";
	if (snapshot.breaker !== "closed") return "degraded";
	if (snapshot.probe === "failed" || snapshot.lastCall === "failed") return "unavailable";
	return "ok";
}

/** The status row for a plane snapshot; a plane that was never started reads as off and `unknown`. Pure. */
export function planeRow(resource: PlaneResourceName, snapshot: PlaneSnapshot | null, checkedAt: string): PlaneStatusRow {
	const snap: PlaneSnapshot = snapshot ?? { mode: "off", probe: null, lastCall: null, breaker: "closed", succeeded: 0, failed: 0, skipped: 0 };
	return { resource, state: planeState(snap), mode: snap.mode, breaker: snap.breaker, source: `${resource}.probe`, checkedAt };
}

/** Why a hosted store is not serving (XFD-28). Closed, so no error text, host or credential can reach a row. */
export type CloudReason = "not-probed" | "breaker-open" | "timeout" | "error";

/** What a hosted plane's row reads: the shared plane counters, its endpoint class and why the last call failed. */
export interface CloudSnapshot extends PlaneSnapshot {
	endpointClass: EndpointClass;
	lastFailure: CloudReason | null;
}

/** A hosted store's row (v1.19 phase 131). `reason` is null only while the state is `ok`. */
export interface CloudStatusRow {
	resource: CloudStoreName;
	endpointClass: EndpointClass;
	state: "unknown" | "ok" | "degraded";
	mode: PlaneMode;
	reason: CloudReason | null;
	source: `${CloudStoreName}.probe`;
	checkedAt: string;
}

/** `unknown` until a probe answered; any fault is `degraded`, never `unavailable`, because the local store is serving. Pure. */
export function cloudState(snapshot: CloudSnapshot): CloudStatusRow["state"] {
	const state = planeState(snapshot);
	return state === "unknown" || state === "ok" ? state : "degraded";
}

export function cloudRow(resource: CloudStoreName, snapshot: CloudSnapshot, checkedAt: string): CloudStatusRow {
	const state = cloudState(snapshot);
	const reason = state === "ok" ? null : state === "unknown" ? "not-probed" : snapshot.breaker === "open" ? "breaker-open" : (snapshot.lastFailure ?? "error");
	return { resource, endpointClass: snapshot.endpointClass, state, mode: snapshot.mode, reason, source: `${resource}.probe`, checkedAt };
}

/**
 * The row for a hosted Dragonfly, which is the cache itself (`DRAGONFLY_URL`) and so has no plane of its own.
 * Its probe is the cache gate's: a null breaker means no command has run through the gate yet, so the row reads
 * unknown/not-probed rather than ok on the cache's `connected` flag alone (F-2). Pure.
 */
export function cloudCacheRow(cache: { mode: "off" | "on" | "degraded"; connected: boolean }, breaker: PlaneBreakerState | null, checkedAt: string): CloudStatusRow {
	const failed = cache.mode !== "off" && (cache.mode === "degraded" || (breaker !== null && breaker !== "closed"));
	const probed = breaker !== null;
	return cloudRow(
		"dragonfly-cloud",
		{ mode: cache.mode === "off" ? "off" : "enforce", probe: failed ? "failed" : probed && cache.connected ? "ok" : null, lastCall: failed ? "failed" : null, breaker: breaker ?? "closed", succeeded: probed && !failed ? 1 : 0, failed: failed ? 1 : 0, skipped: 0, endpointClass: "cloud-tls", lastFailure: failed ? "error" : null },
		checkedAt,
	);
}

/** The NATS row's state: `unknown` until a probe has answered, so the row is never `ok` on a guess. */
export type NatsRowState = "unknown" | FabricState;

/** The NATS JetStream row (v1.17 MF5). Counts and enums only, so no subject, key, URL or error text can reach it. */
export interface NatsStatusRow {
	resource: "nats";
	state: NatsRowState;
	mode: NatsMode;
	breaker: NatsSnapshot["breaker"];
	source: "nats.probe";
	checkedAt: string;
	/** XFD-10: where the subject registry comes from; present only when a snapshot file is configured. */
	registry?: Pick<RegistryView, "source" | "version" | "fallback">;
}

/**
 * The NATS row's state, applied in this order. Pure.
 *   1. mode off, or no probe has run         -> unknown (never ok)
 *   2. breaker open or half-open              -> degraded
 *   3. the last probe or call failed          -> unavailable
 *   4. otherwise (probed, breaker closed)     -> ok
 */
export function natsState(snapshot: NatsSnapshot): NatsRowState {
	if (snapshot.mode === "off" || snapshot.probe === null) return "unknown";
	if (snapshot.breaker !== "closed") return "degraded";
	if (snapshot.probe === "failed" || snapshot.lastCall === "failed") return "unavailable";
	return "ok";
}

/** The NATS row for a plane snapshot. Pure. */
export function natsRow(snapshot: NatsSnapshot, checkedAt: string, registry: RegistryView | null = null): NatsStatusRow {
	const state = natsState(snapshot);
	const row: NatsStatusRow = { resource: "nats", state, mode: snapshot.mode, breaker: snapshot.breaker, source: "nats.probe", checkedAt };
	if (registry === null) return row;
	// A snapshot that is stale or unreachable leaves the static registry in force; the row says so rather than reading ok
	// (the cache's view is degraded on every fallback, a stale snapshot included).
	// That applies also when the NATS state is unknown (off or not yet probed) with a configured registry file: a consumer alerting on `state` alone must see degraded, not unknown hiding the stale snapshot in the nested field. Already-degraded/unavailable rows keep their (worse or equal) state.
	return { ...row, state: registry.status === "degraded" && (state === "ok" || state === "unknown") ? "degraded" : state, registry: { source: registry.source, version: registry.version, fallback: registry.fallback } };
}

/**
 * What one read of `fabric_outbox` found: the unpublished row count, the creation time of the oldest unpublished row, and
 * whether the relay has reported a drain since boot.
 */
export interface OutboxLagReading {
	pending: number;
	oldestCreatedAt: string | null;
	relayDrained: boolean;
}

/** One outbox read: a reading, or `failed` when the read ran and did not answer. `null` where no read was taken. */
export type OutboxRead = OutboxLagReading | "failed";

/** The outbox row's state: `unknown` until a read has run and the relay has drained, so the row is never `ok` on a guess. */
export type OutboxRowState = "unknown" | FabricState;

/** The outbox status row (v1.17 MF5). Counts and times only: no subject, dedupe key, payload or error text. */
export interface OutboxStatusRow {
	resource: "outbox";
	state: OutboxRowState;
	/** Unpublished rows at the read; `null` when there is no reading. */
	lag: number | null;
	/** Whole seconds since the oldest unpublished row was created; `null` when none is pending or the age is unknown. */
	oldestUnpublishedAgeS: number | null;
	source: "fabric_outbox";
	checkedAt: string;
}

/**
 * The oldest unpublished row older than this many seconds makes the outbox row degraded: the relay is not keeping up. At or
 * under it, the row is ok. Above it, degraded, never unavailable: the relay still runs.
 */
export const FABRIC_OUTBOX_MAX_AGE_S = 60;

/**
 * The outbox row, applied in this order. Pure. Every missing piece is unknown, never ok.
 *   1. flag off, no read taken, the relay has not drained its last pass, or the read failed -> unknown
 *   2. nothing pending                                                                       -> ok, lag 0
 *   3. pending, but the oldest row's creation time is unreadable                             -> unknown
 *   4. oldest unpublished age over FABRIC_OUTBOX_MAX_AGE_S                                   -> degraded
 *   5. otherwise                                                                             -> ok
 */
/** Archive reading: last verified ledger period and when it verified. */
export interface ArchiveRead { period: string; verifiedAt: string }
export type ArchiveRowState = "unknown" | FabricState;
export interface ArchiveStatusRow { resource: "archive"; state: ArchiveRowState; lastVerifiedPeriod: string | null; ageS: number | null; source: "ledger_period_archive"; checkedAt: string }
/** Archive row: unknown until a period has verified; ok with period and age (checkedAt - verifiedAt). */
export function archiveRow(input: { read: ArchiveRead | "failed" | null }, checkedAt: string): ArchiveStatusRow {
	const base = { resource: "archive", source: "ledger_period_archive", checkedAt } as const;
	const unknown: ArchiveStatusRow = { ...base, state: "unknown", lastVerifiedPeriod: null, ageS: null };
	if (input.read === null || input.read === "failed") return unknown;
	const ageMs = Date.parse(checkedAt) - Date.parse(input.read.verifiedAt);
	if (!Number.isFinite(ageMs)) return unknown;
	return { ...base, state: "ok", lastVerifiedPeriod: input.read.period, ageS: Math.max(0, Math.round(ageMs / 1000)) };
}
/** The R2 operation row (XFD-19). Counts and limits only: no bucket, account, endpoint or key. */
export interface R2StatusRow {
	resource: "r2";
	/** `degraded` once either class reached {@link R2_BUDGET_WARN} of the free monthly allowance. Report only: nothing is throttled. */
	state: "ok" | "degraded" | "unconfigured";
	classA: number;
	classB: number;
	classALimit: number;
	classBLimit: number;
	since: string | null;
	source: "r2.counters";
	checkedAt: string;
}
/** The R2 row: unconfigured with no R2 endpoint, else judged by the larger share of the two allowances. Pure. */
export function r2Row(usage: R2Usage | null, checkedAt: string): R2StatusRow {
	const { classA, classB, since } = usage ?? { classA: 0, classB: 0, since: null };
	const share = Math.max(classA / R2_FREE_CLASS_A, classB / R2_FREE_CLASS_B);
	return { resource: "r2", state: usage === null ? "unconfigured" : share >= R2_BUDGET_WARN ? "degraded" : "ok", classA, classB, classALimit: R2_FREE_CLASS_A, classBLimit: R2_FREE_CLASS_B, since, source: "r2.counters", checkedAt };
}
/** The devnet anchor row (XFD-67). Counts only: no root, signature or endpoint. */
export interface AnchorStatusRow {
	resource: "anchor";
	state: NatsRowState;
	/** Whole hours from the newest anchored hour to the current one; 1 is the steady state; null when nothing was ever anchored. */
	gapHours: number | null;
	/** The gathered newest anchored hour, when the coverage read supplied it; the gap dedupe key is derived from it. */
	newestAnchoredHour?: string | null;
	/** Eligible hours with events and no anchor, inside the coverage lookback. */
	uncoveredHours: number;
	more: boolean;
	source: "anchors";
	checkedAt: string;
}
/** The anchor row: unknown when no hour was ever anchored, degraded when the newest anchor is more than two hours old, else ok. Pure. */
export function anchorRow(reading: { lagHours: number | null; uncovered: number; more: boolean; newestAnchoredHour?: string | null }, checkedAt: string): AnchorStatusRow {
	const state = reading.lagHours === null ? "unknown" : hasAnchorGap(reading.lagHours) ? "degraded" : "ok";
	return { resource: "anchor", state, gapHours: reading.lagHours, ...(reading.newestAnchoredHour !== undefined ? { newestAnchoredHour: reading.newestAnchoredHour } : {}), uncoveredHours: reading.uncovered, more: reading.more, source: "anchors", checkedAt };
}
export function outboxRow(input: { enabled: boolean; read: OutboxRead | null }, checkedAt: string): OutboxStatusRow {
	const base = { resource: "outbox", source: "fabric_outbox", checkedAt } as const;
	const { read } = input;
	const unknown: OutboxStatusRow = { ...base, state: "unknown", lag: null, oldestUnpublishedAgeS: null };
	if (!input.enabled || read === null || read === "failed") return unknown;
	if (!read.relayDrained) return unknown;
	if (read.pending === 0) {
		return { ...base, state: "ok", lag: 0, oldestUnpublishedAgeS: null };
	}
	if (read.oldestCreatedAt === null) return unknown;
	const ageS = (Date.parse(checkedAt) - Date.parse(read.oldestCreatedAt)) / 1000;
	if (!Number.isFinite(ageS)) return unknown;
	return { ...base, state: ageS > FABRIC_OUTBOX_MAX_AGE_S ? "degraded" : "ok", lag: read.pending, oldestUnpublishedAgeS: Math.max(0, Math.round(ageS)) };
}
