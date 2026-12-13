import { describe, expect, test } from "bun:test";
import { healthyFacts, healthyServices } from "./fixtures.ts";
import { buildFabricSuggestions, CACHE_MIN_READS, GRAPH_HISTORY_SILENT_SECONDS, GREPTIME_PROBE_STALE_SECONDS, HINDSIGHT_BANK_WRITE_STALE_SECONDS, ROLLUP_STALE_SECONDS } from "./optimize.ts";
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
			databend: absent,
		},
		tei: { endpointClass: null, model: null, observedModel: null, modelSource: "none", dimension: null, latencyMs: null },
		anda: { endpointClass: null, version: null, latencyMs: null, lifecycle: "unconfigured" },
		databend: { endpointClass: null, version: null, database: "substrate_warehouse", latencyMs: null },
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

	test("a degraded warehouse is one attention suggestion that names its source", () => {
		expect(suggest(withService("databend", { breaker: "half-open" }))).toEqual([
			{
				id: "databend-degraded",
				resource: "databend",
				action: expect.stringContaining("breaker is half-open"),
				evidence: "state degraded; source: probe().databend",
				severity: "attention",
			},
		]);
	});

	test("a stale warehouse is one attention suggestion naming lag, bound and newest ingest (D2)", () => {
		const stale = healthyFacts({ warehouse: { newestIngestedAt: "2026-10-19T00:00:00.000Z", lagSeconds: 172_800, totalRows: 99, thresholdS: 86400, andaRecallWorst: null } });
		expect(suggest(stale)).toEqual([
			{
				id: "warehouse-stale",
				resource: "databend",
				action: expect.stringContaining("Re-run the warehouse sync"),
				evidence: "warehouse lag 172800s exceeds threshold 86400s; newest ingested_at 2026-10-19T00:00:00.000Z; 99 row(s)",
				severity: "attention",
			},
		]);
	});

	test("a fresh warehouse, a lag exactly on the bound, an unread lag and an absent warehouse fire nothing (D2)", () => {
		expect(ids(healthyFacts())).toEqual([]);
		expect(ids(healthyFacts({ warehouse: { newestIngestedAt: "2026-10-20T00:00:00.000Z", lagSeconds: 86400, totalRows: 1, thresholdS: 86400, andaRecallWorst: null } }))).toEqual([]);
		expect(ids(healthyFacts({ warehouse: { newestIngestedAt: null, lagSeconds: null, totalRows: 0, thresholdS: 86400, andaRecallWorst: null } }))).toEqual([]);
		const absentWarehouse = healthyFacts();
		delete absentWarehouse.warehouse;
		expect(ids(absentWarehouse)).toEqual([]);
	});

	test("a warehouse worst recall below the floor is one attention suggestion; at the floor fires nothing (F16)", () => {
		const dropped = healthyFacts({ warehouse: { newestIngestedAt: "2026-10-21T00:00:00.000Z", lagSeconds: 60, totalRows: 5, thresholdS: 86400, andaRecallWorst: 0.42 } });
		expect(suggest(dropped)).toEqual([
			{
				id: "warehouse-recall-drop",
				resource: "databend",
				action: expect.stringContaining("worst scored Anda recall@K in the warehouse is below the floor"),
				evidence: "warehouse andaRecallWorst 0.42 is below floor 0.5",
				severity: "attention",
			},
		]);
		expect(ids(healthyFacts({ warehouse: { newestIngestedAt: "2026-10-21T00:00:00.000Z", lagSeconds: 60, totalRows: 5, thresholdS: 86400, andaRecallWorst: 0.5 } }))).toEqual([]);
		expect(ids(healthyFacts({ warehouse: { newestIngestedAt: "2026-10-21T00:00:00.000Z", lagSeconds: 60, totalRows: 5, thresholdS: 86400, andaRecallWorst: null } }))).toEqual([]);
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

describe("G41-G44: event buffer and DLQ visibility suggestions", () => {
	test("parked events fire naming the depth and oldest age; unknown ages say unknown; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z" } })).find((s) => s.id === "event-buffer-parked");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("3 event(s) parked awaiting retry; oldest 3600 s old, parked since 2026-10-20T23:00:00.000Z");
		const unknown = suggest(healthyFacts({ eventBuffer: { pending: 2, oldestAt: null } })).find((s) => s.id === "event-buffer-parked");
		expect(unknown?.evidence).toBe("2 event(s) parked awaiting retry; oldest age unknown");
		const unparseable = suggest(healthyFacts({ eventBuffer: { pending: 2, oldestAt: "not-a-date" } })).find((s) => s.id === "event-buffer-parked");
		expect(unparseable?.evidence).toBe("2 event(s) parked awaiting retry; oldest age unknown");
		expect(ids(healthyFacts({ eventBuffer: { pending: 0, oldestAt: "2026-10-20T22:00:00.000Z" } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});

	test("an hour-old parked event escalates beyond the parked rule; exactly an hour old stays silent", () => {
		const found = suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T22:00:00.000Z" } })).find((s) => s.id === "event-buffer-stale");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("120 min oldest event parked");
		expect(found?.action).toContain("ledger recovery");
		expect(found?.action).toContain("replay");
		const exact = healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z" } });
		expect(suggest(exact).find((s) => s.id === "event-buffer-stale")).toBeUndefined();
		expect(suggest(exact).find((s) => s.id === "event-buffer-parked")).toBeDefined();
		expect(suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:30:00.000Z" } })).find((s) => s.id === "event-buffer-stale")).toBeUndefined();
		expect(suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "not-a-date" } })).find((s) => s.id === "event-buffer-stale")).toBeUndefined();
		expect(ids(healthyFacts({ eventBuffer: { pending: 0, oldestAt: "2026-10-20T22:00:00.000Z" } }))).toEqual([]);
	});

	test("evicted dead letters fire on the since-boot counter; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ deadLetterEvicted: 2 })).find((s) => s.id === "event-dlq-evicted");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("2 dead-letter record(s) evicted since boot (silent loss; replay what remains)");
		const bounded = suggest(healthyFacts({ deadLetterEvicted: 2, eventBuffer: { pending: 0, oldestAt: null, max: 10000 } })).find((s) => s.id === "event-dlq-evicted");
		expect(bounded?.evidence).toBe("2 dead-letter record(s) evicted at bound 10000 since boot (silent loss; replay what remains)");
		expect(ids(healthyFacts({ deadLetterEvicted: 0 }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});

	test("pending events in a memory-only buffer fire naming the durable path; durable, absent or empty stays silent", () => {
		const found = suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z", durable: false } })).find((s) => s.id === "event-buffer-nondurable");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("3 event(s) parked in a memory-only buffer (lost on restart)");
		expect(found?.action).toContain("SUBSTRATE_LEDGER_BUFFER_PATH");
		expect(suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z", durable: true } })).find((s) => s.id === "event-buffer-nondurable")).toBeUndefined();
		expect(suggest(healthyFacts({ eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z" } })).find((s) => s.id === "event-buffer-nondurable")).toBeUndefined();
		expect(ids(healthyFacts({ eventBuffer: { pending: 0, oldestAt: null, durable: false } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});

	test("parked doc-refresh failures fire naming doc-refresh replay; zero or absent stays silent", () => {
		const found = suggest(healthyFacts({ docRefreshDeadLetterDepth: 4 })).find((s) => s.id === "doc-refresh-dlq-parked");
		expect(found?.resource).toBe("corpus");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("4 doc-refresh failure(s) dead-lettered");
		expect(found?.action).toContain("doc-refresh replay");
		expect(ids(healthyFacts({ docRefreshDeadLetterDepth: 0 }))).toEqual([]);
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

describe("F31: rollup freshness suggestion", () => {
	test("a stale layer yields one attention suggestion naming the worst layer and the refresh job", () => {
		const found = suggest(healthyFacts({ rollupFreshness: { layers: [{ layer: "ledger", ageSeconds: 3600 }, { layer: "index", ageSeconds: 10800 }, { layer: "cache", ageSeconds: 60 }] } })).find(
			(s) => s.id === "rollup-stale",
		);
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("index rollup 180 min old");
		expect(found?.action).toContain("rollup refresh");
	});

	test("the staleness bound is strict: exactly two hours stays silent, one second past fires", () => {
		expect(ids(healthyFacts({ rollupFreshness: { layers: [{ layer: "ledger", ageSeconds: ROLLUP_STALE_SECONDS }] } }))).toEqual([]);
		expect(ids(healthyFacts({ rollupFreshness: { layers: [{ layer: "ledger", ageSeconds: ROLLUP_STALE_SECONDS + 1 }] } }))).toEqual(["rollup-stale"]);
	});

	test("empty layers and an absent reading stay silent", () => {
		expect(ids(healthyFacts({ rollupFreshness: { layers: [] } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F32: graph history silence suggestion", () => {
	test("a day without a lifecycle event while history exists yields one info suggestion naming the claim/heartbeat flow", () => {
		const found = suggest(healthyFacts({ historySpan: { rowsEstimate: 12, newestAgeSeconds: 90000 } })).find((s) => s.id === "graph-history-silent");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("25 h since newest graph_history row");
		expect(found?.action).toContain("claim/heartbeat");
	});

	test("the silence bound is strict: exactly a day stays silent, one second past fires", () => {
		expect(ids(healthyFacts({ historySpan: { rowsEstimate: 12, newestAgeSeconds: GRAPH_HISTORY_SILENT_SECONDS } }))).toEqual([]);
		expect(ids(healthyFacts({ historySpan: { rowsEstimate: 12, newestAgeSeconds: GRAPH_HISTORY_SILENT_SECONDS + 1 } }))).toEqual(["graph-history-silent"]);
	});

	test("no history, unknown fields and an absent reading stay silent", () => {
		expect(ids(healthyFacts({ historySpan: { rowsEstimate: 0, newestAgeSeconds: 90000 } }))).toEqual([]);
		expect(ids(healthyFacts({ historySpan: { rowsEstimate: null, newestAgeSeconds: 90000 } }))).toEqual([]);
		expect(ids(healthyFacts({ historySpan: { rowsEstimate: 12, newestAgeSeconds: null } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F35: Hindsight bank-failure suggestion", () => {
	test("failed bank operations yield one attention suggestion naming the backlog and the workers/control plane", () => {
		const found = suggest(healthyFacts({ hindsightOps: { failed: 4, pending: 7, banksWithFailures: 2, oldestLastWriteAgeSeconds: 3600 } })).find((s) => s.id === "hindsight-bank-failures");
		expect(found?.resource).toBe("hindsight");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("4 failed operation(s) across 2 bank(s), 7 pending");
		expect(found?.action).toContain("bank workers");
		expect(found?.action).toContain("control plane");
	});

	test("pending-only and absent readings stay silent", () => {
		expect(ids(healthyFacts({ hindsightOps: { failed: 0, pending: 9, banksWithFailures: 0, oldestLastWriteAgeSeconds: 3600 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H54: Hindsight bank-write-stale suggestion", () => {
	test("a present bank unwritten for over a day yields one info suggestion naming the retain path and bank workers", () => {
		const found = suggest(healthyFacts({ hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: 90000 } })).find((s) => s.id === "hindsight-bank-write-stale");
		expect(found?.resource).toBe("hindsight");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("oldest present bank last written 25 h ago");
		expect(found?.action).toContain("retain path");
		expect(found?.action).toContain("bank workers");
		expect(found?.action).toContain("idle by design");
	});

	test("the stale bound is strict: exactly a day stays silent, one second past fires", () => {
		expect(ids(healthyFacts({ hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: HINDSIGHT_BANK_WRITE_STALE_SECONDS } }))).toEqual([]);
		expect(ids(healthyFacts({ hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: HINDSIGHT_BANK_WRITE_STALE_SECONDS + 1 } }))).toEqual(["hindsight-bank-write-stale"]);
	});

	test("a null age, a fresh write and an absent reading stay silent", () => {
		expect(ids(healthyFacts({ hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: null } }))).toEqual([]);
		expect(ids(healthyFacts({ hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: 3600 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F36: memory reverify-due suggestion", () => {
	test("due entries yield one info suggestion naming the reverify sweep", () => {
		const found = suggest(healthyFacts({ reverifyBacklog: { due: 5 } })).find((s) => s.id === "memory-reverify-due");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("5 memory entr(ies) past reverify_after");
		expect(found?.action).toContain("index-sweep");
	});

	test("zero due and an absent reading stay silent", () => {
		expect(ids(healthyFacts({ reverifyBacklog: { due: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H55: memory expired-served suggestion", () => {
	test("expired-tagged lines served under report mode yield one info suggestion naming the enforce switch", () => {
		const found = suggest(healthyFacts({ memoryExpiry: { mode: "report", expiredServedInLastBrief: 3 } })).find((s) => s.id === "memory-expired-served");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("3 expired-tagged line(s) in last brief (report mode)");
		expect(found?.action).toContain("SUBSTRATE_MEMORY_EXPIRY");
		expect(found?.action).toContain("enforce");
		expect(found?.action).toContain("reverify/clean");
	});

	test("enforce mode, zero served and an absent reading stay silent here", () => {
		expect(ids(healthyFacts({ memoryExpiry: { mode: "enforce", expiredServedInLastBrief: 3 } }))).toEqual([]);
		expect(ids(healthyFacts({ memoryExpiry: { mode: "report", expiredServedInLastBrief: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F33: dragonfly eviction-pressure and headroom suggestions", () => {
	const readiness = (metrics: Record<string, number | string | null>, state: "ok" | "degraded" | "unavailable" | "unconfigured" = "ok") => ({
		state,
		reasons: [],
		metrics,
		checkedAt: "2026-10-21T00:00:00.000Z",
	});

	test("evictions past baseline fire with the delta and memory share", () => {
		const found = suggest(healthyFacts({ dragonflyReadiness: readiness({ evicted_keys: 340, evicted_keys_baseline: 100, headroom_ratio: 0.72 }) })).find((s) => s.id === "dragonfly-eviction-pressure");
		expect(found?.resource).toBe("dragonfly");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("240 key(s) evicted since boot baseline; memory at 72% of maxmemory");
	});

	test("memory past the warn fraction fires the headroom rule", () => {
		const found = suggest(healthyFacts({ dragonflyReadiness: readiness({ headroom_ratio: 0.65 }) })).find((s) => s.id === "dragonfly-headroom-low");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("memory at 65% of maxmemory");
	});

	test("at-baseline, below-warn, missing metrics and unavailable stay silent", () => {
		expect(ids(healthyFacts({ dragonflyReadiness: readiness({ evicted_keys: 100, evicted_keys_baseline: 100, headroom_ratio: 0.6 }) }))).toEqual([]);
		expect(ids(healthyFacts({ dragonflyReadiness: readiness({ evicted_keys: null, evicted_keys_baseline: null, headroom_ratio: null }) }))).toEqual([]);
		expect(ids(healthyFacts({ dragonflyReadiness: readiness({ evicted_keys: 999, evicted_keys_baseline: 1, headroom_ratio: 0.99 }, "unavailable") }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F34: cache stale-serving suggestion", () => {
	test("stale reads served under mode on fire with both counters", () => {
		const found = suggest(healthyFacts({ cache: { mode: "on", hits: 90, misses: 10, errors: 0, bypasses: 0, stale: 7, wouldServeStale: 3 } })).find((s) => s.id === "cache-stale-serving");
		expect(found?.resource).toBe("dragonfly");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("7 stale read(s) served, 3 would-serve under shadow");
	});

	test("zero, absent-counter and other modes stay silent", () => {
		expect(ids(healthyFacts({ cache: { mode: "on", hits: 90, misses: 10, errors: 0, bypasses: 0, stale: 0 } }))).toEqual([]);
		expect(ids(healthyFacts({ cache: { mode: "on", hits: 90, misses: 10, errors: 0, bypasses: 0 } }))).toEqual([]);
		expect(suggest(healthyFacts({ cache: { mode: "off", hits: 0, misses: 0, errors: 0, bypasses: 0, stale: 5 } })).find((s) => s.id === "cache-stale-serving")).toBeUndefined();
	});
});

describe("F37: Anda persist-failure and parity suggestions", () => {
	test("persist failures fire naming the greptime anda tables", () => {
		const found = suggest(healthyFacts({ andaHealth: { persistFailures: 2, ledgerFailed: 1, parityQueries: 0, worstRecallAtK: null, probeGate: { checks: 0, skips: 0 }, lastRunState: null } })).find((s) => s.id === "anda-persist-failures");
		expect(found?.resource).toBe("anda");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("2 anda persist failure(s), 1 ledger decision failure(s)");
		expect(found?.action).toContain("anda_recall_runs");
	});

	test("a low worst-store recall over enough queries fires; thin samples stay silent", () => {
		const found = suggest(healthyFacts({ andaHealth: { persistFailures: 0, ledgerFailed: 0, parityQueries: 9, worstRecallAtK: 0.3, probeGate: { checks: 0, skips: 0 }, lastRunState: null } })).find((s) => s.id === "anda-parity-low");
		expect(found?.evidence).toBe("worst store recall@K 0.30 over 9 queries");
		expect(ids(healthyFacts({ andaHealth: { persistFailures: 0, ledgerFailed: 0, parityQueries: 4, worstRecallAtK: 0.3, probeGate: { checks: 0, skips: 0 }, lastRunState: null } }))).toEqual([]);
		expect(ids(healthyFacts({ andaHealth: { persistFailures: 0, ledgerFailed: 0, parityQueries: 9, worstRecallAtK: 0.8, probeGate: { checks: 0, skips: 0 }, lastRunState: null } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H58+H60: Anda probe-gate and last-run suggestions", () => {
	const base = { persistFailures: 0, ledgerFailed: 0, parityQueries: 0, worstRecallAtK: null };

	test("every probe skipping over enough checks fires info naming the saved work", () => {
		const found = suggest(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 12, skips: 12 }, lastRunState: null } })).find((s) => s.id === "anda-probe-gate-all-skipped");
		expect(found?.resource).toBe("anda");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("all 12 nexus probe(s) skipped (known=false); saved work, but the probe never confirmed a store");
		expect(found?.action).toContain("nexus reachability");
		expect(found?.action).toContain("known-store");
	});

	test("thin samples, a confirmed store, zero checks and absent readings stay silent", () => {
		expect(ids(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 9, skips: 9 }, lastRunState: null } }))).toEqual([]);
		expect(ids(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 12, skips: 11 }, lastRunState: null } }))).toEqual([]);
		expect(ids(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 0, skips: 0 }, lastRunState: null } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});

	test("a last run in error fires attention naming the wiring logs", () => {
		const found = suggest(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 0, skips: 0 }, lastRunState: "error" } })).find((s) => s.id === "anda-last-run-error");
		expect(found?.resource).toBe("anda");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("last composed recall run ended in error");
		expect(found?.action).toContain("nexus/compose error");
		expect(found?.action).toContain("wiring logs");
	});

	test("a null or non-error last-run state stays silent", () => {
		expect(ids(healthyFacts({ andaHealth: { ...base, probeGate: { checks: 0, skips: 0 }, lastRunState: "ok" } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F38: Anda recall-run parity suggestion", () => {
	test("a low mean worst-store recall over scored runs fires", () => {
		const found = suggest(healthyFacts({ andaRecallRuns: { runs: 20, scored: 8, meanRecallAtK: 0.25 } })).find((s) => s.id === "anda-recall-parity-low");
		expect(found?.resource).toBe("anda");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("mean worst-store recall@K 0.25 over 8 scored runs");
	});

	test("thin or unscored readings stay silent", () => {
		expect(ids(healthyFacts({ andaRecallRuns: { runs: 20, scored: 4, meanRecallAtK: 0.1 } }))).toEqual([]);
		expect(ids(healthyFacts({ andaRecallRuns: { runs: 20, scored: 9, meanRecallAtK: null } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F39: outbox-stale and event-bus-drops suggestions", () => {
	test("an hour-old parked retain escalates beyond the backlog rule", () => {
		const found = suggest(healthyFacts({ outbox: { parked: 3, oldestAt: "2026-10-20T22:00:00.000Z" } })).find((s) => s.id === "hindsight-outbox-stale");
		expect(found?.resource).toBe("hindsight");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("120 min oldest retain parked");
	});

	test("a fresh queue and an unparseable age fire only the backlog rule", () => {
		expect(suggest(healthyFacts({ outbox: { parked: 3, oldestAt: "2026-10-20T23:30:00.000Z" } })).find((s) => s.id === "hindsight-outbox-stale")).toBeUndefined();
		expect(suggest(healthyFacts({ outbox: { parked: 3, oldestAt: "not-a-date" } })).find((s) => s.id === "hindsight-outbox-stale")).toBeUndefined();
	});

	test("bus drops fire with both counters; clean counters stay silent", () => {
		const found = suggest(healthyFacts({ busHealth: { publishFailures: 2, subscriptionDrops: 5 } })).find((s) => s.id === "event-bus-drops");
		expect(found?.resource).toBe("dragonfly");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("2 publish failure(s), 5 subscription drop(s)");
		expect(ids(healthyFacts({ busHealth: { publishFailures: 0, subscriptionDrops: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("F40: corpus-drift and requires-incomplete suggestions", () => {
	test("drifted corpus files fire naming reconcile", () => {
		const found = suggest(healthyFacts({ corpusDrift: { drifted: 6 } })).find((s) => s.id === "corpus-drift-parked");
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("6 corpus file(s) drifted from stored checksum/seq");
		expect(found?.action).toContain("corpus/reconcile");
	});

	test("held nodes with incomplete predecessors fire naming the drift scan", () => {
		const found = suggest(healthyFacts({ requiresIncomplete: { held: 3 } })).find((s) => s.id === "swarm-requires-incomplete");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("3 held node(s) with incomplete requires/blocks predecessor");
		expect(found?.action).toContain("coord_drift_scan");
	});

	test("zero and absent readings stay silent", () => {
		expect(ids(healthyFacts({ corpusDrift: { drifted: 0 }, requiresIncomplete: { held: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("G46: corpus-quarantined suggestion", () => {
	test("quarantined active rows fire naming the extraction audit and reconcile", () => {
		const found = suggest(healthyFacts({ corpusQuarantine: { quarantined: 4, tombstoned: 7, active: 40, changeAgeS: null, ingestAgeS: null } })).find((s) => s.id === "corpus-quarantined");
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("4 active row(s) quarantined of 40 active (7 tombstoned)");
		expect(found?.action).toContain("extraction audit");
		expect(found?.action).toContain("corpus reconcile");
		expect(found?.action).toContain("stay active and searchable");
	});

	test("zero and absent readings stay silent", () => {
		expect(ids(healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: null, ingestAgeS: null } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H59: corpus-changes-without-ingest suggestion", () => {
	test("manifest writes well past the freshness window without an ingest fire naming the ingest path", () => {
		const threshold = healthyFacts().corpus.thresholds.freshnessS;
		const found = suggest(healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: 7200, ingestAgeS: 7200 + threshold + 7200 } })).find((s) => s.id === "corpus-changes-without-ingest");
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("manifest changed 2 h ago but last ingest was 28 h ago");
		expect(found?.action).toContain("ingest path");
		expect(found?.action).toContain("metadata-only churn");
		expect(found?.action).toContain("manifest writes");
	});

	test("a gap exactly at the freshness threshold fires; one second under and equal ages stay silent", () => {
		const threshold = healthyFacts().corpus.thresholds.freshnessS;
		const at = (ingestAgeS: number) => healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: 3600, ingestAgeS } });
		expect(ids(at(3600 + threshold))).toContain("corpus-changes-without-ingest");
		expect(ids(at(3600 + threshold - 1))).toEqual([]);
		expect(ids(at(3600))).toEqual([]);
	});

	test("null ages stay silent", () => {
		expect(ids(healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: null, ingestAgeS: 999_999 } }))).toEqual([]);
		expect(ids(healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: 3600, ingestAgeS: null } }))).toEqual([]);
		expect(ids(healthyFacts({ corpusQuarantine: { quarantined: 0, tombstoned: 7, active: 40, changeAgeS: null, ingestAgeS: null } }))).toEqual([]);
	});
});

describe("G47: corpus-neardup-truncated suggestion", () => {
	test("a truncated neardup stamp with pairs shown fires naming the pair cap", () => {
		const found = suggest(healthyFacts({ lastNeardup: { compared: 30, pairs: 5, truncated: true } })).find((s) => s.id === "corpus-neardup-truncated");
		expect(found?.resource).toBe("lightrag");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("5 near-duplicate pair(s) shown of 30 compared; full list truncated");
		expect(found?.action).toContain("neardup pair cap");
		expect(found?.action).toContain("full pass");
	});

	test("not-truncated, zero-pair and absent stamps stay silent", () => {
		expect(ids(healthyFacts({ lastNeardup: { compared: 30, pairs: 5, truncated: false } }))).toEqual([]);
		expect(ids(healthyFacts({ lastNeardup: { compared: 30, pairs: 0, truncated: true } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("G48: swarm-gate-open suggestion", () => {
	test("held nodes gated by an incomplete predecessor fire naming the drift scan", () => {
		const found = suggest(healthyFacts({ gateOpen: { held: 3 } })).find((s) => s.id === "swarm-gate-open");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("3 held node(s) gated by an incomplete predecessor");
		expect(found?.action).toContain("coord_drift_scan");
	});

	test("zero and absent readings stay silent", () => {
		expect(ids(healthyFacts({ gateOpen: { held: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("G49: anchor-verify suggestions", () => {
	test("a failed last verification fires attention naming verifyGraph", () => {
		const found = suggest(healthyFacts({ anchorVerify: { ageHours: 2, ok: false, trusted: false } })).find((s) => s.id === "anchor-verify-failed");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("last anchor verification failed 2 h ago");
		expect(found?.action).toContain("verifyGraph");
		expect(found?.action).toContain("anchor-verify");
	});

	test("a fresh successful verification stays silent on both rules", () => {
		expect(ids(healthyFacts({ anchorVerify: { ageHours: 2, ok: true, trusted: true } }))).toEqual([]);
	});

	test("a verification older than a day fires info; exactly a day stays silent", () => {
		const found = suggest(healthyFacts({ anchorVerify: { ageHours: 25, ok: true, trusted: true } })).find((s) => s.id === "anchor-verify-stale");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("25 h since last anchor verification");
		expect(found?.action).toContain("verifyGraph");
		expect(ids(healthyFacts({ anchorVerify: { ageHours: 24, ok: true, trusted: true } }))).toEqual([]);
	});

	test("a failed and stale verification fires both rules", () => {
		const found = ids(healthyFacts({ anchorVerify: { ageHours: 30, ok: false, trusted: false } }));
		expect(found).toContain("anchor-verify-failed");
		expect(found).toContain("anchor-verify-stale");
	});

	test("an absent stamp stays silent on both rules", () => {
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H51: skills-proposed-pending suggestion", () => {
	test("pending proposals fire info on the index resource naming the decision door", () => {
		const found = suggest(healthyFacts({ skillsProposed: { pending: 2 } })).find((s) => s.id === "skills-proposed-pending");
		expect(found?.resource).toBe("timescaledb-index");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("2 skill proposal(s) awaiting an approve/decline decision");
		expect(found?.action).toContain("skills_list");
		expect(found?.action).toContain("skills_approve");
	});

	test("zero and absent readings stay silent", () => {
		expect(ids(healthyFacts({ skillsProposed: { pending: 0 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H53: greptime-write-probe-stale suggestion", () => {
	test("a successful probe older than the stale bound fires attention naming the interval config", () => {
		const age = GREPTIME_PROBE_STALE_SECONDS + 1;
		const found = suggest(healthyFacts({ greptimeWriteProbe: { ok: true, ageSeconds: age } })).find((s) => s.id === "greptime-write-probe-stale");
		expect(found?.resource).toBe("greptime");
		expect(found?.severity).toBe("attention");
		expect(found?.evidence).toBe("last successful write probe " + age + "s ago");
		expect(found?.action).toContain("writeProbeS");
	});

	test("exactly at the bound, a failed probe, an unread verdict and an absent reading stay silent", () => {
		expect(ids(healthyFacts({ greptimeWriteProbe: { ok: true, ageSeconds: GREPTIME_PROBE_STALE_SECONDS } }))).toEqual([]);
		expect(ids(healthyFacts({ greptimeWriteProbe: { ok: false, ageSeconds: GREPTIME_PROBE_STALE_SECONDS + 600 } }))).toEqual([]);
		expect(ids(healthyFacts({ greptimeWriteProbe: { ok: null, ageSeconds: GREPTIME_PROBE_STALE_SECONDS + 600 } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});

describe("H56: shared-context-truncated suggestion", () => {
	test("a truncated scan fires info naming the cap and TTL review", () => {
		const found = suggest(healthyFacts({ sharedContext: { keys: 10000, truncated: true } })).find((s) => s.id === "shared-context-truncated");
		expect(found?.resource).toBe("dragonfly");
		expect(found?.severity).toBe("info");
		expect(found?.evidence).toBe("10000 shared-context key(s) counted; scan truncated at cap (floor, not a total)");
		expect(found?.action).toContain("scan cap");
		expect(found?.action).toContain("TTL");
	});

	test("not-truncated and absent readings stay silent", () => {
		expect(ids(healthyFacts({ sharedContext: { keys: 3, truncated: false } }))).toEqual([]);
		expect(ids(healthyFacts())).toEqual([]);
	});
});
