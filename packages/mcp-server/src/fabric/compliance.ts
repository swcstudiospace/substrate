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
		andaEndpointCheck(facts),
		auditCheck(),
		secretFreeReportCheck(status, suggestions),
		...status.resources.map(resourceCheck),
		corpusFreshnessCheck(facts),
		memoryExpiryCoherenceCheck(facts),
		stateReflectCheck(facts),
		teiPlaneParityCheck(facts),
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
	return { id, status: "PASS", evidence: `${planes.length} configured endpoint(s), all loopback or proxy` };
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
