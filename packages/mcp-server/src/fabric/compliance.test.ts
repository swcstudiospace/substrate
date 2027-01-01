import { describe, expect, test } from "bun:test";
import { CHECKED_AT, healthyFacts, unconfiguredFacts } from "./fixtures.ts";
import { buildFabricCompliance } from "./compliance.ts";
import { buildFabricSuggestions } from "./optimize.ts";
import { buildFabricStatus } from "./status.ts";
import type { FabricCheck, FabricFacts, FabricSuggestion } from "./types.ts";

function report(facts: FabricFacts, suggestions?: FabricSuggestion[]) {
	const status = buildFabricStatus(facts);
	return buildFabricCompliance({ facts, status, suggestions: suggestions ?? buildFabricSuggestions(status, facts) });
}

function check(facts: FabricFacts, id: string): FabricCheck {
	const found = report(facts).checks.find((candidate) => candidate.id === id);
	if (found === undefined) throw new Error(`no check ${id}`);
	return found;
}

describe("buildFabricCompliance", () => {
	test("enforce with a direct endpoint outside the allow list fails the private-endpoint check and names the plane", () => {
		const facts = healthyFacts({ endpointPolicy: "enforce", endpoints: { greptime: "direct", postgres: "loopback" } });
		const found = check(facts, "db-endpoints-private");
		expect(found.status).toBe("FAIL");
		expect(found.evidence).toBe("direct endpoint(s) under policy enforce: greptime");
		expect(check(facts, "db-endpoint-policy-enforce").status).toBe("PASS");
	});

	test("all endpoints behind a loopback or proxy passes the private-endpoint check", () => {
		const facts = healthyFacts({ endpoints: { greptime: "proxy", postgres: "loopback", dragonfly: "loopback" } });
		expect(check(facts, "db-endpoints-private")).toMatchObject({ status: "PASS", evidence: "3 configured endpoint(s), all loopback or proxy" });
	});

	test("warn fails the enforce check while the endpoints are private", () => {
		const facts = healthyFacts({ endpointPolicy: "warn", endpoints: { greptime: "proxy" } });
		expect(check(facts, "db-endpoint-policy-enforce").status).toBe("FAIL");
		expect(check(facts, "db-endpoints-private").status).toBe("PASS");
	});

	test("with no data-plane endpoint configured, both endpoint checks are not applicable", () => {
		const facts = healthyFacts({ endpoints: {} });
		expect(check(facts, "db-endpoints-private").status).toBe("NOT_APPLICABLE");
		expect(check(facts, "db-endpoint-policy-enforce").status).toBe("NOT_APPLICABLE");
	});

	test("a TEI URL that is neither loopback nor an allowed proxy fails the TEI endpoint check; loopback and proxy pass; unset is not applicable", () => {
		const direct = check(healthyFacts({ tei: { endpointClass: "direct", model: "m", observedModel: null, modelSource: "pinned", dimension: 3, latencyMs: 1 } }), "tei-endpoint-private");
		expect(direct.status).toBe("FAIL");
		expect(direct.evidence).not.toContain("http");
		expect(check(healthyFacts(), "tei-endpoint-private")).toMatchObject({ status: "PASS", evidence: "tei endpoint is loopback" });
		const proxied = healthyFacts({ tei: { endpointClass: "proxy", model: "m", observedModel: null, modelSource: "pinned", dimension: 3, latencyMs: 1 } });
		expect(check(proxied, "tei-endpoint-private").status).toBe("PASS");
		expect(check(unconfiguredFacts(), "tei-endpoint-private").status).toBe("NOT_APPLICABLE");
	});

	test("a Databend URL that is neither loopback nor an allowed proxy fails the warehouse endpoint check; loopback and proxy pass; unset is not applicable", () => {
		const direct = check(healthyFacts({ databend: { endpointClass: "direct", version: "v", database: "substrate_warehouse", latencyMs: 1 } }), "databend-endpoint-private");
		expect(direct.status).toBe("FAIL");
		expect(direct.evidence).not.toContain("http");
		const hosted = check(healthyFacts({ databend: { endpointClass: "cloud-tls", version: "v", database: "substrate_warehouse", latencyMs: 1 } }), "databend-endpoint-private");
		expect(hosted.status).toBe("FAIL");
		expect(hosted.evidence).not.toContain("http");
		expect(check(healthyFacts(), "databend-endpoint-private")).toMatchObject({ status: "PASS", evidence: "databend endpoint is loopback" });
		const proxied = healthyFacts({ databend: { endpointClass: "proxy", version: null, database: "substrate_warehouse", latencyMs: null } });
		expect(check(proxied, "databend-endpoint-private").status).toBe("PASS");
		expect(check(unconfiguredFacts(), "databend-endpoint-private").status).toBe("NOT_APPLICABLE");
	});

	test("an unconfigured resource is never a pass: every resource check is not applicable", () => {
		const { checks } = report(unconfiguredFacts());
		const resourceChecks = checks.filter((candidate) => candidate.id.startsWith("resource-state."));
		expect(resourceChecks).toHaveLength(10);
		for (const candidate of resourceChecks) expect(candidate.status).toBe("NOT_APPLICABLE");
	});

	test("a degraded or unavailable resource fails its check, and an ok one passes", () => {
		const facts = healthyFacts({
			services: { ...healthyFacts().services, lightrag: { configured: true, held: false, answered: false, breaker: "closed", degraded: false, source: "health().planes.lightrag" } },
		});
		expect(check(facts, "resource-state.lightrag")).toMatchObject({ status: "FAIL", evidence: "state unavailable; source: health().planes.lightrag" });
		expect(check(facts, "resource-state.greptime").status).toBe("PASS");
	});

	test("a LightRAG that does not answer fails its check, and an unconfigured one is not applicable", () => {
		const facts = healthyFacts({
			services: { ...healthyFacts().services, lightrag: { configured: true, held: false, answered: false, breaker: "closed", degraded: false, source: "health().planes.lightrag" } },
		});
		expect(check(facts, "resource-state.lightrag")).toMatchObject({ status: "FAIL", evidence: "state unavailable; source: health().planes.lightrag" });
		const absent = healthyFacts({
			services: { ...healthyFacts().services, lightrag: { configured: false, held: false, answered: null, breaker: "off", degraded: false, source: "health().planes.lightrag" } },
		});
		expect(check(absent, "resource-state.lightrag").status).toBe("NOT_APPLICABLE");
	});

	test("every fabric tool is fail-open in the audit, so the audit check passes", () => {
		expect(check(healthyFacts(), "audit-policy-fabric-tools")).toEqual({
			id: "audit-policy-fabric-tools",
			status: "PASS",
			evidence: "3 tool(s), all fail-open",
		});
	});

	test("a clean report passes the redaction check", () => {
		expect(check(healthyFacts(), "report-redaction").status).toBe("PASS");
	});

	test("a model only observed from /info is reported and passes the redaction check, and a secret-shaped one fails it", () => {
		const observed = healthyFacts({ tei: { endpointClass: "loopback", model: "seen-model", observedModel: "seen-model", modelSource: "observed", dimension: null, latencyMs: 9 } });
		expect(check(observed, "report-redaction").status).toBe("PASS");
		const leaky = healthyFacts({ tei: { endpointClass: "loopback", model: `sk-${"a".repeat(24)}`, observedModel: `sk-${"a".repeat(24)}`, modelSource: "observed", dimension: null, latencyMs: 9 } });
		expect(check(leaky, "report-redaction").status).toBe("FAIL");
	});

	test("a secret-shaped value in a report field fails the redaction check", () => {
		const facts = healthyFacts();
		const status = buildFabricStatus(facts);
		const leaky: FabricSuggestion = {
			id: "synthetic",
			resource: "greptime",
			action: "none",
			evidence: `key sk-${"a".repeat(24)}`,
			severity: "info",
		};
		const found = buildFabricCompliance({ facts, status, suggestions: [leaky] }).checks.find((candidate) => candidate.id === "report-redaction");
		expect(found?.status).toBe("FAIL");
	});

	test("the counts add up to the checks, and the report is dated by its facts", () => {
		const facts = healthyFacts();
		const compliance = report(facts);
		const total = compliance.counts.PASS + compliance.counts.FAIL + compliance.counts.NOT_APPLICABLE;
		expect(total).toBe(compliance.checks.length);
		expect(compliance.checkedAt).toBe(facts.checkedAt);
	});

describe("A5: corpus freshness check", () => {
	const withCorpus = (patch: Partial<FabricFacts["corpus"]>) => healthyFacts({ corpus: { ...healthyFacts().corpus, ...patch } });

	test("within threshold passes, past threshold fails, disabled or unread is not applicable", () => {
		expect(check(withCorpus({ readings: { freshnessS: 100, recall5: 0.9, ingestDocsPerS: 1 } }), "corpus-freshness")).toMatchObject({ status: "PASS" });
		const stale = check(withCorpus({ readings: { freshnessS: 999_999, recall5: 0.9, ingestDocsPerS: 1 } }), "corpus-freshness");
		expect(stale.status).toBe("FAIL");
		expect(stale.evidence).toContain("exceeds threshold");
		expect(check(withCorpus({ enabled: false }), "corpus-freshness").status).toBe("NOT_APPLICABLE");
		expect(check(withCorpus({ readings: { freshnessS: null, recall5: null, ingestDocsPerS: null }, unread: "timeout" }), "corpus-freshness")).toMatchObject({ status: "NOT_APPLICABLE", evidence: expect.stringContaining("timeout") });
	});
});
});

describe("B9: memory-expiry coherence check", () => {
	test("enforce with expired lines served fails; report passes with count; absent is not applicable", () => {
		expect(check(healthyFacts({ memoryExpiry: { mode: "enforce", expiredServedInLastBrief: 2 } }), "memory-expiry-coherence")).toMatchObject({ status: "FAIL" });
		expect(check(healthyFacts({ memoryExpiry: { mode: "report", expiredServedInLastBrief: 2 } }), "memory-expiry-coherence")).toMatchObject({ status: "PASS", evidence: expect.stringContaining("2 expired-tagged") });
		expect(check(healthyFacts({ memoryExpiry: { mode: "enforce", expiredServedInLastBrief: 0 } }), "memory-expiry-coherence").status).toBe("PASS");
		expect(check(healthyFacts(), "memory-expiry-coherence").status).toBe("NOT_APPLICABLE");
	});
});

describe("C14: state-reflect freshness check", () => {
	test("stale fails, fresh passes, no reading is not applicable", () => {
		expect(check(healthyFacts({ stateReflect: { lagSeconds: 900, stale: true } }), "state-reflect-freshness")).toMatchObject({ status: "FAIL" });
		expect(check(healthyFacts({ stateReflect: { lagSeconds: 12, stale: false } }), "state-reflect-freshness")).toMatchObject({ status: "PASS", evidence: expect.stringContaining("12s") });
		expect(check(healthyFacts({ stateReflect: { lagSeconds: null, stale: false } }), "state-reflect-freshness").status).toBe("NOT_APPLICABLE");
		expect(check(healthyFacts(), "state-reflect-freshness").status).toBe("NOT_APPLICABLE");
	});
});

describe("D2: warehouse freshness check", () => {
	test("within the bound passes (on it too), past it fails naming lag and bound, absent or unread is never a pass", () => {
		expect(check(healthyFacts(), "warehouse-freshness")).toMatchObject({ status: "PASS", evidence: expect.stringContaining("60s") });
		expect(check(healthyFacts({ warehouse: { newestIngestedAt: "2026-10-20T00:00:00.000Z", lagSeconds: 86400, totalRows: 3, thresholdS: 86400, andaRecallWorst: null } }), "warehouse-freshness").status).toBe("PASS");
		const stale = check(healthyFacts({ warehouse: { newestIngestedAt: "2026-10-19T00:00:00.000Z", lagSeconds: 86401, totalRows: 3, thresholdS: 86400, andaRecallWorst: null } }), "warehouse-freshness");
		expect(stale.status).toBe("FAIL");
		expect(stale.evidence).toContain("86401s");
		expect(stale.evidence).toContain("86400s");
		const absentWarehouse = healthyFacts();
		delete absentWarehouse.warehouse;
		expect(check(absentWarehouse, "warehouse-freshness").status).toBe("NOT_APPLICABLE");
		expect(check(unconfiguredFacts(), "warehouse-freshness").status).toBe("NOT_APPLICABLE");
		expect(check(healthyFacts({ warehouse: { newestIngestedAt: null, lagSeconds: null, totalRows: 0, thresholdS: 86400, andaRecallWorst: null } }), "warehouse-freshness").status).toBe("NOT_APPLICABLE");
	});

	test("a non-default bound from the config view flips the same lag between pass and fail (D2)", () => {
		const lag = { newestIngestedAt: "2026-10-20T23:58:00.000Z", lagSeconds: 120, totalRows: 3, andaRecallWorst: null };
		expect(check(healthyFacts({ warehouse: { ...lag, thresholdS: 60 } }), "warehouse-freshness")).toMatchObject({ status: "FAIL", evidence: expect.stringContaining("threshold 60s") });
		expect(check(healthyFacts({ warehouse: { ...lag, thresholdS: 86400 } }), "warehouse-freshness").status).toBe("PASS");
	});
});

describe("F16: anda recall floor check", () => {
	const withWorst = (andaRecallWorst: number | null) =>
		healthyFacts({ warehouse: { newestIngestedAt: CHECKED_AT, lagSeconds: 60, totalRows: 3, thresholdS: 86400, andaRecallWorst } });

	test("at or above the floor passes, below it fails naming the reading and the floor", () => {
		expect(check(withWorst(0.5), "anda-recall-floor")).toMatchObject({ status: "PASS", evidence: expect.stringContaining("0.5") });
		expect(check(withWorst(0.9), "anda-recall-floor").status).toBe("PASS");
		const below = check(withWorst(0.42), "anda-recall-floor");
		expect(below.status).toBe("FAIL");
		expect(below.evidence).toContain("0.42");
		expect(below.evidence).toContain("floor 0.5");
	});

	test("no scored run, an absent warehouse reading or no warehouse at all is not applicable, never a pass", () => {
		expect(check(withWorst(null), "anda-recall-floor")).toMatchObject({ status: "NOT_APPLICABLE", evidence: expect.stringContaining("no scored") });
		const absentWarehouse = healthyFacts();
		delete absentWarehouse.warehouse;
		expect(check(absentWarehouse, "anda-recall-floor").status).toBe("NOT_APPLICABLE");
		expect(check(unconfiguredFacts(), "anda-recall-floor").status).toBe("NOT_APPLICABLE");
	});
});

describe("E22: greptime ingest-lag check", () => {
	test("a p95 within the budget passes, past it fails, and the evidence names the p95 and the sample", () => {
		const pass = check(healthyFacts({ ingestLag: { p95Ms: 1200, sample: 50 } }), "greptime-ingest-lag");
		expect(pass).toMatchObject({ status: "PASS" });
		expect(pass.evidence).toContain("1200ms");
		expect(pass.evidence).toContain("sample 50");
		expect(check(healthyFacts({ ingestLag: { p95Ms: 300_000, sample: 50 } }), "greptime-ingest-lag").status).toBe("PASS");
		const fail = check(healthyFacts({ ingestLag: { p95Ms: 300_001, sample: 50 } }), "greptime-ingest-lag");
		expect(fail.status).toBe("FAIL");
		expect(fail.evidence).toContain("300001ms");
		expect(fail.evidence).toContain("sample 50");
	});

	test("no reading, an empty sample or an unread p95 is not applicable, each naming why", () => {
		expect(check(healthyFacts(), "greptime-ingest-lag")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no ingest-lag reading" });
		expect(check(healthyFacts({ ingestLag: { p95Ms: null, sample: 0 } }), "greptime-ingest-lag")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no ingest records sampled" });
		expect(check(healthyFacts({ ingestLag: { p95Ms: null, sample: 5 } }), "greptime-ingest-lag")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "ingest-lag p95 unread" });
	});
});

describe("D19: TEI plane parity canary", () => {
	const plane = (name: "local" | "tailnet", over: Partial<{ model: string | null; dim: number | null; configured: boolean }> = {}) => ({
		plane: name, configured: true, state: "up" as const, reason: null, model: "m1", dim: 384, lastLatencyMs: 10,
		stats: { attempts: 0, served: 0, failures: 0, failuresByReason: {}, falloversServed: 0, latencyP50Ms: null, latencyP95Ms: null, interactiveP95Ms: null }, ...over,
	});

	test("agreeing planes pass, mismatched model or dim fails, single/absent is not applicable", () => {
		expect(check(healthyFacts({ embedding: { planes: [plane("local"), plane("tailnet")], economics: [] } }), "tei-plane-parity")).toMatchObject({ status: "PASS" });
		expect(check(healthyFacts({ embedding: { planes: [plane("local"), plane("tailnet", { model: "m2" })], economics: [] } }), "tei-plane-parity").status).toBe("FAIL");
		expect(check(healthyFacts({ embedding: { planes: [plane("local"), plane("tailnet", { dim: 768 })], economics: [] } }), "tei-plane-parity").status).toBe("FAIL");
		expect(check(healthyFacts({ embedding: { planes: [plane("local")], economics: [] } }), "tei-plane-parity").status).toBe("NOT_APPLICABLE");
		expect(check(healthyFacts(), "tei-plane-parity").status).toBe("NOT_APPLICABLE");
	});
});

describe("E28: swarm lease heartbeat check", () => {
	test("a stale-heartbeat hold fails and the evidence names the count; zero passes; no reading is not applicable", () => {
		const fail = check(healthyFacts({ leaseDrift: { staleHeartbeat: 3 } }), "swarm-lease-heartbeat");
		expect(fail).toMatchObject({ status: "FAIL", evidence: "3 live lease(s) without heartbeat for 2 TTLs" });
		expect(check(healthyFacts({ leaseDrift: { staleHeartbeat: 0 } }), "swarm-lease-heartbeat").status).toBe("PASS");
		expect(check(healthyFacts(), "swarm-lease-heartbeat")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no lease-drift reading" });
	});
});

describe("H52: TEI model drift check", () => {
	const withTei = (patch: Partial<FabricFacts["tei"]>) =>
		healthyFacts({ tei: { endpointClass: "loopback", model: "pinned-model", observedModel: "pinned-model", modelSource: "pinned", dimension: 384, latencyMs: 12, ...patch } });

	test("the observed model agreeing with the expected model passes, naming the model", () => {
		expect(check(withTei({}), "tei-model-drift")).toEqual({ id: "tei-model-drift", status: "PASS", evidence: "model pinned-model agrees with /info" });
	});

	test("a different model named by /info fails, naming expected against observed", () => {
		expect(check(withTei({ observedModel: "other-model" }), "tei-model-drift")).toEqual({ id: "tei-model-drift", status: "FAIL", evidence: "expected model pinned-model but /info named other-model" });
	});

	test("nothing observed, nothing expected, and no pin to drift from are each not applicable, naming why", () => {
		expect(check(withTei({ observedModel: null }), "tei-model-drift")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no model named by /info yet" });
		expect(check(withTei({ model: null }), "tei-model-drift")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no expected model to compare /info against" });
		expect(check(withTei({ modelSource: "none" }), "tei-model-drift").status).toBe("NOT_APPLICABLE");
		expect(check(withTei({ modelSource: "observed", observedModel: "elsewhere" }), "tei-model-drift").status).toBe("NOT_APPLICABLE");
	});
});

describe("NX: warehouse shadow parity check", () => {
	test("shadow activity passes naming the counts; no reading or zero shadow counts are not applicable", () => {
		expect(check(healthyFacts(), "warehouse-shadow-parity")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no warehouse shadow reading" });
		const zero = { briefShadow: 0, briefIncluded: 0, briefUnavailable: 0, mergeShadow: 0, mergeMerged: 0, mergeWouldAddHits: 0 };
		expect(check(healthyFacts({ warehouseShadow: zero }), "warehouse-shadow-parity").status).toBe("NOT_APPLICABLE");
		const active = { briefShadow: 3, briefIncluded: 1, briefUnavailable: 1, mergeShadow: 2, mergeMerged: 0, mergeWouldAddHits: 5 };
		expect(check(healthyFacts({ warehouseShadow: active }), "warehouse-shadow-parity")).toMatchObject({
			status: "PASS",
			evidence: "brief shadow 3, included 1, unavailable 1; merge shadow 2, merged 0, would-add hits 5",
		});
	});
});

describe("NX: anda operations budget check", () => {
	const withOps = (operations: { [state: string]: number } | undefined) =>
		healthyFacts({ anda: { endpointClass: null, version: null, latencyMs: null, lifecycle: "ready", ...(operations !== undefined ? { operations } : {}) } });

	test("within budget passes, over budget fails, and no reading or no operations is not applicable", () => {
		expect(check(withOps(undefined), "anda-operations-budget")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no anda operations reading" });
		expect(check(withOps({ success: 100, error: 0, degraded: 0 }), "anda-operations-budget")).toMatchObject({ status: "PASS", evidence: "anda error+degraded 0/100 (0.000) within budget 0.05" });
		expect(check(withOps({ success: 95, error: 5, degraded: 0 }), "anda-operations-budget").status).toBe("PASS");
		expect(check(withOps({ success: 90, error: 10, degraded: 0 }), "anda-operations-budget")).toMatchObject({ status: "FAIL", evidence: "anda error+degraded 10/100 (0.100) over budget 0.05" });
		expect(check(withOps({ success: 0, error: 0, degraded: 0 }), "anda-operations-budget")).toMatchObject({ status: "NOT_APPLICABLE", evidence: "no anda operations recorded" });
	});
});
