/**
 * The fabric's one I/O step (phase 51, SOTA-07): reads the sources and folds them into the facts the pure
 * builders take.
 *
 * Every plane is awaited under its own deadline. A plane that answers keeps its real state. A plane that misses the
 * deadline, or throws, reads as `unavailable` for itself alone, and its row names the reason (`timeout` or `failed`)
 * in the fixed `source` phrase. The synchronous counters and breaker states need no wait. The call always returns
 * the facts, and nothing throws to the caller.
 */
import type { BreakerReading, CorpusSourceReading, DragonflyReadinessVerdict, FabricCostView, FabricFacts, FabricSources, ServiceName, ServiceReading } from "./types.ts";
import { PLANE_RESOURCES, archiveRow, natsRow, outboxRow, planeRow, r2Row, type OutboxLagReading, type OutboxStatusRow } from "./status.ts";
import { LAG_BUDGET_S, LAG_PLANES, lagRow, type LagSources, type PlaneLagRow } from "./lag.ts";
import { showbackRow, showbackRowFromSnapshot, type ShowbackRow } from "./governance.ts";

/** The per-plane deadline for each read the fabric makes, in ms. */
export const FABRIC_SOURCE_DEADLINE_MS = 1500;

/** How long one health computation is shared by the fabric's calls, in ms (phase 51, D51-b). */
export const FABRIC_HEALTH_WINDOW_MS = 2_000;

/**
 * The bound on the corpus manifest read behind the docs SLO readings, in ms. Shorter than {@link FABRIC_SOURCE_DEADLINE_MS} on
 * purpose: a read that outlasts it is reported to the fabric as `timeout` while the fabric is still waiting, so the fabric never
 * takes a late answer for a fresh one.
 */
export const CORPUS_MANIFEST_READ_MS = 1000;

export type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: "timeout" | "failed" };

/** `work`'s answer, or why there is none: it outlasted `ms` (timeout), or it threw (failed). Never rejects. */
export async function within<T>(work: () => Promise<T>, ms: number): Promise<Read<T>> {
	const { promise: deadline, resolve: expire } = Promise.withResolvers<Read<T>>();
	const timer = setTimeout(() => expire({ ok: false, reason: "timeout" }), ms);
	const answer = Promise.resolve()
		.then(work)
		.then<Read<T>, Read<T>>(
			(value) => ({ ok: true, value }),
			() => ({ ok: false, reason: "failed" }),
		);
	try {
		return await Promise.race([answer, deadline]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The outbox row's one I/O step (v1.17 MF5). With the flag off, no read runs. Otherwise the read rides the fabric's source
 * deadline: a read that outlasts it, or throws, reads as `failed`. Never throws.
 */
export async function gatherOutboxRow(options: {
	enabled: boolean;
	/** Reads `fabric_outbox`. Absent when no store is wired, which leaves the row unknown. */
	read?: (() => Promise<OutboxLagReading>) | undefined;
	checkedAt: string;
	deadlineMs?: number;
}): Promise<OutboxStatusRow> {
	if (!options.enabled || options.read === undefined) return outboxRow({ enabled: options.enabled, read: null }, options.checkedAt);
	const settled = await within(options.read, options.deadlineMs ?? FABRIC_SOURCE_DEADLINE_MS);
	return outboxRow({ enabled: true, read: settled.ok ? settled.value : "failed" }, options.checkedAt);
}

/**
 * The archive row's one I/O step (v1.17 MF5). Absent source leaves the row unknown. Otherwise the read rides the
 * fabric's source deadline: a read that outlasts it, or throws, reads as `failed`. Never throws.
 */
export async function gatherArchiveRow(options: {
	read?: (() => Promise<import("./status.ts").ArchiveRead | null>) | undefined;
	checkedAt: string;
	deadlineMs?: number;
}): Promise<import("./status.ts").ArchiveStatusRow> {
	if (options.read === undefined) return archiveRow({ read: null }, options.checkedAt);
	const settled = await within(options.read, options.deadlineMs ?? FABRIC_SOURCE_DEADLINE_MS);
	return archiveRow({ read: settled.ok ? settled.value : "failed" }, options.checkedAt);
}

/**
 * The per-plane lag rows (XFD-32), one for each plane that has a source. Each read rides the deadline on its own: one that
 * outlasts it, or throws, makes that plane's row `unknown` and no other's. Never throws.
 */
export async function gatherLagRows(sources: LagSources, options: { checkedAt: string; databendBudgetS: number; deadlineMs?: number }): Promise<PlaneLagRow[]> {
	const rows = LAG_PLANES.map(async (plane) => {
		const source = sources[plane];
		if (source === undefined) return null;
		const settled = await within(source, options.deadlineMs ?? FABRIC_SOURCE_DEADLINE_MS);
		return lagRow(plane, settled.ok ? settled.value : null, options.checkedAt, plane === "databend" ? options.databendBudgetS : LAG_BUDGET_S[plane]);
	});
	return (await Promise.all(rows)).filter((row) => row !== null);
}

/** The source phrase for one plane: the path read, with the reason it was not read when it was not. */
function sourceOf(path: string, read: Read<unknown>): string {
	return read.ok ? `health().${path}` : `health().${path}: ${read.reason}`;
}

function breakerOf(snapshot: { readonly state: "closed" | "open" | "half-open" } | null): BreakerReading {
	return snapshot ? snapshot.state : "off";
}

/** Reads the sources, each plane under its own deadline, and returns the facts. Never throws. */
export async function gatherFabricFacts(
	sources: FabricSources,
	options: { readonly deadlineMs?: number } = {},
): Promise<FabricFacts> {
	const deadlineMs = options.deadlineMs ?? FABRIC_SOURCE_DEADLINE_MS;
	const checkedAt = sources.now();
	const parts = sources.health();
	// DG-1a (phase 80): the Dragonfly gate probe rides the same per-source deadline as every other plane; absent, today's row is kept exactly. `null` verdicts likewise.
	const probeSource = sources.dragonflyProbe;
	// C11: anchor coverage rides the same deadline; absent source keeps facts.anchor undefined.
	const anchorSource = sources.anchorCoverage;
	const leaseSource = sources.leaseHealth;
	// E22: ingest lag rides the same deadline; absent source keeps facts.ingestLag undefined.
	const ingestLagSource = sources.ingestLag;
	// E27: realm lease hints ride the same deadline; absent source keeps facts.realmLeases undefined.
	const realmLeaseSource = sources.realmLeases;
	// E28: stale-heartbeat lease drift rides the same deadline; absent source keeps facts.leaseDrift undefined.
	const leaseDriftSource = sources.leaseDrift;
	// F31: rollup refresh ages ride the same deadline; absent source keeps facts.rollupFreshness undefined.
	const rollupFreshnessSource = sources.rollupFreshness;
	// F32: the graph_history span rides the same deadline; absent source keeps facts.historySpan undefined.
	const historySpanSource = sources.historySpan;
	// F36: the reverify backlog rides the same deadline; absent source keeps facts.reverifyBacklog undefined.
	const reverifySource = sources.reverifyBacklog;
	// F38: the recall-run summary rides the same deadline; absent source keeps facts.andaRecallRuns undefined.
	const andaRecallSource = sources.andaRecallRuns;
	// F39: the requires-incomplete held count rides the same deadline; absent source keeps facts.requiresIncomplete undefined.
	const requiresIncompleteSource = sources.requiresIncomplete;
	// G48: the gate-open held count rides the same deadline; absent source keeps facts.gateOpen undefined.
	const gateOpenSource = sources.gateOpen;
	// G46: the corpus quarantine counts ride the same deadline; absent source keeps facts.corpusQuarantine undefined.
	const corpusQuarantineSource = sources.corpusQuarantine;
	// G45: the recent Anda decision-link summary rides the same deadline; absent source keeps facts.andaDecisions undefined.
	const andaDecisionsSource = sources.andaDecisions;
	// H51: the pending skill-proposal count rides the same deadline; absent source keeps facts.skillsProposed undefined.
	const skillsProposedSource = sources.skillsProposed;
	// H56: the shared-context key count rides the same deadline; absent source keeps facts.sharedContext undefined.
	const sharedContextKeysSource = sources.sharedContextKeys;
	// D2: warehouse coverage rides the same deadline; absent source keeps facts.warehouse undefined.
	const warehouseCoverageSource = sources.warehouseCoverage;
	// v1.17 MF5: the outbox row rides the same deadline; absent source (flag off) makes the row unknown, with no read.
	const fabricOutboxSource = sources.fabricOutbox;
	const archiveReadSource = sources.archiveRead;
	const [greptimeRead, indexRead, hindsightRead, lightragRead, teiRead, andaRead, databendRead, costRead, corpusRead, dragonflyRead, anchorRead, leaseRead, ingestLagRead, realmLeaseRead, leaseDriftRead, rollupFreshnessRead, historySpanRead, reverifyBacklogRead, andaRecallRunsRead, requiresIncompleteRead, gateOpenRead, corpusQuarantineRead, andaDecisionsRead, skillsProposedRead, sharedContextKeysRead, warehouseCoverageRead, outboxRelayRead, archiveRowResult, lag] = await Promise.all([
		within(() => parts.greptime, deadlineMs),
		within(() => parts.index, deadlineMs),
		within(() => parts.hindsight, deadlineMs),
		within(() => parts.lightrag, deadlineMs),
		within(() => parts.tei, deadlineMs),
		within(() => parts.anda, deadlineMs),
		within(() => parts.databend, deadlineMs),
		within<FabricCostView>(() => sources.railwayCost(), deadlineMs),
		sources.config.corpusEnabled ? within<CorpusSourceReading>(() => sources.corpus(), deadlineMs) : Promise.resolve(null),
		probeSource !== undefined ? within<DragonflyReadinessVerdict | null>(() => probeSource(), deadlineMs) : Promise.resolve(null),
		anchorSource !== undefined ? within(() => anchorSource(), deadlineMs) : Promise.resolve(null),
		leaseSource !== undefined ? within(() => leaseSource(), deadlineMs) : Promise.resolve(null),
		ingestLagSource !== undefined ? within(() => ingestLagSource(), deadlineMs) : Promise.resolve(null),
		realmLeaseSource !== undefined ? within(() => realmLeaseSource(), deadlineMs) : Promise.resolve(null),
		leaseDriftSource !== undefined ? within(() => leaseDriftSource(), deadlineMs) : Promise.resolve(null),
		rollupFreshnessSource !== undefined ? within(() => rollupFreshnessSource(), deadlineMs) : Promise.resolve(null),
		historySpanSource !== undefined ? within(() => historySpanSource(), deadlineMs) : Promise.resolve(null),
		reverifySource !== undefined ? within(() => reverifySource(), deadlineMs) : Promise.resolve(null),
		andaRecallSource !== undefined ? within(() => andaRecallSource(), deadlineMs) : Promise.resolve(null),
		requiresIncompleteSource !== undefined ? within(() => requiresIncompleteSource(), deadlineMs) : Promise.resolve(null),
		gateOpenSource !== undefined ? within(() => gateOpenSource(), deadlineMs) : Promise.resolve(null),
		corpusQuarantineSource !== undefined ? within(() => corpusQuarantineSource(), deadlineMs) : Promise.resolve(null),
		andaDecisionsSource !== undefined ? within(() => andaDecisionsSource(), deadlineMs) : Promise.resolve(null),
		skillsProposedSource !== undefined ? within(() => skillsProposedSource(), deadlineMs) : Promise.resolve(null),
		sharedContextKeysSource !== undefined ? within(() => sharedContextKeysSource(), deadlineMs) : Promise.resolve(null),
		warehouseCoverageSource !== undefined ? within(() => warehouseCoverageSource(), deadlineMs) : Promise.resolve(null),
		gatherOutboxRow({ enabled: fabricOutboxSource !== undefined, read: fabricOutboxSource, checkedAt, deadlineMs }),
		gatherArchiveRow({ read: archiveReadSource, checkedAt, deadlineMs }),
		gatherLagRows(sources.planeLag?.() ?? {}, { checkedAt, databendBudgetS: sources.config.databendFreshnessS, deadlineMs }),
	]);
	const dragonflyVerdict: DragonflyReadinessVerdict | null = dragonflyRead === null ? null : dragonflyRead.ok ? dragonflyRead.value : { state: "unavailable", reasons: [`probe ${dragonflyRead.reason}`], metrics: {}, checkedAt };
	const snapshot = sources.snapshot();
	const config = sources.config;
	const outbox = sources.outbox();
	const { cache, breakers } = snapshot;
	const greptime = greptimeRead.ok ? greptimeRead.value : null;
	// A write still waiting at its bound is not a write that succeeded: the Greptime row is unavailable for it, never ok.
	const writeStalled = greptime?.writeTimedOut === true;
	// No write verdict since boot: the fabric reads the last /healthz probe and never writes, so the write is unknown, and unknown is never ok.
	const writeUnread = greptime?.up === true && greptime.writeUnread;

	const services: Record<ServiceName, ServiceReading> = {
		// DG-1a (phase 80): with a probe verdict present it is the row's truth; without one, today's `health().cache` row is kept exactly.
		dragonfly: dragonflyVerdict === null
			? {
					configured: config.configured.dragonfly,
					held: config.configured.dragonfly && (config.dragonflyRefused || !cache.enabled),
					answered: cache.connected,
					breaker: breakerOf(breakers.cache),
					degraded: cache.mode === "degraded",
					source: "health().cache",
				}
			: {
					configured: dragonflyVerdict.state === "unconfigured" ? false : config.configured.dragonfly,
					held: dragonflyVerdict.state === "unconfigured" ? false : config.configured.dragonfly && (config.dragonflyRefused || !cache.enabled),
					answered: dragonflyVerdict.state === "ok" || dragonflyVerdict.state === "degraded",
					breaker: breakerOf(breakers.cache),
					degraded: dragonflyVerdict.state === "degraded" || cache.mode === "degraded",
					source: "health().dragonflyReadiness",
				},
		"timescaledb-index": {
			configured: config.configured["timescaledb-index"],
			held: false,
			answered: indexRead.ok ? indexRead.value : null,
			breaker: breakerOf(breakers.index),
			degraded: false,
			source: sourceOf("index", indexRead),
		},
		greptime: {
			configured: config.configured.greptime,
			held: false,
			answered: greptime === null || writeStalled || writeUnread ? null : greptime.up,
			breaker: breakerOf(breakers.greptime),
			degraded: greptime !== null && !writeStalled && greptime.up && !greptime.eventsWritable,
			source: writeStalled ? "health().greptime: timeout" : writeUnread ? "health().greptime: no write reading" : sourceOf("greptime", greptimeRead),
		},
		lightrag: {
			configured: config.configured.lightrag,
			held: false,
			answered: lightragRead.ok ? lightragRead.value : null,
			breaker: breakerOf(breakers.lightrag),
			degraded: false,
			source: sourceOf("planes.lightrag", lightragRead),
		},
		hindsight: {
			configured: config.configured.hindsight,
			held: false,
			answered: hindsightRead.ok ? hindsightRead.value : null,
			breaker: breakerOf(breakers.hindsight),
			degraded: outbox.size > 0,
			source: sourceOf("planes.hindsight", hindsightRead),
		},
		tei: {
			configured: config.configured.tei,
			held: false,
			answered: teiRead.ok ? teiRead.value : null,
			breaker: breakerOf(breakers.tei),
			degraded: false,
			source: teiRead.ok ? "probe().tei" : `probe().tei: ${teiRead.reason}`,
		},
		anda: {
			configured: config.configured.anda,
			held: false,
			answered: andaRead.ok ? andaRead.value : null,
			breaker: breakerOf(breakers.anda),
			degraded: snapshot.anda.lifecycle === "degraded",
			source: andaRead.ok ? "probe().anda" : `probe().anda: ${andaRead.reason}`,
		},
		databend: {
			configured: config.configured.databend,
			held: false,
			answered: databendRead.ok ? databendRead.value : null,
			breaker: breakerOf(breakers.databend),
			degraded: false,
			source: databendRead.ok ? "probe().databend" : `probe().databend: ${databendRead.reason}`,
		},
	};

	const railway: FabricFacts["railway"] = costRead.ok
		? { status: costRead.value.status, projectedMonthlyUsd: costRead.value.projectedMonthlyUsd, budgetUsd: costRead.value.budgetUsd }
		: { status: "unknown", projectedMonthlyUsd: null, budgetUsd: null };
	const anchor = anchorRead?.ok ? anchorRead.value : null;
	// G49: the anchor-verify stamp ages against checkedAt (stamped on the real clock upstream; a restart resets it to null). Null stamp stays absent; a future stamp clamps to zero.
	const anchorVerifyStamp = snapshot.anchorVerify;
	const anchorVerifyAgeMs = anchorVerifyStamp === null ? null : Date.parse(checkedAt) - anchorVerifyStamp.atMs;
	const anchorVerify = anchorVerifyStamp === null || anchorVerifyAgeMs === null ? null : { ageHours: Number.isFinite(anchorVerifyAgeMs) ? Math.max(0, anchorVerifyAgeMs / 3_600_000) : 0, ok: anchorVerifyStamp.ok, trusted: anchorVerifyStamp.trusted };
	// H53: the last write probe's age against checkedAt. No probe yet (lastProbeAt null) stays absent, keeping writeUnread semantics; a future stamp clamps to zero.
	const greptimeWriteProbe = greptime === null || greptime.lastProbeAt === null ? null : (() => { const ageMs = Date.parse(checkedAt) - greptime.lastProbeAt; return { ok: greptime.lastProbeOk, ageSeconds: Number.isFinite(ageMs) ? Math.max(0, Math.floor(ageMs / 1000)) : null }; })();
	// D2: warehouse lag is checkedAt minus the newest ingested stamp; an absent, null, timed-out or unparseable reading stays absent (lag null only inside a present reading). A future stamp clamps to zero.
	const warehouseCoverage = warehouseCoverageRead?.ok ? warehouseCoverageRead.value : null;
	const warehouse = warehouseCoverage === null ? null : (() => { const newestMs = warehouseCoverage.newestIngestedAt === null ? Number.NaN : Date.parse(warehouseCoverage.newestIngestedAt); const lagMs = Number.isFinite(newestMs) ? Date.parse(checkedAt) - newestMs : Number.NaN; return { newestIngestedAt: warehouseCoverage.newestIngestedAt, lagSeconds: Number.isFinite(lagMs) ? Math.max(0, Math.floor(lagMs / 1000)) : null, totalRows: warehouseCoverage.totalRows, thresholdS: config.databendFreshnessS, andaRecallWorst: typeof warehouseCoverage.andaRecallWorst === "number" && Number.isFinite(warehouseCoverage.andaRecallWorst) ? warehouseCoverage.andaRecallWorst : null }; })();

	// Called once and shared by `planes` and `showback` below so both rows read the same snapshot; callers must not expect a second call.
	// An absent source — or a present source returning `null` — is not gathered (`undefined`), so no `planes`/`showback`
	// rows are served. Only a returned map (even `{}`) counts as gathered; a null map must not read as gathered-empty.
	// Cloud rows are read synchronously here; a throwing source must degrade to "not gathered", never reject the whole facts read (this function never throws).
	const cloud = ((): ReturnType<NonNullable<FabricSources["cloudRows"]>> | undefined => { try { return sources.cloudRows?.(checkedAt); } catch { return undefined; } })();
	const planeSnapshotMap = sources.planeSnapshots?.() ?? undefined;
	// Mirror `planes` below (`name in snaps`, null included): a gathered plane with a null snapshot gets a showback row with unmeasured counts, so its absence means "not gathered", never "gathered but null".
	const planeShowback = planeSnapshotMap === undefined ? undefined : PLANE_RESOURCES.filter((name) => name in planeSnapshotMap).map((name) => { const snap = planeSnapshotMap[name]; return snap != null ? showbackRowFromSnapshot(name, snap) : showbackRow({ plane: name, requests: Number.NaN, bytesIn: null, bytesOut: null }); });
	// The traffic-serving stores without a plane snapshot (XFD-85). NATS off serves nothing; a throwing source is not gathered.
	const otherShowback = ((): ShowbackRow[] => {
		try {
			const nats = sources.natsSnapshot?.();
			const natsReading = nats == null || nats.mode === "off" ? [] : [{ plane: "nats", requests: nats.published + (nats.otherSucceeded ?? 0) + nats.failed, bytesIn: nats.bytesIn ?? null, bytesOut: nats.bytesOut ?? null }];
			return [...natsReading, ...(sources.showbackReadings?.() ?? [])].map(showbackRow);
		} catch {
			return [];
		}
	})();
	const showbackRows = planeShowback === undefined && otherShowback.length === 0 ? undefined : [...(planeShowback ?? []), ...otherShowback];

	return {
		checkedAt,
		endpointPolicy: config.endpointPolicy,
		endpoints: { ...config.endpointClasses },
		services,
		tei: { endpointClass: config.teiEndpoint, ...snapshot.tei },
		anda: { endpointClass: config.andaEndpoint, ...snapshot.anda },
		databend: { endpointClass: config.databendEndpoint, ...snapshot.databend },
		...(config.hindsightEndpoint !== undefined ? { hindsightEndpoint: config.hindsightEndpoint } : {}),
		...(config.lightragEndpoint !== undefined ? { lightragEndpoint: config.lightragEndpoint } : {}),
		cache: {
			mode: cache.mode,
			hits: cache.hits,
			misses: cache.misses,
			errors: cache.errors,
			bypasses: cache.bypasses,
			...(cache.stale !== undefined ? { stale: cache.stale } : {}),
			...(cache.wouldServeStale !== undefined ? { wouldServeStale: cache.wouldServeStale } : {}),
			...(cache.refreshes !== undefined ? { refreshes: cache.refreshes } : {}),
			...(cache.coalesced !== undefined ? { coalesced: cache.coalesced } : {}),
		},
		eventBusEnabled: snapshot.eventBus.enabled,
		outbox: { parked: outbox.size, oldestAt: outbox.oldestAt },
		outboxRelay: outboxRelayRead,
		// A source that is absent, or a plane not started yet, reads as the off row: unknown until a probe answers.
		nats: natsRow(sources.natsSnapshot?.() ?? { mode: "off", probe: null, lastCall: null, breaker: "closed", published: 0, failed: 0, skipped: 0 }, checkedAt, sources.subjectRegistry?.() ?? null),
		planes: (() => { if (planeSnapshotMap === undefined) return undefined; return PLANE_RESOURCES.filter((name) => name in planeSnapshotMap).map((name) => planeRow(name, planeSnapshotMap[name] ?? null, checkedAt)); })(),
		...(showbackRows !== undefined ? { showback: showbackRows } : {}),
		...(config.storeEndpoints !== undefined ? { storeEndpoints: config.storeEndpoints } : {}),
		recallEnhance: sources.recallEnhanceStats?.() ?? undefined,
		cognition: sources.cognitionStats?.() ?? undefined,
		analytics: sources.analyticsStats?.() ?? undefined,
		archive: archiveRowResult,
		...(cloud !== undefined ? { cloud } : {}),
		...(sources.r2Usage !== undefined ? { r2: r2Row(sources.r2Usage(), checkedAt) } : {}),
		...(lag.length > 0 ? { lag } : {}),
		railway,
		corpus: {
			enabled: config.corpusEnabled,
			readings: corpusRead?.ok ? corpusRead.value.readings : { freshnessS: null, recall5: null, ingestDocsPerS: null },
			thresholds: { ...config.docsSlo },
			// A read the source itself reports as failed is as unread as one that missed this deadline.
			unread: corpusRead === null ? null : corpusRead.ok ? corpusRead.value.unread : corpusRead.reason,
		},
		dragonflyReadiness: dragonflyVerdict,
		embedding: snapshot.embedding,
		memoryExpiry: snapshot.memoryExpiry,
		stateReflect: snapshot.stateReflect,
		...(warehouse !== null ? { warehouse } : {}),
		deadLetterDepth: snapshot.deadLetterDepth,
		eventBuffer: snapshot.eventBuffer,
		deadLetterEvicted: snapshot.deadLetterEvicted,
		docRefreshDeadLetterDepth: snapshot.docRefreshDeadLetterDepth,
		...(anchor !== null ? { anchor } : {}),
		...(anchorVerify !== null ? { anchorVerify } : {}),
		...(leaseRead?.ok && leaseRead.value !== null ? { leaseHealth: { expiredHeld: leaseRead.value } } : {}),
		...(snapshot.andaMirrorDead !== null ? { andaMirror: { deadLettered: snapshot.andaMirrorDead } } : {}),
		...(snapshot.andaHealth !== null ? { andaHealth: snapshot.andaHealth } : {}),
		...(snapshot.warehouseShadow != null ? { warehouseShadow: snapshot.warehouseShadow } : {}),
		...(snapshot.hindsightOps !== null ? { hindsightOps: snapshot.hindsightOps } : {}),
		...(ingestLagRead?.ok && ingestLagRead.value !== null ? { ingestLag: ingestLagRead.value } : {}),
		...(realmLeaseRead?.ok && realmLeaseRead.value !== null ? { realmLeases: realmLeaseRead.value } : {}),
		...(leaseDriftRead?.ok && leaseDriftRead.value !== null ? { leaseDrift: { staleHeartbeat: leaseDriftRead.value } } : {}),
		...(rollupFreshnessRead?.ok && rollupFreshnessRead.value !== null ? { rollupFreshness: { layers: rollupFreshnessRead.value } } : {}),
		...(historySpanRead?.ok && historySpanRead.value !== null ? { historySpan: historySpanRead.value } : {}),
		...(reverifyBacklogRead?.ok && reverifyBacklogRead.value !== null ? { reverifyBacklog: { due: reverifyBacklogRead.value } } : {}),
		...(andaRecallRunsRead?.ok && andaRecallRunsRead.value !== null ? { andaRecallRuns: andaRecallRunsRead.value } : {}),
		...(andaDecisionsRead?.ok && andaDecisionsRead.value !== null ? { andaDecisions: andaDecisionsRead.value } : {}),
		...(snapshot.eventBus.publishFailures !== undefined ? { busHealth: { publishFailures: snapshot.eventBus.publishFailures, subscriptionDrops: snapshot.eventBus.subscriptionDrops ?? 0 } } : {}),
		...(requiresIncompleteRead?.ok && requiresIncompleteRead.value !== null ? { requiresIncomplete: { held: requiresIncompleteRead.value } } : {}),
		...(gateOpenRead?.ok && gateOpenRead.value !== null ? { gateOpen: { held: gateOpenRead.value } } : {}),
		...(snapshot.corpusDrifted !== null ? { corpusDrift: { drifted: snapshot.corpusDrifted } } : {}),
		...(snapshot.recallProvenance !== null ? { recallProvenance: snapshot.recallProvenance } : {}),
		...(corpusQuarantineRead?.ok && corpusQuarantineRead.value !== null ? { corpusQuarantine: corpusQuarantineRead.value } : {}),
		...(sharedContextKeysRead?.ok && sharedContextKeysRead.value !== null ? { sharedContext: { keys: sharedContextKeysRead.value.count, truncated: sharedContextKeysRead.value.truncated } } : {}),
		...(snapshot.lastNeardup !== null ? { lastNeardup: snapshot.lastNeardup } : {}),
		...(skillsProposedRead?.ok && skillsProposedRead.value !== null ? { skillsProposed: { pending: skillsProposedRead.value } } : {}),
		...(greptimeWriteProbe !== null ? { greptimeWriteProbe } : {}),
	};
}
