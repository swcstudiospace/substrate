/**
 * Optimisation suggestions across the fabric (phase 51, SOTA-07). Pure and advisory: nothing here executes,
 * writes or changes configuration.
 *
 * Each rule fires only on its own trigger and carries the observed evidence it fired on, so a suggestion
 * with no evidence is never emitted. The output order is fixed by the rules, not by the input: attention
 * before info, then report order of the resource, then id.
 */
import { configuredEndpointClasses } from "./status.ts";
import {
	DB_PLANES,
	FABRIC_RESOURCES,
	RESOURCE_OF_PLANE,
	type FabricFacts,
	type FabricResourceStatus,
	type FabricResourceName,
	type FabricSeverity,
	type FabricStatus,
	type FabricSuggestion,
} from "./types.ts";

/** A hit ratio needs this many reads behind it before it is evidence rather than noise. */
export const CACHE_MIN_READS = 50;
/** A hit ratio below this is worth a suggestion. */
export const CACHE_LOW_HIT_RATIO = 0.5;
/** E23: a hit rate needs at least this many reads behind it; small samples are noise. */
export const CACHE_HIT_RATE_MIN_READS = 100;
/** F31: rollup buckets refresh hourly; two missed refreshes mean the rollup refresh job is not running. */
export const ROLLUP_STALE_SECONDS = 7200;
/** F32: a full day without a graph lifecycle event while history exists means the claim/heartbeat flow has gone quiet. */
export const GRAPH_HISTORY_SILENT_SECONDS = 86400;
/** F37: a parity reading needs at least this many scored queries behind it; smaller samples are noise. */
export const ANDA_PARITY_MIN_QUERIES = 5;
/** F39: a retain parked in the outbox longer than this is stale, not merely queued. */
export const OUTBOX_STALE_MS = 3_600_000;
/** F33: memory used fraction (used/maxmemory) worth an early warning; the readiness probe degrades at 0.8. */
export const DRAGONFLY_HEADROOM_WARN = 0.6;
/** G49: the last anchor verification in this process is stale once it is a day old. */
export const ANCHOR_VERIFY_STALE_HOURS = 24;

const RESOURCE_RANK: readonly string[] = [...FABRIC_RESOURCES, "railway"];
const SEVERITY_RANK: Readonly<Record<FabricSeverity, number>> = { attention: 0, info: 1 };

/** The suggestions the status and the facts support, in the fixed order. Pure. */
export function buildFabricSuggestions(status: FabricStatus, facts: FabricFacts): FabricSuggestion[] {
	const rows = new Map<FabricResourceName, FabricResourceStatus>(
		status.resources.map((row): [FabricResourceName, FabricResourceStatus] => [row.resource, row]),
	);
	const found: FabricSuggestion[] = [];

	for (const plane of DB_PLANES) {
		if (facts.endpoints[plane] !== "direct") continue;
		const resource = RESOURCE_OF_PLANE[plane];
		found.push({
			id: `endpoint-direct.${resource}`,
			resource,
			action: "Point the endpoint at a loopback forwarder, or list its host:port in SUBSTRATE_DB_PROXY_ALLOW.",
			evidence: `${resource} endpoint class is direct under policy ${facts.endpointPolicy}`,
			severity: "attention",
		});
	}

	const classes = configuredEndpointClasses(facts);
	if (facts.endpointPolicy === "warn" && classes.length > 0 && !classes.includes("direct")) {
		found.push({
			id: "endpoint-policy-warn",
			resource: "tailscale-proxy",
			action: "Set SUBSTRATE_DB_ENDPOINT_POLICY=enforce, so a direct endpoint refuses boot instead of being reported.",
			evidence: `policy warn; ${classes.length} configured endpoint(s), all loopback or proxy`,
			severity: "info",
		});
	}

	for (const row of status.resources) {
		if (row.state !== "unavailable") continue;
		found.push({
			id: `unavailable.${row.resource}`,
			resource: row.resource,
			action: "Check this resource's endpoint and breaker. Calls to it fail until it answers again.",
			evidence: `state unavailable; source: ${row.source}`,
			severity: "attention",
		});
	}

	// Queued retains are reported whatever the Hindsight breaker says. An open breaker is usually why they wait, so it
	// must not hide them; the row's state is not consulted here.
	if (facts.services.hindsight.configured && facts.outbox.parked > 0) {
		const oldest = facts.outbox.oldestAt;
		const delta = oldest === null ? Number.NaN : Date.parse(facts.checkedAt) - Date.parse(oldest);
		const ageSeconds = Number.isFinite(delta) ? Math.max(0, Math.floor(delta / 1000)) : null;
		found.push({
			id: "hindsight-outbox-backlog",
			resource: "hindsight",
			action: "Retains are queued in the outbox. They drain once Hindsight answers; check its endpoint and breaker if they stay queued.",
			evidence:
				oldest === null || ageSeconds === null
					? `${facts.outbox.parked} retain(s) queued in the outbox; oldest age unknown`
					: `${facts.outbox.parked} retain(s) queued in the outbox; oldest ${ageSeconds} s old, parked since ${oldest}`,
			severity: "attention",
		});
	}

	// F39: an hour-old parked retain is stale, not merely queued; the backlog rule above keeps reporting the queue itself.
	if (facts.outbox.parked > 0 && facts.outbox.oldestAt !== null) {
		const age = Date.parse(facts.checkedAt) - Date.parse(facts.outbox.oldestAt);
		if (Number.isFinite(age) && age > OUTBOX_STALE_MS) {
			found.push({
				id: "hindsight-outbox-stale",
				resource: "hindsight",
				action: "Retains have waited in the outbox over an hour. Check the Hindsight worker's delivery loop, then replay the parked retains once it answers.",
				evidence: `${Math.round(age / 60000)} min oldest retain parked`,
				severity: "attention",
			});
		}
	}

	const greptime = rows.get("greptime");
	if (greptime?.state === "degraded") {
		found.push({
			id: "greptime-degraded",
			resource: "greptime",
			action: "The ledger answers but is not writable, or its breaker is half-open. Check the append-only mode and the write probe in /healthz.",
			evidence: `state degraded; source: ${greptime.source}`,
			severity: "attention",
		});
	}

	const dragonfly = rows.get("dragonfly");
	if (dragonfly?.state === "degraded") {
		const counters = facts.cache;
		found.push({
			id: "cache-degraded",
			resource: "dragonfly",
			action: "Reads fall through to their source while the cache is degraded or held. Check the Dragonfly endpoint, its refusal or breaker reason, and SUBSTRATE_CACHE.",
			evidence:
				counters === null
					? `state degraded; source: ${dragonfly.source}`
					: `state degraded; cache mode ${counters.mode}; ${counters.errors} error(s), ${counters.bypasses} bypass(es)`,
			severity: "attention",
		});
	}

	const cache = facts.cache;
	if (dragonfly?.state === "ok" && cache !== null && cache.hits + cache.misses >= CACHE_MIN_READS) {
		const ratio = cache.hits / (cache.hits + cache.misses);
		if (ratio < CACHE_LOW_HIT_RATIO) {
			found.push({
				id: "cache-low-hit-ratio",
				resource: "dragonfly",
				action: "Most cache reads miss. Review which reads are cacheable, and whether their TTLs are too short for the reuse they see.",
				evidence: `${cache.hits} hit(s) and ${cache.misses} miss(es); hit ratio ${(ratio * 100).toFixed(0)}%`,
				severity: "info",
			});
		}
	}

	// F33: evictions since the boot baseline mean the working set outgrew maxmemory; the probe's own
	// degraded verdict carries the state, this rule carries the delta the degraded evidence lacks.
	const readiness = facts.dragonflyReadiness;
	if (readiness !== undefined && readiness !== null && readiness.state !== "unavailable") {
		const evicted = readiness.metrics.evicted_keys;
		const baseline = readiness.metrics.evicted_keys_baseline;
		if (typeof evicted === "number" && typeof baseline === "number" && evicted > baseline) {
			const headroom = readiness.metrics.headroom_ratio;
			found.push({
				id: "dragonfly-eviction-pressure",
				resource: "dragonfly",
				action: "Keys are being evicted under memory pressure. Review maxmemory and per-class TTLs, and raise the memory ceiling if the working set has genuinely grown.",
				evidence: `${evicted - baseline} key(s) evicted since boot baseline; memory at ${typeof headroom === "number" ? `${Math.round(headroom * 100)}% of maxmemory` : "unknown share"}`,
				severity: "attention",
			});
		}
		const headroomRatio = readiness.metrics.headroom_ratio;
		if (typeof headroomRatio === "number" && headroomRatio > DRAGONFLY_HEADROOM_WARN) {
			found.push({
				id: "dragonfly-headroom-low",
				resource: "dragonfly",
				action: "Memory use is approaching the readiness degrade threshold (0.80). Review maxmemory and TTLs before the cache degrades outright.",
				evidence: `memory at ${Math.round(headroomRatio * 100)}% of maxmemory`,
				severity: "attention",
			});
		}
	}

	// F34: stale serving is the SWR trade made visible; under shadow it forecasts what enforce would serve.
	if (cache !== null && cache.mode === "on" && (cache.stale ?? 0) > 0) {
		found.push({
			id: "cache-stale-serving",
			resource: "dragonfly",
			action: "Stale entries are being served while revalidation runs. If freshness matters more than latency here, review the SWR mode (off/shadow/enforce) and the stale TTLs; the durable owner stays authoritative.",
			evidence: `${cache.stale} stale read(s) served, ${cache.wouldServeStale ?? 0} would-serve under shadow`,
			severity: "attention",
		});
	}

	if (dragonfly?.state === "ok" && facts.eventBusEnabled === false) {
		found.push({
			id: "pubsub-hints-off",
			resource: "dragonfly",
			action: "Turn SUBSTRATE_EVENT_BUS on if cross-process wake-up hints are wanted.",
			evidence: "dragonfly answers, and the wake-up bus is off, so no hint is published",
			severity: "info",
		});
	}

	// F39: publish failures and subscription drops mean wake-up hints are being lost; the ledger stays authoritative, so this is latency, not data.
	if (facts.busHealth !== undefined && facts.busHealth.publishFailures + facts.busHealth.subscriptionDrops > 0) {
		found.push({
			id: "event-bus-drops",
			resource: "dragonfly",
			action: "The wake-up bus is losing hints. Check Dragonfly pubsub health: its endpoint, connection drops and reconnect backoff.",
			evidence: `${facts.busHealth.publishFailures} publish failure(s), ${facts.busHealth.subscriptionDrops} subscription drop(s)`,
			severity: "attention",
		});
	}

	const corpus = rows.get("corpus");
	if (corpus?.state === "degraded") {
		found.push({
			id: "corpus-slo",
			resource: "corpus",
			action: "A docs-plane objective is breached or could not be read. See docs/runbooks/docs-rag-operations.md for what each breach means and the step that fixes it.",
			evidence: `state degraded; source: ${corpus.source}`,
			severity: "attention",
		});
	}

	const anda = rows.get("anda");
	if (anda?.state === "degraded") {
		found.push({
			id: "anda-degraded",
			resource: "anda",
			action: "The Anda nexus answers but reports a degraded lifecycle, or its breaker is half-open. Check its endpoint and breaker.",
			evidence: `state degraded; source: ${anda.source}`,
			severity: "attention",
		});
	}

	// A2 (SB-9 economics in facts): a scarce plane carrying served load, or any plane
	// recording failures, is evidence enough for one suggestion per plane.
	for (const econ of facts.embedding?.economics ?? []) {
		if (econ.scarce && econ.served > 0) {
			found.push({
				id: `tei-scarce-${econ.plane}`,
				resource: "tei",
				action: "The scarce embedding plane is carrying served load. Prefer the local plane for bulk work and keep the scarce plane for interactive embeds.",
				evidence: `plane ${econ.plane}; served ${econ.served}; served share ${econ.servedShare === null ? "unknown" : econ.servedShare.toFixed(2)}; basis: ${econ.costBasis}`,
				severity: "info",
			});
		}
		if (econ.failures > 0) {
			found.push({
				id: `tei-failures-${econ.plane}`,
				resource: "tei",
				action: "An embedding plane is recording failures. Check its endpoint and the plane reason in the economics panel.",
				evidence: `plane ${econ.plane}; failures ${econ.failures} of ${econ.attempts} attempts`,
				severity: "attention",
			});
		}
	}

	// C13: parked dead letters are failed ingests waiting on an operator; name the depth.
	if (facts.deadLetterDepth !== undefined && facts.deadLetterDepth > 0) {
		found.push({
			id: "event-dlq-parked",
			resource: "greptime",
			action: "Event records are parked in the dead-letter store after failed delivery. Inspect and replay them with the dead-letter tools once the cause is fixed.",
			evidence: `${facts.deadLetterDepth} record(s) parked`,
			severity: "attention",
		});
	}

	// G41: events parked in the event buffer are ledger writes waiting on a retry; name the depth and how long the oldest has waited.
	if (facts.eventBuffer !== undefined && facts.eventBuffer.pending > 0) {
		const oldest = facts.eventBuffer.oldestAt;
		const delta = oldest === null ? Number.NaN : Date.parse(facts.checkedAt) - Date.parse(oldest);
		const ageSeconds = Number.isFinite(delta) ? Math.max(0, Math.floor(delta / 1000)) : null;
		found.push({
			id: "event-buffer-parked",
			resource: "greptime",
			action: "Events are parked in the event buffer awaiting retry. They drain once the ledger answers; check ledger recovery if they stay parked.",
			evidence:
				oldest === null || ageSeconds === null
					? `${facts.eventBuffer.pending} event(s) parked awaiting retry; oldest age unknown`
					: `${facts.eventBuffer.pending} event(s) parked awaiting retry; oldest ${ageSeconds} s old, parked since ${oldest}`,
			severity: "attention",
		});
	}

	// G41: an hour-old parked event is stale, not merely queued; the parked rule above keeps reporting the buffer itself.
	if (facts.eventBuffer !== undefined && facts.eventBuffer.pending > 0 && facts.eventBuffer.oldestAt !== null) {
		const age = Date.parse(facts.checkedAt) - Date.parse(facts.eventBuffer.oldestAt);
		if (Number.isFinite(age) && age > OUTBOX_STALE_MS) {
			found.push({
				id: "event-buffer-stale",
				resource: "greptime",
				action: "Events have waited in the event buffer over an hour. Check ledger recovery, then replay the parked events once the ledger answers.",
				evidence: `${Math.round(age / 60000)} min oldest event parked`,
				severity: "attention",
			});
		}
	}

	// G42: evictions are cumulative since boot, so this fires on the counter itself; evicted records are gone, unlike parked ones.
	if (facts.deadLetterEvicted !== undefined && facts.deadLetterEvicted > 0) {
		found.push({
			id: "event-dlq-evicted",
			resource: "greptime",
			action: "Dead-letter records were evicted at the bound and are lost. Replay what remains in the dead-letter store, and raise the bound if the backlog is legitimate.",
			evidence: `${facts.deadLetterEvicted} dead-letter record(s) evicted at the bound since boot (silent loss; replay what remains)`,
			severity: "attention",
		});
	}

	// G44: doc-refresh failures parked in their own dead-letter store. Depth stays 0 until a DocRefresher is wired into the store.
	if (facts.docRefreshDeadLetterDepth !== undefined && facts.docRefreshDeadLetterDepth > 0) {
		found.push({
			id: "doc-refresh-dlq-parked",
			resource: "corpus",
			action: "Doc-refresh failures are parked in the doc-refresh dead-letter store. Fix the refresh cause, then replay them with a doc-refresh replay.",
			evidence: `${facts.docRefreshDeadLetterDepth} doc-refresh failure(s) dead-lettered`,
			severity: "attention",
		});
	}

	// C11: eligible hours with ingest but no anchor row are ledger history the
	// anchor has not covered yet; name the count and the lag.
	if (facts.anchor !== undefined && facts.anchor.uncovered > 0) {
		found.push({
			id: "anchor-uncovered",
			resource: "greptime",
			action: "Eligible ledger hours have ingest records but no hourly anchor. Let the anchor job catch up, or run it for the uncovered hours.",
			evidence: `${facts.anchor.uncovered} uncovered hour(s)${facts.anchor.more ? " (more below the cap)" : ""}; lag ${facts.anchor.lagHours === null ? "unknown" : `${facts.anchor.lagHours}h`}`,
			severity: "attention",
		});
	}

	// D15: claimed nodes past lease expiry are stale holds a swarm lease
	// bridge would collide with; name the count.
	if (facts.leaseHealth !== undefined && facts.leaseHealth.expiredHeld > 0) {
		found.push({
			id: "lease-expired-held",
			resource: "timescaledb-index",
			action: "Graph nodes remain claimed past their lease expiry. Reclaim or expire the stale holds so the swarm lease bridge does not collide with them.",
			evidence: `${facts.leaseHealth.expiredHeld} expired lease(s) still held`,
			severity: "attention",
		});
	}

	// F39: a held node whose requires/blocks predecessor is not completed is work taken out of order; the per-node detail stays the drift scan's job.
	if (facts.requiresIncomplete !== undefined && facts.requiresIncomplete.held > 0) {
		found.push({
			id: "swarm-requires-incomplete",
			resource: "timescaledb-index",
			action: "Held nodes depend on predecessors that are not completed. Run coord_drift_scan for the per-node detail, then finish or release the out-of-order holds.",
			evidence: `${facts.requiresIncomplete.held} held node(s) with incomplete requires/blocks predecessor`,
			severity: "attention",
		});
	}

	// D20: dead-lettered nexus formation mirrors usually mean a missing
	// host-provisioned space (spaces are never created by a request).
	if (facts.andaMirror !== undefined && facts.andaMirror.deadLettered > 0) {
		found.push({
			id: "anda-mirror-dead-lettered",
			resource: "anda",
			action: "Nexus formation mirrors are dead-lettered. Provision the missing spaces with tools/anda-provision (spaces are host-provisioned, never created by a request), then replay the outbox.",
			evidence: `${facts.andaMirror.deadLettered} mirror(s) dead-lettered`,
			severity: "attention",
		});
	}

	// E27: expired realm lease hints mean the realm daemon has not renewed its
	// holds; the substrate only reads them, so renewal is named, never done.
	if (facts.realmLeases !== undefined && facts.realmLeases.expired > 0) {
		found.push({
			id: "realm-lease-expired",
			resource: "timescaledb-index",
			action: "Realm lease hints are past expiry. Check the realm daemon's lease renewal; the substrate only reads <realmStateDir>/leases.json and never renews.",
			evidence: `${facts.realmLeases.expired} realm lease hint(s) expired`,
			severity: "attention",
		});
	}

	// E21: steady-state anchor cadence is one hour; a larger lag means the
	// hourly anchor job has missed runs for devnet coverage.
	if (facts.anchor !== undefined && facts.anchor.lagHours !== null && facts.anchor.lagHours > 2) {
		found.push({
			id: "anchor-cadence-lag",
			resource: "greptime",
			action: "The hourly anchor job (anchor-run) has fallen behind its steady one-hour cadence for devnet coverage. Run anchor-run for the missed hours, or check the job schedule.",
			evidence: `${facts.anchor.lagHours} hour(s) since newest anchored hour`,
			severity: "attention",
		});
	}

	// E29: a truncated uncovered-hour list hides the true extent of the gap;
	// the full window needs a drift scan or ledger verify.
	if (facts.anchor?.more === true) {
		found.push({
			id: "anchor-coverage-truncated",
			resource: "greptime",
			action: "The uncovered-hour list is capped, so the gap may be larger than reported. Run coord_drift_scan / ledger verify for the full window.",
			evidence: "uncovered-hour list truncated",
			severity: "info",
		});
	}

	// E23: with the cache on, a sub-half hit rate over a real sample means reads
	// keep falling through to the durable owner instead of being served from cache.
	if (cache !== null && cache.mode === "on") {
		const reads = cache.hits + cache.misses;
		if (reads >= CACHE_HIT_RATE_MIN_READS && cache.hits / reads < 0.5) {
			found.push({
				id: "cache-hit-rate-low",
				resource: "dragonfly",
				action: "Tune entry TTLs to the reuse window, and keep shared context cache-aside: on a miss, re-read the durable owner once and repopulate the cache.",
				evidence: `${Math.round((cache.hits / reads) * 100)}% hit rate over ${reads} reads`,
				severity: "attention",
			});
		}
	}

	// E25: recall without ingest metadata cannot be cited back to a document;
	// an empty graph over a real chunk sample means hybrid recall is not contributing.
	const recall = facts.recallProvenance;
	if (recall !== undefined && recall.chunks >= 5) {
		if (recall.withDocumentId === 0) {
			found.push({
				id: "lightrag-provenance-thin",
				resource: "lightrag",
				action: "Re-ingest the corpus carrying source_url/document_id metadata, so recall citations stay traceable to their documents.",
				evidence: `${recall.chunks} chunks, none with document_id`,
				severity: "attention",
			});
		}
		if (recall.entities === 0 && recall.relations === 0) {
			found.push({
				id: "lightrag-graph-empty",
				resource: "lightrag",
				action: "Check the hybrid graph ingest: the query returned no entities or relations, so graph-augmented recall is not contributing.",
				evidence: `graph detail empty over ${recall.chunks} chunks`,
				severity: "info",
			});
		}
	}

	// F31: a rollup layer whose newest refresh is two hourly buckets old means
	// the refresh job has missed runs; name the worst layer.
	const rollupLayers = facts.rollupFreshness?.layers ?? [];
	let worst: { layer: string; ageSeconds: number } | null = null;
	for (const layer of rollupLayers) {
		if (worst === null || layer.ageSeconds > worst.ageSeconds) worst = layer;
	}
	if (worst !== null && worst.ageSeconds > ROLLUP_STALE_SECONDS) {
		found.push({
			id: "rollup-stale",
			resource: "timescaledb-index",
			action: "The rollup refresh job has missed runs (no scheduled job exists today). Run the rollup refresh for the stale layer, or schedule it hourly.",
			evidence: `${worst.layer} rollup ${Math.round(worst.ageSeconds / 60)} min old`,
			severity: "attention",
		});
	}

	// F32: history rows exist but no graph lifecycle event landed for a day —
	// the swarm claim/heartbeat flow has gone quiet.
	const span = facts.historySpan;
	if (span !== undefined && span.rowsEstimate !== null && span.rowsEstimate > 0 && span.newestAgeSeconds !== null && span.newestAgeSeconds > GRAPH_HISTORY_SILENT_SECONDS) {
		found.push({
			id: "graph-history-silent",
			resource: "timescaledb-index",
			action: "No graph lifecycle event has landed for a day while history exists. Check the swarm claim/heartbeat flow: holders should claim, heartbeat and release nodes.",
			evidence: `${Math.round(span.newestAgeSeconds / 3600)} h since newest graph_history row`,
			severity: "info",
		});
	}

	// F35: failed bank operations mean the Hindsight bank workers are not
	// draining their queues; name the backlog across the present banks.
	const hindsightOps = facts.hindsightOps;
	if (hindsightOps !== undefined && hindsightOps.failed > 0) {
		found.push({
			id: "hindsight-bank-failures",
			resource: "hindsight",
			action: "Hindsight banks report failed operations. Check the bank workers' health and the Hindsight control plane, then let the banks retry their queues.",
			evidence: `${hindsightOps.failed} failed operation(s) across ${hindsightOps.banksWithFailures} bank(s), ${hindsightOps.pending} pending`,
			severity: "attention",
		});
	}

	// F36: entries past reverify_after must be re-checked before they are acted
	// on; the reverify sweep (index-sweep) is the operator step that clears them.
	const reverify = facts.reverifyBacklog;
	if (reverify !== undefined && reverify.due > 0) {
		found.push({
			id: "memory-reverify-due",
			resource: "timescaledb-index",
			action: "Memory entries are past their reverify_after deadline. Run the reverify sweep (index-sweep) so the entries are re-checked before they are acted on.",
			evidence: `${reverify.due} memory entr(ies) past reverify_after`,
			severity: "info",
		});
	}

	// F37: persist failures and failed ledger decisions are evidence the greptime
	// anda tables or the ledger path are refusing writes; name the counts.
	const andaHealth = facts.andaHealth;
	if (andaHealth !== undefined && andaHealth.persistFailures > 0) {
		found.push({
			id: "anda-persist-failures",
			resource: "anda",
			action: "Composed-recall runs failed to persist. Check the greptime anda tables (anda_recall_runs, anda_decision_links) and replay the formation outbox once the cause is fixed.",
			evidence: `${andaHealth.persistFailures} anda persist failure(s), ${andaHealth.ledgerFailed} ledger decision failure(s)`,
			severity: "attention",
		});
	}

	// F37: a sub-half worst-store recall over a real parity sample means one
	// store is drifting from the composed answer; the sync step is named.
	if (andaHealth !== undefined && andaHealth.worstRecallAtK !== null && andaHealth.worstRecallAtK < 0.5 && andaHealth.parityQueries >= ANDA_PARITY_MIN_QUERIES) {
		found.push({
			id: "anda-parity-low",
			resource: "anda",
			action: "One parity store recalls far less than the composed answer. Run the nexus store sync so the drifting store catches up, then re-score parity.",
			evidence: `worst store recall@K ${andaHealth.worstRecallAtK.toFixed(2)} over ${andaHealth.parityQueries} queries`,
			severity: "attention",
		});
	}

	// F38: a low mean worst-store recall over enough scored runs is a standing
	// parity gap, not one unlucky query; investigation is named, never run.
	const recallRuns = facts.andaRecallRuns;
	if (recallRuns !== undefined && recallRuns.scored >= 5 && recallRuns.meanRecallAtK !== null && recallRuns.meanRecallAtK < 0.5) {
		found.push({
			id: "anda-recall-parity-low",
			resource: "anda",
			action: "Recent composed-recall runs keep scoring low worst-store parity. Investigate store parity (per-store recall@K in the run rows) to find the drifting store.",
			evidence: `mean worst-store recall@K ${recallRuns.meanRecallAtK.toFixed(2)} over ${recallRuns.scored} scored runs`,
			severity: "info",
		});
	}

	// F40: files graphed as drifted no longer match their stored checksum/seq; recall over them cites a version that changed.
	if (facts.corpusDrift !== undefined && facts.corpusDrift.drifted > 0) {
		found.push({
			id: "corpus-drift-parked",
			resource: "lightrag",
			action: "Corpus files drifted from their ingested versions. Run a corpus reconcile (POST /corpus/reconcile) to compare and repair the docs plane.",
			evidence: `${facts.corpusDrift.drifted} corpus file(s) drifted from stored checksum/seq`,
			severity: "attention",
		});
	}

	// G46: quarantined rows are still active, so recall keeps citing rows the extraction audit rejected; the audit and reconcile are the operator steps that repair or tombstone them.
	const quarantine = facts.corpusQuarantine;
	if (quarantine !== undefined && quarantine.quarantined > 0) {
		found.push({
			id: "corpus-quarantined",
			resource: "lightrag",
			action: "Re-run the extraction audit and a corpus reconcile (POST /corpus/reconcile) so the quarantined rows are repaired or tombstoned. Quarantined rows stay active and searchable meanwhile.",
			evidence: `${quarantine.quarantined} active row(s) quarantined of ${quarantine.active} active (${quarantine.tombstoned} tombstoned)`,
			severity: "attention",
		});
	}

	// G47: a truncated neardup reply hides pairs past the cap; only a full pass at a raised cap shows them all.
	const neardup = facts.lastNeardup;
	if (neardup !== undefined && neardup.truncated === true && neardup.pairs > 0) {
		found.push({
			id: "corpus-neardup-truncated",
			resource: "lightrag",
			action: "Raise the neardup pair cap and re-run the near-duplicate check for a full pass, so the pairs hidden by truncation are shown.",
			evidence: `${neardup.pairs} near-duplicate pair(s) shown of ${neardup.compared} compared; full list truncated`,
			severity: "info",
		});
	}

	// G45: many recent ledger decisions with none anchored is a standing gap. Thin samples are
	// noise, so runs < 5 (or an absent reading) stays silent.
	const andaDecisions = facts.andaDecisions;
	if (andaDecisions !== undefined && andaDecisions.runs >= 5 && andaDecisions.withTxRef === 0) {
		found.push({
			id: "anda-decisions-unanchored",
			resource: "anda",
			action: "Recent ledger decisions carry no anchor tx_ref. Submit a devnet anchor for the Anda decision links so each decision is anchored.",
			evidence: `${andaDecisions.runs} recent ledger decision(s), none anchored (no tx_ref)`,
			severity: "attention",
		});
	}

	// G48: a held node gated by an incomplete predecessor is work taken before its gate opened; per-node detail stays the drift scan's job.
	if (facts.gateOpen !== undefined && facts.gateOpen.held > 0) {
		found.push({
			id: "swarm-gate-open",
			resource: "timescaledb-index",
			action: "Held nodes are gated by predecessors that are not completed (the gate is still open). Run coord_drift_scan for the per-node detail, then finish the gating predecessors or release the held nodes.",
			evidence: `${facts.gateOpen.held} held node(s) gated by an incomplete predecessor`,
			severity: "attention",
		});
	}

	// G49: the last anchor verification failed or has gone stale in this process; the stamp is in-memory, so a restart also reads as never verified (absent stays silent).
	const anchorVerify = facts.anchorVerify;
	if (anchorVerify !== undefined && anchorVerify.ok === false) {
		found.push({
			id: "anchor-verify-failed",
			resource: "greptime",
			action: "The last anchor verification failed. Re-run verifyGraph (the anchor-verify check) to see whether the chain and anchors verify now.",
			evidence: `last anchor verification failed ${anchorVerify.ageHours} h ago`,
			severity: "attention",
		});
	}
	if (anchorVerify !== undefined && anchorVerify.ageHours > ANCHOR_VERIFY_STALE_HOURS) {
		found.push({
			id: "anchor-verify-stale",
			resource: "greptime",
			action: "No anchor verification has run in over a day in this process. Schedule a periodic verifyGraph sweep so the anchor chain is checked regularly.",
			evidence: `${Math.round(anchorVerify.ageHours)} h since last anchor verification`,
			severity: "info",
		});
	}

	const railway = facts.railway;
	if (railway.status === "over-budget" && railway.projectedMonthlyUsd !== null && railway.budgetUsd !== null) {
		found.push({
			id: "railway-over-budget",
			resource: "railway",
			action: "Reduce the measured usage, or review the budget in SUBSTRATE_RAILWAY_BUDGET_USD. Per-service scaling stays with railway_scale_suggest.",
			evidence: `projected ${railway.projectedMonthlyUsd.toFixed(2)} USD a month against a budget of ${railway.budgetUsd.toFixed(2)} USD`,
			severity: "attention",
		});
	}

	if (railway.status === "unpriced") {
		found.push({
			id: "railway-unpriced",
			resource: "railway",
			action: "Set the SUBSTRATE_RAILWAY_PRICE_*_USD value for each measured line that has no price.",
			evidence: "a measured line has usage and no unit price, so no monthly total is projected",
			severity: "info",
		});
	}

	return found.sort(
		(a, b) =>
			SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
			RESOURCE_RANK.indexOf(a.resource) - RESOURCE_RANK.indexOf(b.resource) ||
			compareIds(a.id, b.id),
	);
}

function compareIds(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}
