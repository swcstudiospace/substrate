import { describe, expect, test } from "bun:test";
import { healthyFacts, healthyServices } from "./fixtures.ts";
import { buildFabricSuggestions, CACHE_MIN_READS } from "./optimize.ts";
import { buildFabricStatus } from "./status.ts";
import type { FabricFacts, ServiceName } from "./types.ts";

function suggest(facts: FabricFacts) {
	return buildFabricSuggestions(buildFabricStatus(facts), facts);
}

function ids(facts: FabricFacts): string[] {
	return suggest(facts).map((suggestion) => suggestion.id);
}

function withService(name: ServiceName, patch: Partial<FabricFacts["services"][ServiceName]>): FabricFacts {
	const services = healthyServices();
	services[name] = { ...services[name], ...patch };
	return healthyFacts({ services });
}

function absentFacts(): FabricFacts {
	const absent = { configured: false, held: false, answered: null, breaker: "off" as const, degraded: false, source: "config" };
	return healthyFacts({
		endpoints: {},
		services: {
			dragonfly: absent,
			"timescaledb-index": absent,
			greptime: absent,
			lightrag: absent,
			hindsight: absent,
			anda: absent,
			tei: absent,
		},
		tei: { endpointClass: null, model: null, modelSource: "none", dimension: null, latencyMs: null },
		anda: { endpointClass: null, version: null, latencyMs: null, lifecycle: "unconfigured" },
		eventBusEnabled: null,
		railway: { status: "unconfigured", projectedMonthlyUsd: null, budgetUsd: null },
	});
}

describe("buildFabricSuggestions", () => {
	test("a healthy fabric emits no suggestion", () => {
		expect(suggest(healthyFacts())).toEqual([]);
	});

	test("a breached corpus objective is one attention suggestion that names the breach, and a corpus within its objectives or switched off says nothing", () => {
		const breached = healthyFacts({ corpus: { ...healthyFacts().corpus, readings: { freshnessS: 999_999, recall5: 0.9, ingestDocsPerS: 1 } } });
		expect(suggest(breached)).toEqual([
			{
				id: "corpus-slo",
				resource: "corpus",
				action: expect.stringContaining("docs-rag-operations"),
				evidence: "state degraded; source: corpus.slo: breached freshness",
				severity: "attention",
			},
		]);
		expect(ids(healthyFacts())).toEqual([]);
		expect(ids(healthyFacts({ corpus: { ...breached.corpus, enabled: false } }))).toEqual([]);
	});

	test("nothing configured emits nothing, because no rule has evidence", () => {
		expect(suggest(absentFacts())).toEqual([]);
	});

	test("the same facts give the same suggestions in the same order", () => {
		const facts = healthyFacts({
			endpoints: { greptime: "direct", postgres: "direct", dragonfly: "proxy" },
			eventBusEnabled: false,
			railway: { status: "over-budget", projectedMonthlyUsd: 80, budgetUsd: 50 },
		});
		expect(suggest(facts)).toEqual(suggest(facts));
	});

	test("order is attention before info, then report order of the resource, then id", () => {
		const facts = healthyFacts({
			endpoints: { greptime: "direct", postgres: "direct", dragonfly: "loopback" },
			eventBusEnabled: false,
			railway: { status: "over-budget", projectedMonthlyUsd: 80, budgetUsd: 50 },
		});
		expect(ids(facts)).toEqual([
			"endpoint-direct.timescaledb-index",
			"endpoint-direct.greptime",
			"railway-over-budget",
			"pubsub-hints-off",
		]);
	});

	test("a direct endpoint is named by its resource and is an attention item", () => {
		const suggestions = suggest(healthyFacts({ endpoints: { greptime: "direct", postgres: "loopback", dragonfly: "loopback" } }));
		expect(suggestions).toHaveLength(1);
		expect(suggestions[0]).toMatchObject({ id: "endpoint-direct.greptime", resource: "greptime", severity: "attention" });
	});

	test("the enforce suggestion fires under warn when every endpoint is private, and not when one is direct", () => {
		const warnPrivate = healthyFacts({ endpointPolicy: "warn", endpoints: { greptime: "proxy", postgres: "loopback" } });
		expect(ids(warnPrivate)).toContain("endpoint-policy-warn");
		const warnDirect = healthyFacts({ endpointPolicy: "warn", endpoints: { greptime: "direct" } });
		expect(ids(warnDirect)).not.toContain("endpoint-policy-warn");
		expect(ids(healthyFacts({ endpointPolicy: "enforce", endpoints: { greptime: "proxy" } }))).not.toContain("endpoint-policy-warn");
	});

	test("an unavailable resource is named with the source of its reading", () => {
		const found = suggest(withService("lightrag", { answered: false, source: "health().planes.lightrag" })).find(
			(suggestion) => suggestion.id === "unavailable.lightrag",
		);
		expect(found).toMatchObject({ resource: "lightrag", severity: "attention" });
		expect(found?.evidence).toBe("state unavailable; source: health().planes.lightrag");
	});

	test("an unavailable LightRAG is named like any resource, and an unconfigured one yields nothing", () => {
		const found = suggest(withService("lightrag", { answered: false, source: "health().planes.lightrag" })).find(
			(suggestion) => suggestion.id === "unavailable.lightrag",
		);
		expect(found).toMatchObject({ resource: "lightrag", severity: "attention" });
		expect(found?.evidence).toBe("state unavailable; source: health().planes.lightrag");
		expect(suggest(withService("lightrag", { configured: false, answered: null, breaker: "off" })).map((suggestion) => suggestion.id)).not.toContain(
			"unavailable.lightrag",
		);
	});

	test("an open Hindsight breaker with queued retains still yields the backlog, with its count and oldest age", () => {
		const facts = healthyFacts({
			services: { ...healthyServices(), hindsight: { ...healthyServices().hindsight, breaker: "open", answered: false } },
			outbox: { parked: 3, oldestAt: "2026-10-20T23:00:00.000Z" },
		});
		expect(buildFabricStatus(facts).resources.find((row) => row.resource === "hindsight")?.state).toBe("unavailable");
		const found = suggest(facts).find((suggestion) => suggestion.id === "hindsight-outbox-backlog");
		expect(found).toMatchObject({ resource: "hindsight", severity: "attention" });
		expect(found?.evidence).toBe("3 retain(s) queued in the outbox; oldest 3600 s old, parked since 2026-10-20T23:00:00.000Z");
	});

	test("the backlog is reported whatever the Hindsight breaker says, while retains are queued", () => {
		for (const breaker of ["closed", "half-open", "open"] as const) {
			const facts = withService("hindsight", { breaker, answered: breaker === "closed" });
			expect({ breaker, found: ids({ ...facts, outbox: { parked: 1, oldestAt: null } }) }).toEqual({
				breaker,
				found: expect.arrayContaining(["hindsight-outbox-backlog"]),
			});
		}
	});

	test("the backlog is silent with nothing queued, and when Hindsight is not configured", () => {
		expect(ids(healthyFacts({ outbox: { parked: 0, oldestAt: null } }))).not.toContain("hindsight-outbox-backlog");
		const unconfigured = withService("hindsight", { configured: false, answered: null, breaker: "off" });
		expect(ids({ ...unconfigured, outbox: { parked: 3, oldestAt: null } })).not.toContain("hindsight-outbox-backlog");
	});

	test("a queued backlog with no known oldest time says the age is unknown", () => {
		const found = suggest(healthyFacts({ outbox: { parked: 2, oldestAt: null } })).find((suggestion) => suggestion.id === "hindsight-outbox-backlog");
		expect(found?.evidence).toBe("2 retain(s) queued in the outbox; oldest age unknown");
	});

	test("the cache hit-ratio suggestion needs enough reads and a low ratio", () => {
		const low = healthyFacts({ cache: { mode: "on", hits: 10, misses: CACHE_MIN_READS - 10, errors: 0, bypasses: 0 } });
		expect(suggest(low).find((suggestion) => suggestion.id === "cache-low-hit-ratio")?.evidence).toBe(
			`10 hit(s) and ${CACHE_MIN_READS - 10} miss(es); hit ratio 20%`,
		);

		const tooFew = healthyFacts({ cache: { mode: "on", hits: 10, misses: CACHE_MIN_READS - 11, errors: 0, bypasses: 0 } });
		expect(ids(tooFew)).not.toContain("cache-low-hit-ratio");

		const good = healthyFacts({ cache: { mode: "on", hits: 40, misses: 10, errors: 0, bypasses: 0 } });
		expect(ids(good)).not.toContain("cache-low-hit-ratio");
	});

	test("a degraded cache is named with its counters when they are known", () => {
		const degraded = healthyFacts({
			services: { ...healthyServices(), dragonfly: { ...healthyServices().dragonfly, degraded: true } },
			cache: { mode: "degraded", hits: 5, misses: 5, errors: 4, bypasses: 2 },
		});
		const found = suggest(degraded).find((suggestion) => suggestion.id === "cache-degraded");
		expect(found?.evidence).toBe("state degraded; cache mode degraded; 4 error(s), 2 bypass(es)");
	});

	test("the wake-up bus suggestion fires only when the cache answers and the bus is off", () => {
		expect(ids(healthyFacts({ eventBusEnabled: false }))).toContain("pubsub-hints-off");
		expect(ids(healthyFacts({ eventBusEnabled: true }))).not.toContain("pubsub-hints-off");
		const cacheDown = withService("dragonfly", { answered: false });
		expect(ids({ ...cacheDown, eventBusEnabled: false })).not.toContain("pubsub-hints-off");
	});

	test("an over-budget projection is named with both figures", () => {
		const over = healthyFacts({ railway: { status: "over-budget", projectedMonthlyUsd: 62.5, budgetUsd: 50 } });
		expect(suggest(over).find((suggestion) => suggestion.id === "railway-over-budget")?.evidence).toBe(
			"projected 62.50 USD a month against a budget of 50.00 USD",
		);
	});

	test("an unknown cost read is silent, and an unpriced cost line is an info suggestion", () => {
		expect(ids(healthyFacts({ railway: { status: "unknown", projectedMonthlyUsd: null, budgetUsd: null } }))).toEqual([]);
		const unpriced = healthyFacts({ railway: { status: "unpriced", projectedMonthlyUsd: null, budgetUsd: 50 } });
		expect(suggest(unpriced)).toEqual([expect.objectContaining({ id: "railway-unpriced", resource: "railway", severity: "info" })]);
	});

describe("A2: TEI economics suggestions", () => {
	const econ = (over: Partial<{ plane: "local" | "tailnet"; scarce: boolean; served: number; failures: number; attempts: number; servedShare: number | null; costBasis: string }>) => ({
		plane: "tailnet" as const, configured: true, state: "up" as const, servedShare: 0.25, served: 10, attempts: 12, failures: 0,
		latencyP95Ms: 300, costBasis: "operator machine (Mac mini), electricity, desktop contention", scarce: true, ...over,
	});

	test("a scarce plane carrying served load yields one info suggestion with evidence", () => {
		const facts = healthyFacts({ embedding: { planes: [], economics: [econ({})] } });
		const found = suggest(facts).find((s) => s.id === "tei-scarce-tailnet");
		expect(found?.resource).toBe("tei");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toContain("served 10");
		expect(found?.evidence).toContain("0.25");
	});

	test("plane failures yield an attention suggestion; clean and absent economics stay silent", () => {
		const failing = healthyFacts({ embedding: { planes: [], economics: [econ({ plane: "local", scarce: false, failures: 2, attempts: 32 })] } });
		expect(suggest(failing).find((s) => s.id === "tei-failures-local")?.severity).toBe("attention");
		expect(ids(healthyFacts({ embedding: { planes: [], economics: [econ({ scarce: true, served: 0 })] } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});
});

describe("C13: event DLQ depth suggestion", () => {
	test("parked records yield one attention suggestion; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ deadLetterDepth: 3 })).find((s) => s.id === "event-dlq-parked");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("3 record(s) parked");
		expect(ids(healthyFacts({ deadLetterDepth: 0 }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("C11: anchor coverage suggestion", () => {
	test("uncovered eligible hours yield one attention suggestion naming count and lag", () => {
		const found = suggest(healthyFacts({ anchor: { lagHours: 5, uncovered: 3, more: false } })).find((s) => s.id === "anchor-uncovered");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("3 uncovered hour(s); lag 5h");
		expect(ids(healthyFacts({ anchor: { lagHours: 1, uncovered: 0, more: false } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("D15: expired lease holds suggestion", () => {
	test("stale holds yield one attention suggestion; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ leaseHealth: { expiredHeld: 4 } })).find((s) => s.id === "lease-expired-held");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("4 expired lease(s) still held");
		expect(ids(healthyFacts({ leaseHealth: { expiredHeld: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("D20: anda mirror dead-letter suggestion", () => {
	test("dead-lettered mirrors yield one attention suggestion naming provisioning; clean/absent silent", () => {
		const found = suggest(healthyFacts({ andaMirror: { deadLettered: 2 } })).find((s) => s.id === "anda-mirror-dead-lettered");
		expect(found?.resource).toBe("anda");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("2 mirror(s) dead-lettered");
		expect(found?.action).toContain("tools/anda-provision");
		expect(ids(healthyFacts({ andaMirror: { deadLettered: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("E21: anchor cadence lag suggestion", () => {
	test("lag beyond the steady hour yields one attention suggestion; steady/unknown/absent stays silent", () => {
		const found = suggest(healthyFacts({ anchor: { lagHours: 4, uncovered: 0, more: false } })).find((s) => s.id === "anchor-cadence-lag");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("4 hour(s) since newest anchored hour");
		expect(found?.action).toContain("anchor-run");
		expect(ids(healthyFacts({ anchor: { lagHours: 1, uncovered: 0, more: false } }))).toEqual([]);
		expect(ids(healthyFacts({ anchor: { lagHours: 2, uncovered: 0, more: false } }))).toEqual([]);
		expect(ids(healthyFacts({ anchor: { lagHours: null, uncovered: 0, more: false } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("E29: anchor coverage truncation suggestion", () => {
	test("a truncated uncovered-hour list yields one info suggestion; untruncated/absent stays silent", () => {
		const found = suggest(healthyFacts({ anchor: { lagHours: 1, uncovered: 0, more: true } })).find((s) => s.id === "anchor-coverage-truncated");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("uncovered-hour list truncated");
		expect(found?.action).toContain("coord_drift_scan");
		expect(ids(healthyFacts({ anchor: { lagHours: 1, uncovered: 0, more: false } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("E27: realm lease hints suggestion", () => {
	test("expired hints yield one attention suggestion naming realm renewal; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ realmLeases: { held: 3, expired: 2 } })).find((s) => s.id === "realm-lease-expired");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("2 realm lease hint(s) expired");
		expect(found?.action).toContain("realm daemon");
		expect(ids(healthyFacts({ realmLeases: { held: 3, expired: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("E23: cache hit-rate suggestion", () => {
	test("a sub-half hit rate over a real sample fires with the rate and read count", () => {
		const found = suggest(healthyFacts({ cache: { mode: "on", hits: 50, misses: 150, errors: 0, bypasses: 0 } })).find(
			(s) => s.id === "cache-hit-rate-low",
		);
		expect(found?.resource).toBe("dragonfly");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("25% hit rate over 200 reads");
		expect(found?.action).toContain("TTL");
		expect(found?.action).toContain("cache-aside");
	});

	test("the sample floor is inclusive: exactly 100 reads with a low rate fires", () => {
		const found = suggest(healthyFacts({ cache: { mode: "on", hits: 40, misses: 60, errors: 0, bypasses: 0 } })).find(
			(s) => s.id === "cache-hit-rate-low",
		);
		expect(found?.evidence).toBe("40% hit rate over 100 reads");
	});

	test("a healthy rate, a small sample, and a cache not on stay silent", () => {
		expect(ids(healthyFacts({ cache: { mode: "on", hits: 150, misses: 50, errors: 0, bypasses: 0 } }))).not.toContain("cache-hit-rate-low");
		expect(ids(healthyFacts({ cache: { mode: "on", hits: 40, misses: 59, errors: 0, bypasses: 0 } }))).not.toContain("cache-hit-rate-low");
		expect(ids(healthyFacts({ cache: { mode: "off", hits: 50, misses: 150, errors: 0, bypasses: 0 } }))).not.toContain("cache-hit-rate-low");
		expect(ids(healthyFacts({ cache: { mode: "degraded", hits: 50, misses: 150, errors: 0, bypasses: 0 } }))).not.toContain("cache-hit-rate-low");
		expect(ids(healthyFacts({ cache: null }))).not.toContain("cache-hit-rate-low");
	});
});

describe("E25: lightrag recall provenance suggestions", () => {
	test("chunks with no document_id yield one attention suggestion naming ingest metadata", () => {
		const found = suggest(healthyFacts({ recallProvenance: { chunks: 6, withDocumentId: 0, withSourceUrl: 2, entities: 3, relations: 2 } })).find(
			(s) => s.id === "lightrag-provenance-thin",
		);
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("6 chunks, none with document_id");
		expect(found?.action).toContain("source_url");
		expect(found?.action).toContain("document_id");
	});

	test("the thin-provenance floor is inclusive at 5 chunks; 4 chunks, one document_id, and absent stay silent", () => {
		expect(ids(healthyFacts({ recallProvenance: { chunks: 5, withDocumentId: 0, withSourceUrl: 0, entities: 1, relations: 1 } }))).toContain("lightrag-provenance-thin");
		expect(ids(healthyFacts({ recallProvenance: { chunks: 4, withDocumentId: 0, withSourceUrl: 0, entities: 1, relations: 1 } }))).not.toContain("lightrag-provenance-thin");
		expect(ids(healthyFacts({ recallProvenance: { chunks: 6, withDocumentId: 1, withSourceUrl: 1, entities: 1, relations: 1 } }))).not.toContain("lightrag-provenance-thin");
		expect(ids(healthyFacts())).not.toContain("lightrag-provenance-thin");
	});

	test("an empty graph over a real chunk sample yields one info suggestion naming the hybrid graph ingest", () => {
		const found = suggest(healthyFacts({ recallProvenance: { chunks: 5, withDocumentId: 5, withSourceUrl: 5, entities: 0, relations: 0 } })).find(
			(s) => s.id === "lightrag-graph-empty",
		);
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("graph detail empty over 5 chunks");
		expect(found?.action).toContain("hybrid graph ingest");
	});

	test("the empty-graph rule stays silent below 5 chunks, with any graph detail, and when absent", () => {
		expect(ids(healthyFacts({ recallProvenance: { chunks: 4, withDocumentId: 4, withSourceUrl: 4, entities: 0, relations: 0 } }))).not.toContain("lightrag-graph-empty");
		expect(ids(healthyFacts({ recallProvenance: { chunks: 6, withDocumentId: 6, withSourceUrl: 6, entities: 1, relations: 0 } }))).not.toContain("lightrag-graph-empty");
		expect(ids(healthyFacts({ recallProvenance: { chunks: 6, withDocumentId: 6, withSourceUrl: 6, entities: 0, relations: 1 } }))).not.toContain("lightrag-graph-empty");
		expect(ids(healthyFacts())).not.toContain("lightrag-graph-empty");
	});
});
