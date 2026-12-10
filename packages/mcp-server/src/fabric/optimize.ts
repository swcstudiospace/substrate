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

	if (dragonfly?.state === "ok" && facts.eventBusEnabled === false) {
		found.push({
			id: "pubsub-hints-off",
			resource: "dragonfly",
			action: "Turn SUBSTRATE_EVENT_BUS on if cross-process wake-up hints are wanted.",
			evidence: "dragonfly answers, and the wake-up bus is off, so no hint is published",
			severity: "info",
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
