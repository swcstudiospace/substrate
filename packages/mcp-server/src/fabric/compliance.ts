/**
 * The fabric compliance report (phase 51, SOTA-07). Pure: every check is PASS, FAIL or NOT_APPLICABLE, and
 * its evidence names resources, data planes, tools and counts only. No URL, host, token or error text
 * reaches a check.
 *
 * An unconfigured resource is NOT_APPLICABLE, never PASS: a check cannot pass on a thing that is not there.
 */
import { auditMode } from "@substrate/audit";
import { redact } from "../redact.ts";
import {
	ANDA_ERROR_BUDGET_MAX,
	ANDA_RECALL_WORST_FLOOR,
	DB_PLANES,
	FABRIC_TOOLS,
	RESOURCE_OF_PLANE,
	type FabricCheck,
	type FabricCheckStatus,
	type FabricCompliance,
	type FabricFacts,
	type FabricResourceStatus,
	type FabricStatus,
	type FabricSuggestion,
} from "./types.ts";
import { configuredEndpointClasses } from "./status.ts";

/** The compliance checks over the facts, the status and the suggestions the same call reports. Pure. */
export function buildFabricCompliance(input: {
	facts: FabricFacts;
	status: FabricStatus;
	suggestions: readonly FabricSuggestion[];
}): FabricCompliance {
	const { facts, status, suggestions } = input;
	const checks: FabricCheck[] = [
		endpointsPrivateCheck(facts),
		endpointPolicyCheck(facts),
		teiEndpointCheck(facts),
		teiModelDriftCheck(facts),
		andaEndpointCheck(facts),
		databendEndpointCheck(facts),
		auditCheck(),
		secretFreeReportCheck(status, suggestions),
		...status.resources.map(resourceCheck),
		corpusFreshnessCheck(facts),
		memoryExpiryCoherenceCheck(facts),
		stateReflectCheck(facts),
		ingestLagCheck(facts),
		teiPlaneParityCheck(facts),
		leaseHeartbeatCheck(facts),
		warehouseFreshnessCheck(facts),
		andaRecallFloorCheck(facts),
		warehouseShadowParityCheck(facts),
		andaOperationsBudgetCheck(facts),
	];
	const counts: Record<FabricCheckStatus, number> = { PASS: 0, FAIL: 0, NOT_APPLICABLE: 0 };
	for (const check of checks) counts[check.status] += 1;
	return { checkedAt: facts.checkedAt, checks, counts };
}

/** Every configured data plane is loopback or proxy. A direct one is a FAIL, under either policy. */
function endpointsPrivateCheck(facts: FabricFacts): FabricCheck {
	const id = "db-endpoints-private";
	const planes = DB_PLANES.filter((plane) => facts.endpoints[plane] !== undefined);
	if (planes.length === 0) return { id, status: "NOT_APPLICABLE", evidence: "no data-plane endpoint is configured" };
	const direct = planes.filter((plane) => facts.endpoints[plane] === "direct").map((plane) => RESOURCE_OF_PLANE[plane]);
	if (direct.length > 0) {
		return { id, status: "FAIL", evidence: `direct endpoint(s) under policy ${facts.endpointPolicy}: ${direct.join(", ")}` };
	}
	return { id, status: "PASS", evidence: `${planes.length} configured endpoint(s), all loopback${planes.some((plane) => facts.endpoints[plane] === "cloud-tls") ? ", cloud-tls" : ""} or proxy` };
}

/**
 * A5: the corpus freshness SLO by name. PASS when the newest manifest is
 * within the freshness threshold; FAIL when past it; NOT_APPLICABLE when
 * the corpus is disabled or the freshness reading is unread.
 */
function corpusFreshnessCheck(facts: FabricFacts): FabricCheck {
	const id = "corpus-freshness";
	const corpus = facts.corpus;
	if (!corpus.enabled) return { id, status: "NOT_APPLICABLE", evidence: "corpus is disabled" };
	const freshnessS = corpus.readings.freshnessS;
	if (freshnessS === null) return { id, status: "NOT_APPLICABLE", evidence: `freshness reading unread${corpus.unread !== null ? ` (${corpus.unread})` : ""}` };
	if (freshnessS > corpus.thresholds.freshnessS) {
		return { id, status: "FAIL", evidence: `freshness ${freshnessS}s exceeds threshold ${corpus.thresholds.freshnessS}s` };
	}
	return { id, status: "PASS", evidence: `freshness ${freshnessS}s within threshold ${corpus.thresholds.freshnessS}s` };
}

/**
 * B9: expiry coherence between the index mode and what briefs actually
 * served. Under `enforce` an expired-tagged line in the last composed
 * brief means the layers disagree (FAIL); under `report` it is tagged
 * and expected (PASS with the count); absent facts are not applicable.
 */
function memoryExpiryCoherenceCheck(facts: FabricFacts): FabricCheck {
	const id = "memory-expiry-coherence";
	const expiry = facts.memoryExpiry;
	if (expiry === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no memory-expiry reading" };
	if (expiry.mode === "enforce" && expiry.expiredServedInLastBrief > 0) {
		return { id, status: "FAIL", evidence: `mode enforce but last brief served ${expiry.expiredServedInLastBrief} expired-tagged line(s)` };
	}
	return { id, status: "PASS", evidence: `mode ${expiry.mode}; ${expiry.expiredServedInLastBrief} expired-tagged line(s) in last brief` };
}

/**
 * C14: STATE-reflect freshness by name. FAIL when the last cached reading
 * is stale (lag past STATE_FRESHNESS_STALE_AFTER_S); PASS within it;
 * NOT_APPLICABLE when no reading exists yet.
 */
function stateReflectCheck(facts: FabricFacts): FabricCheck {
	const id = "state-reflect-freshness";
	const reflect = facts.stateReflect;
	if (reflect === undefined || reflect.lagSeconds === null) return { id, status: "NOT_APPLICABLE", evidence: "no STATE-reflect reading" };
	if (reflect.stale) return { id, status: "FAIL", evidence: `STATE reflect lag ${reflect.lagSeconds}s is stale` };
	return { id, status: "PASS", evidence: `STATE reflect lag ${reflect.lagSeconds}s within threshold` };
}

/**
 * D2: warehouse freshness by name. PASS when the newest warehouse ingest is within the bound in
 * facts.warehouse.thresholdS (from SUBSTRATE_DATABEND_FRESHNESS_S via the config view); FAIL past it;
 * NOT_APPLICABLE when the warehouse is unconfigured/absent or has no ingested rows yet —
 * an unconfigured warehouse is never a pass.
 */
function warehouseFreshnessCheck(facts: FabricFacts): FabricCheck {
	const id = "warehouse-freshness";
	const warehouse = facts.warehouse;
	if (warehouse === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no warehouse coverage reading (unconfigured or unread)" };
	if (warehouse.lagSeconds === null) return { id, status: "NOT_APPLICABLE", evidence: "warehouse has no ingested rows yet" };
	if (warehouse.lagSeconds > warehouse.thresholdS) {
		return { id, status: "FAIL", evidence: `warehouse lag ${warehouse.lagSeconds}s exceeds threshold ${warehouse.thresholdS}s` };
	}
	return { id, status: "PASS", evidence: `warehouse lag ${warehouse.lagSeconds}s within threshold ${warehouse.thresholdS}s` };
}

/**
 * F16 (v1.15 W2): warehouse Anda recall floor by name. PASS when the worst scored Anda recall@K
 * the warehouse holds (`facts.warehouse.andaRecallWorst`) is at or above ANDA_RECALL_WORST_FLOOR;
 * FAIL below it; NOT_APPLICABLE when the warehouse reading is absent or holds no scored run yet
 * (andaRecallWorst null) — an unscored warehouse is never a pass.
 */
function andaRecallFloorCheck(facts: FabricFacts): FabricCheck {
	const id = "anda-recall-floor";
	const warehouse = facts.warehouse;
	if (warehouse === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no warehouse coverage reading (unconfigured or unread)" };
	if (warehouse.andaRecallWorst === null) return { id, status: "NOT_APPLICABLE", evidence: "warehouse holds no scored anda recall run yet" };
	if (warehouse.andaRecallWorst < ANDA_RECALL_WORST_FLOOR) {
		return { id, status: "FAIL", evidence: `warehouse andaRecallWorst ${warehouse.andaRecallWorst} is below floor ${ANDA_RECALL_WORST_FLOOR}` };
	}
	return { id, status: "PASS", evidence: `warehouse andaRecallWorst ${warehouse.andaRecallWorst} at or above floor ${ANDA_RECALL_WORST_FLOOR}` };
}

/**
 * NX: warehouse shadow parity by name. PASS when F2/F3 shadow counts are present (shadow activity ran);
 * NOT_APPLICABLE when the reading is absent or no shadow activity is counted (flags off). No FAIL branch:
 * no fact distinguishes warehouse disagreement from ordinary unavailability, so the unavailable counts are
 * named in the PASS evidence rather than failing on them.
 */
function warehouseShadowParityCheck(facts: FabricFacts): FabricCheck {
	const id = "warehouse-shadow-parity";
	const shadow = facts.warehouseShadow;
	if (shadow === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no warehouse shadow reading" };
	if (shadow.briefShadow + shadow.mergeShadow === 0) return { id, status: "NOT_APPLICABLE", evidence: "no warehouse shadow activity (F2/F3 shadow counts are zero)" };
	return { id, status: "PASS", evidence: `brief shadow ${shadow.briefShadow}, included ${shadow.briefIncluded}, unavailable ${shadow.briefUnavailable}; merge shadow ${shadow.mergeShadow}, merged ${shadow.mergeMerged}, would-add hits ${shadow.mergeWouldAddHits}` };
}

/**
 * NX: Anda operations budget by name. The error+degraded share of all recorded terminal operations
 * must be at or below ANDA_ERROR_BUDGET_MAX; NOT_APPLICABLE when no operations reading exists or none
 * has been recorded — an unrecorded budget is never a pass.
 */
function andaOperationsBudgetCheck(facts: FabricFacts): FabricCheck {
	const id = "anda-operations-budget";
	const operations = facts.anda.operations;
	if (operations === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no anda operations reading" };
	const total = Object.values(operations).reduce((sum, count) => sum + (Number.isFinite(count) && count > 0 ? count : 0), 0);
	if (total === 0) return { id, status: "NOT_APPLICABLE", evidence: "no anda operations recorded" };
	const errors = (operations.error ?? 0) + (operations.degraded ?? 0);
	const rate = errors / total;
	if (rate > ANDA_ERROR_BUDGET_MAX) return { id, status: "FAIL", evidence: `anda error+degraded ${errors}/${total} (${rate.toFixed(3)}) over budget ${ANDA_ERROR_BUDGET_MAX}` };
	return { id, status: "PASS", evidence: `anda error+degraded ${errors}/${total} (${rate.toFixed(3)}) within budget ${ANDA_ERROR_BUDGET_MAX}` };
}

/** E22: the ingest-lag budget — the same window as greptime.ts's INGEST_LAG_MS hour-closure constant, restated here so this builder stays pure. */
const INGEST_LAG_CHECK_MS = 300_000;

/**
 * E22: the ledger's ingest lag by name. PASS when the p95 lag over the newest
 * ingest records is within INGEST_LAG_CHECK_MS; FAIL past it; NOT_APPLICABLE
 * when no reading exists, the sample is empty, or the p95 is unread.
 */
function ingestLagCheck(facts: FabricFacts): FabricCheck {
	const id = "greptime-ingest-lag";
	const lag = facts.ingestLag;
	if (lag === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no ingest-lag reading" };
	if (lag.sample === 0) return { id, status: "NOT_APPLICABLE", evidence: "no ingest records sampled" };
	if (lag.p95Ms === null) return { id, status: "NOT_APPLICABLE", evidence: "ingest-lag p95 unread" };
	if (lag.p95Ms > INGEST_LAG_CHECK_MS) return { id, status: "FAIL", evidence: `ingest lag p95 ${lag.p95Ms}ms over ${INGEST_LAG_CHECK_MS}ms (sample ${lag.sample})` };
	return { id, status: "PASS", evidence: `ingest lag p95 ${lag.p95Ms}ms within ${INGEST_LAG_CHECK_MS}ms (sample ${lag.sample})` };
}

/**
 * E28: swarm lease heartbeat drift by name. A live lease whose holder has
 * not beat for two TTLs looks alive but the holder may be gone (FAIL);
 * zero such holds passes; no reading is not applicable. Work-idle stays
 * coord_drift_scan's job.
 */
function leaseHeartbeatCheck(facts: FabricFacts): FabricCheck {
	const id = "swarm-lease-heartbeat";
	const drift = facts.leaseDrift;
	if (drift === undefined) return { id, status: "NOT_APPLICABLE", evidence: "no lease-drift reading" };
	if (drift.staleHeartbeat > 0) return { id, status: "FAIL", evidence: `${drift.staleHeartbeat} live lease(s) without heartbeat for 2 TTLs` };
	return { id, status: "PASS", evidence: "no live lease without heartbeat for 2 TTLs" };
}

/**
 * D19: TEI standby parity canary. With both embedding planes configured,
 * their model and dimension must agree or fall-over would mix vector
 * spaces. One configured plane (or no economics reading) is not applicable.
 */
function teiPlaneParityCheck(facts: FabricFacts): FabricCheck {
	const id = "tei-plane-parity";
	const planes = (facts.embedding?.planes ?? []).filter((plane) => plane.configured);
	if (planes.length < 2) return { id, status: "NOT_APPLICABLE", evidence: "fewer than two configured embedding planes" };
	const rendered = planes.map((plane) => `${plane.plane}:${plane.model ?? "unknown"}/${plane.dim ?? "unknown"}`).join(", ");
	const first = planes[0];
	const agrees = first !== undefined && planes.every((plane) => plane.model === first.model && plane.dim === first.dim);
	if (!agrees) return { id, status: "FAIL", evidence: `plane model/dim mismatch: ${rendered}` };
	return { id, status: "PASS", evidence: `planes agree: ${rendered}` };
}

/** The endpoint policy is enforce, so a direct endpoint refuses boot rather than being reported. */
function endpointPolicyCheck(facts: FabricFacts): FabricCheck {
	const id = "db-endpoint-policy-enforce";
	if (configuredEndpointClasses(facts).length === 0) {
		return { id, status: "NOT_APPLICABLE", evidence: "no data-plane endpoint is configured" };
	}
	if (facts.endpointPolicy === "enforce") {
		return { id, status: "PASS", evidence: "policy enforce: a direct endpoint refuses boot" };
	}
	return { id, status: "FAIL", evidence: "policy warn: a direct endpoint is reported at boot and still runs" };
}

/**
 * The embedding service's endpoint is loopback or an allowed proxy (phase 64). The text sent to it is document content, so a
 * TEI URL that reaches the public network is a FAIL under either policy; an unset one is not applicable, never a pass.
 */
function teiEndpointCheck(facts: FabricFacts): FabricCheck {
	const id = "tei-endpoint-private";
	const endpointClass = facts.tei.endpointClass;
	if (endpointClass === null) return { id, status: "NOT_APPLICABLE", evidence: "TEI is not configured" };
	if (endpointClass === "direct") {
		return { id, status: "FAIL", evidence: `direct endpoint under policy ${facts.endpointPolicy}: tei is neither loopback nor in the proxy allow list` };
	}
	return { id, status: "PASS", evidence: `tei endpoint is ${endpointClass}` };
}


/**
 * H52: the model `/info` last named must agree with the expected model (the pin, or the one learned from an embed).
 * With nothing observed, nothing expected, or no pin to drift from (source `none`/`observed`), the check is not applicable.
 */
function teiModelDriftCheck(facts: FabricFacts): FabricCheck {
	const id = "tei-model-drift";
	const { model, observedModel, modelSource } = facts.tei;
	if (observedModel === null) return { id, status: "NOT_APPLICABLE", evidence: "no model named by /info yet" };
	if (model === null) return { id, status: "NOT_APPLICABLE", evidence: "no expected model to compare /info against" };
	if (modelSource === "none" || modelSource === "observed") return { id, status: "NOT_APPLICABLE", evidence: `model source is ${modelSource}: nothing pinned to drift from` };
	if (observedModel !== model) return { id, status: "FAIL", evidence: `expected model ${model} but /info named ${observedModel}` };
	return { id, status: "PASS", evidence: `model ${model} agrees with /info` };
}
/**
 * The Anda nexus's endpoint is loopback or an allowed proxy. The text sent to it is document content, so an Anda URL that
 * reaches the public network is a FAIL under either policy; an unset one is not applicable, never a pass.
 */
function andaEndpointCheck(facts: FabricFacts): FabricCheck {
	const id = "anda-endpoint-private";
	const endpointClass = facts.anda.endpointClass;
	if (endpointClass === null) return { id, status: "NOT_APPLICABLE", evidence: "Anda is not configured" };
	if (endpointClass === "direct") {
		return { id, status: "FAIL", evidence: `direct endpoint under policy ${facts.endpointPolicy}: anda is neither loopback nor in the proxy allow list` };
	}
	return { id, status: "PASS", evidence: `anda endpoint is ${endpointClass}` };
}

/**
 * The Databend warehouse's endpoint is loopback or an allowed proxy. The text sent to it is warehouse
 * content, so a `DATABEND_URL` that reaches the public network is a FAIL under either policy; an unset
 * one is not applicable, never a pass.
 */
function databendEndpointCheck(facts: FabricFacts): FabricCheck {
	const id = "databend-endpoint-private";
	const endpointClass = facts.databend.endpointClass;
	if (endpointClass === null) return { id, status: "NOT_APPLICABLE", evidence: "Databend is not configured" };
	if (endpointClass === "direct" || endpointClass === "cloud-tls") {
		return { id, status: "FAIL", evidence: `${endpointClass} endpoint under policy ${facts.endpointPolicy}: databend is neither loopback nor in the proxy allow list` };
	}
	return { id, status: "PASS", evidence: `databend endpoint is ${endpointClass}` };
}

/** Every fabric tool is a read, so each must have an explicit fail-open audit decision. */
function auditCheck(): FabricCheck {
	const id = "audit-policy-fabric-tools";
	const notOpen = FABRIC_TOOLS.filter((tool) => auditMode(tool) !== "fail-open");
	if (notOpen.length > 0) return { id, status: "FAIL", evidence: `not fail-open: ${notOpen.join(", ")}` };
	return { id, status: "PASS", evidence: `${FABRIC_TOOLS.length} tool(s), all fail-open` };
}

/**
 * The report, as serialised, is unchanged by the redaction rules: no field carries a secret-shaped value. The TEI row's
 * model name may be one `/info` merely reported (`modelSource: "observed"`), which is remote text, so it is covered too.
 */
function secretFreeReportCheck(status: FabricStatus, suggestions: readonly FabricSuggestion[]): FabricCheck {
	const id = "report-redaction";
	const report = JSON.stringify({ resources: status.resources, suggestions });
	if (redact(report) !== report) return { id, status: "FAIL", evidence: "a report field matched a redaction rule" };
	return {
		id,
		status: "PASS",
		evidence: `${status.resources.length} resource row(s) and ${suggestions.length} suggestion(s) checked; none matched a redaction rule`,
	};
}

/** One resource's state: ok passes, degraded or unavailable fails, and unconfigured is not applicable. */
function resourceCheck(row: FabricResourceStatus): FabricCheck {
	const id = `resource-state.${row.resource}`;
	if (row.state === "unconfigured") {
		return { id, status: "NOT_APPLICABLE", evidence: "not configured; reported as not applicable, never as a pass" };
	}
	if (row.state === "ok") return { id, status: "PASS", evidence: `state ok; endpoint class ${row.endpointClass}` };
	return { id, status: "FAIL", evidence: `state ${row.state}; source: ${row.source}` };
}
