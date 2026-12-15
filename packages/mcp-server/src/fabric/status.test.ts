import { describe, expect, test } from "bun:test";
import { healthyFacts, healthyServices, unconfiguredFacts } from "./fixtures.ts";
import { buildFabricStatus, FABRIC_OUTBOX_MAX_AGE_S, archiveRow, natsRow, outboxRow } from "./status.ts";
import type { NatsSnapshot } from "../planes/nats.ts";
import { FABRIC_RESOURCES, type FabricFacts, type FabricResourceName, type FabricResourceStatus, type ServiceName } from "./types.ts";

function rowOf(facts: FabricFacts, resource: FabricResourceName): FabricResourceStatus {
	const row = buildFabricStatus(facts).resources.find((candidate) => candidate.resource === resource);
	if (row === undefined) throw new Error(`no row for ${resource}`);
	return row;
}

function withService(name: ServiceName, patch: Partial<FabricFacts["services"][ServiceName]>): FabricFacts {
	const services = healthyServices();
	services[name] = { ...services[name], ...patch };
	return healthyFacts({ services });
}

function withCorpus(patch: Partial<FabricFacts["corpus"]>): FabricFacts {
	return healthyFacts({ corpus: { ...healthyFacts().corpus, ...patch } });
}

/** AC-MF5 (v1.17 phase 112): the outbox and nats rows. Neither may read `ok` without its own evidence. */
describe("the outbox and nats rows (AC-MF5)", () => {
	const AT = "2026-12-15T00:00:00.000Z";
	const agoS = (seconds: number): string => new Date(Date.parse(AT) - seconds * 1000).toISOString();

	test("(c) the served payload carries the outbox row as unknown while the outbox flag is off", () => {
		const status = buildFabricStatus(healthyFacts({ outboxRelay: outboxRow({ enabled: false, read: null }, AT) }));
		expect(status.outbox).toMatchObject({ resource: "outbox", state: "unknown", lag: null, oldestUnpublishedAgeS: null, source: "fabric_outbox", checkedAt: AT });
	});

	test("(c) the served outbox row is the gathered one, not a fresh guess", () => {
		const gathered = outboxRow({ enabled: true, read: { pending: 4, oldestCreatedAt: agoS(10), relayDrained: true } }, AT);
		expect(buildFabricStatus(healthyFacts({ outboxRelay: gathered })).outbox).toEqual(gathered);
	});

	test("(d) the outbox row is unknown, never ok, while the relay has not drained its last pass, even with nothing pending", () => {
		expect(outboxRow({ enabled: true, read: { pending: 0, oldestCreatedAt: null, relayDrained: false } }, AT).state).toBe("unknown");
		expect(outboxRow({ enabled: true, read: null }, AT).state).toBe("unknown");
	});

	test("(d) a pending backlog whose relay has not drained is unknown, never ok or degraded, whatever its age", () => {
		expect(outboxRow({ enabled: true, read: { pending: 3, oldestCreatedAt: agoS(10), relayDrained: false } }, AT)).toMatchObject({ state: "unknown", lag: null, oldestUnpublishedAgeS: null });
		expect(outboxRow({ enabled: true, read: { pending: 3, oldestCreatedAt: agoS(90), relayDrained: false } }, AT)).toMatchObject({ state: "unknown", lag: null, oldestUnpublishedAgeS: null });
	});

	test("(d) a failed read is unknown: the status never reads a failed count as healthy or as zero", () => {
		expect(outboxRow({ enabled: true, read: "failed" }, AT)).toMatchObject({ state: "unknown", lag: null, oldestUnpublishedAgeS: null });
	});

	test("(d) a drained relay with nothing pending is ok with lag 0", () => {
		expect(outboxRow({ enabled: true, read: { pending: 0, oldestCreatedAt: null, relayDrained: true } }, AT)).toMatchObject({ state: "ok", lag: 0 });
	});

	test("the age bound is inclusive: the oldest row at the bound is ok, one second over is degraded", () => {
		expect(outboxRow({ enabled: true, read: { pending: 2, oldestCreatedAt: agoS(FABRIC_OUTBOX_MAX_AGE_S), relayDrained: true } }, AT)).toMatchObject({ state: "ok", lag: 2, oldestUnpublishedAgeS: FABRIC_OUTBOX_MAX_AGE_S });
		expect(outboxRow({ enabled: true, read: { pending: 2, oldestCreatedAt: agoS(FABRIC_OUTBOX_MAX_AGE_S + 1), relayDrained: true } }, AT)).toMatchObject({ state: "degraded", lag: 2, oldestUnpublishedAgeS: FABRIC_OUTBOX_MAX_AGE_S + 1 });
	});

	test("(e) the archive row is unknown until a period has verified, and ok with period and age after", () => {
		const AT2 = AT;
		const verifiedAt = new Date(Date.parse(AT2) - 3600 * 1000).toISOString();
		expect(archiveRow({ read: null }, AT2).state).toBe("unknown");
		expect(archiveRow({ read: "failed" }, AT2).state).toBe("unknown");
		expect(archiveRow({ read: { period: "2026-12-14", verifiedAt } }, AT2)).toMatchObject({ state: "ok", lastVerifiedPeriod: "2026-12-14", ageS: 3600 });
		expect(buildFabricStatus(healthyFacts({ archive: archiveRow({ read: { period: "2026-12-14", verifiedAt } }, AT2) })).archive).toMatchObject({ resource: "archive", state: "ok", lastVerifiedPeriod: "2026-12-14" });
	});

	test("(d) the nats row is unknown while the mode is off, and unknown until a probe has answered", () => {
		const off: NatsSnapshot = { mode: "off", probe: null, lastCall: null, breaker: "closed", published: 0, failed: 0, skipped: 0 };
		const unprobed: NatsSnapshot = { mode: "enforce", probe: null, lastCall: null, breaker: "closed", published: 0, failed: 0, skipped: 0 };
		expect(natsRow(off, AT).state).toBe("unknown");
		expect(natsRow(unprobed, AT).state).toBe("unknown");
	});
});



describe("the Dragonfly gate probe row (phase 80)", () => {
	test("probe-derived readings map exactly as the verdict states", () => {
		expect(rowOf(withService("dragonfly", { answered: true, degraded: false, source: "health().dragonflyReadiness" }), "dragonfly").state).toBe("ok");
		expect(rowOf(withService("dragonfly", { answered: true, degraded: true, source: "health().dragonflyReadiness" }), "dragonfly").state).toBe("degraded");
		expect(rowOf(withService("dragonfly", { answered: false, source: "health().dragonflyReadiness" }), "dragonfly").state).toBe("unavailable");
		expect(rowOf(withService("dragonfly", { configured: false, answered: false, source: "health().dragonflyReadiness" }), "dragonfly").state).toBe("unconfigured");
	});
});
describe("the corpus row (phase 70)", () => {
	test("unconfigured while SUBSTRATE_CORPUS is off, whatever the readings say, and carries no detail", () => {
		const row = rowOf(withCorpus({ enabled: false, readings: { freshnessS: 10_000_000, recall5: 0, ingestDocsPerS: 0 } }), "corpus");
		expect(row).toMatchObject({ state: "unconfigured", endpointClass: "not-applicable", source: "config.corpus" });
		expect(row.detail).toBeUndefined();
	});

	test("ok with the three readings and their thresholds in the detail when every objective holds", () => {
		expect(rowOf(healthyFacts(), "corpus")).toMatchObject({
			state: "ok",
			endpointClass: "not-applicable",
			source: "corpus.slo",
			detail: {
				freshnessS: { reading: 3600, threshold: 86_400 },
				recall5: { reading: 0.9, threshold: 0.6 },
				ingestDocsPerS: { reading: 1, threshold: 0.2 },
				breaches: [],
			},
		});
	});

	test("degraded and named when a reading breaches its threshold, each objective on its own", () => {
		const stale = rowOf(withCorpus({ readings: { freshnessS: 86_401, recall5: 0.9, ingestDocsPerS: 1 } }), "corpus");
		expect(stale).toMatchObject({ state: "degraded", source: "corpus.slo: breached freshness", detail: { breaches: ["freshness"] } });
		const poor = rowOf(withCorpus({ readings: { freshnessS: 1, recall5: 0.59, ingestDocsPerS: 1 } }), "corpus");
		expect(poor).toMatchObject({ state: "degraded", source: "corpus.slo: breached recall5" });
		const slow = rowOf(withCorpus({ readings: { freshnessS: 1, recall5: 0.9, ingestDocsPerS: 0.19 } }), "corpus");
		expect(slow).toMatchObject({ state: "degraded", source: "corpus.slo: breached ingest" });
		const all = rowOf(withCorpus({ readings: { freshnessS: 999_999, recall5: 0, ingestDocsPerS: 0.01 } }), "corpus");
		expect(all.source).toBe("corpus.slo: breached freshness,recall5,ingest");
	});

	test("a reading exactly on its threshold holds, and a reading nobody has taken is not a breach", () => {
		expect(rowOf(withCorpus({ readings: { freshnessS: 86_400, recall5: 0.6, ingestDocsPerS: 0.2 } }), "corpus").state).toBe("ok");
		const unread = rowOf(withCorpus({ readings: { freshnessS: null, recall5: null, ingestDocsPerS: null } }), "corpus");
		expect(unread).toMatchObject({ state: "ok", detail: { freshnessS: { reading: null }, breaches: [] } });
	});

	test("the thresholds are the flags' values, not the defaults", () => {
		const row = rowOf(withCorpus({ thresholds: { freshnessS: 60, recall5: 0.95, ingestDocsPerS: 5 } }), "corpus");
		expect(row).toMatchObject({ state: "degraded", detail: { freshnessS: { threshold: 60 }, breaches: ["freshness", "recall5", "ingest"] } });
	});

	test("readings that could not be read in time are degraded with the reason, never ok", () => {
		expect(rowOf(withCorpus({ unread: "timeout", readings: { freshnessS: null, recall5: null, ingestDocsPerS: null } }), "corpus")).toMatchObject({
			state: "degraded",
			source: "corpus.slo: timeout",
		});
		expect(rowOf(withCorpus({ unread: "failed" }), "corpus").source).toBe("corpus.slo: failed");
	});
});

describe("the anda row detail (A1)", () => {
	test("a configured anda carries its Nexus FSM lifecycle state in the detail", () => {
		const services = healthyServices();
		services.anda = { configured: true, held: false, answered: true, breaker: "closed", degraded: false, source: "probe().anda" };
		const ready = healthyFacts({ services, anda: { endpointClass: "loopback", version: "test-version", latencyMs: 9, lifecycle: "ready", operations: { success: 3, empty: 1, error: 2, degraded: 0, cancelled: 0 } } });
		expect(rowOf(ready, "anda")).toMatchObject({ state: "ok", detail: { version: "test-version", latencyMs: 9, lifecycle: "ready", operations: { success: 3, empty: 1, error: 2, degraded: 0, cancelled: 0 } } });
		const degraded = healthyFacts({ services, anda: { endpointClass: "loopback", version: "test-version", latencyMs: 9, lifecycle: "degraded" } });
		expect(rowOf(degraded, "anda").detail).toMatchObject({ lifecycle: "degraded" });
		expect(rowOf(degraded, "anda").detail).not.toHaveProperty("operations");
	});

	test("an unconfigured anda carries no detail", () => {
		expect(rowOf(healthyFacts(), "anda").detail).toBeUndefined();
	});
});

describe("buildFabricStatus", () => {
	test("reports exactly the ten resources, in report order, databend after tei, the corpus last", () => {
		const status = buildFabricStatus(healthyFacts());
		expect(status.resources.map((row) => row.resource)).toEqual([...FABRIC_RESOURCES]);
		expect(status.resources.at(-1)?.resource).toBe("corpus");
		expect(FABRIC_RESOURCES).toHaveLength(10);
	});

	test("an unconfigured TEI is unconfigured with no detail; a configured one carries its model, dimension and latency and never a URL", () => {
		expect(rowOf(unconfiguredFacts(), "tei")).toMatchObject({ state: "unconfigured", endpointClass: "unset" });
		expect(rowOf(unconfiguredFacts(), "tei").detail).toBeUndefined();
		const row = rowOf(healthyFacts(), "tei");
		expect(row).toMatchObject({ state: "ok", endpointClass: "loopback", source: "probe().tei", detail: { model: "test-model", modelSource: "pinned", dimension: 384, latencyMs: 12 } });
		expect(JSON.stringify(row)).not.toContain("http");
	});

	test("a TEI with no pin and no embed yet still shows the model /info named, and says it was only observed", () => {
		const facts = healthyFacts({ tei: { endpointClass: "loopback", model: "seen-model", observedModel: "seen-model", modelSource: "observed", dimension: null, latencyMs: 9 } });
		expect(rowOf(facts, "tei").detail).toEqual({ model: "seen-model", observedModel: "seen-model", modelSource: "observed", dimension: null, latencyMs: 9 });
	});

	test("a configured TEI that does not answer or whose breaker is open is unavailable, a half-open one degraded", () => {
		expect(rowOf(withService("tei", { answered: false }), "tei").state).toBe("unavailable");
		expect(rowOf(withService("tei", { answered: null }), "tei").state).toBe("unavailable");
		expect(rowOf(withService("tei", { breaker: "open" }), "tei").state).toBe("unavailable");
		expect(rowOf(withService("tei", { breaker: "half-open" }), "tei").state).toBe("degraded");
	});

	test("an unconfigured Databend is unconfigured with no detail; a configured one carries its version, database and latency", () => {
		expect(rowOf(unconfiguredFacts(), "databend")).toMatchObject({ state: "unconfigured", endpointClass: "unset" });
		expect(rowOf(unconfiguredFacts(), "databend").detail).toBeUndefined();
		const row = rowOf(healthyFacts(), "databend");
		expect(row).toMatchObject({ state: "ok", endpointClass: "loopback", source: "probe().databend", detail: { version: "test-version", database: "substrate_warehouse", latencyMs: 12 } });
		expect(JSON.stringify(row)).not.toContain("http");
	});

	test("a configured Databend that does not answer or whose breaker is open is unavailable, a half-open one degraded", () => {
		expect(rowOf(withService("databend", { answered: false }), "databend").state).toBe("unavailable");
		expect(rowOf(withService("databend", { answered: null }), "databend").state).toBe("unavailable");
		expect(rowOf(withService("databend", { breaker: "open" }), "databend").state).toBe("unavailable");
		expect(rowOf(withService("databend", { breaker: "half-open" }), "databend").state).toBe("degraded");
	});

	test("a resource nothing configures is unconfigured and never ok", () => {
		const status = buildFabricStatus(unconfiguredFacts());
		for (const row of status.resources) expect(row.state).toBe("unconfigured");
		expect(status.counts.ok).toBe(0);
	});

	test("a configured resource that gives no true answer is unavailable, not ok", () => {
		expect(rowOf(withService("greptime", { answered: null }), "greptime").state).toBe("unavailable");
		expect(rowOf(withService("lightrag", { answered: false }), "lightrag").state).toBe("unavailable");
	});

	test("a configured LightRAG answers like its siblings: true is ok, false, null and an open breaker are not", () => {
		expect(rowOf(healthyFacts(), "lightrag").state).toBe("ok");
		expect(rowOf(withService("lightrag", { answered: false }), "lightrag").state).toBe("unavailable");
		expect(rowOf(withService("lightrag", { answered: null }), "lightrag").state).toBe("unavailable");
		expect(rowOf(withService("lightrag", { breaker: "open" }), "lightrag").state).toBe("unavailable");
		expect(rowOf(withService("lightrag", { breaker: "half-open" }), "lightrag").state).toBe("degraded");
	});

	test("an unconfigured LightRAG is unconfigured however it was probed, and the hindsight row is independent", () => {
		expect(rowOf(withService("lightrag", { configured: false, answered: true }), "lightrag").state).toBe("unconfigured");
		const legacy = withService("hindsight", { configured: false, answered: null, breaker: "off" });
		expect(rowOf(legacy, "hindsight").state).toBe("unconfigured");
		expect(rowOf(legacy, "lightrag").state).toBe("ok");
	});

	test("an open breaker is unavailable even when the last answer was true", () => {
		expect(rowOf(withService("hindsight", { breaker: "open" }), "hindsight").state).toBe("unavailable");
	});

	test("a half-open breaker or the resource's own degradation is degraded", () => {
		expect(rowOf(withService("dragonfly", { breaker: "half-open" }), "dragonfly").state).toBe("degraded");
		expect(rowOf(withService("greptime", { degraded: true }), "greptime").state).toBe("degraded");
	});

	test("a configured resource held by policy is degraded, not ok", () => {
		expect(rowOf(withService("dragonfly", { held: true }), "dragonfly").state).toBe("degraded");
	});

	test("a configured, answering, closed resource with no degradation is ok", () => {
		const status = buildFabricStatus(healthyFacts());
		expect(status.resources.find((row) => row.resource === "greptime")?.state).toBe("ok");
		expect(status.counts.ok).toBe(FABRIC_RESOURCES.length - 1);
	});

	test("every row carries the checked-at time and the source phrase of its reading", () => {
		const facts = withService("greptime", { source: "health(): no answer in time" });
		const row = rowOf(facts, "greptime");
		expect(row.checkedAt).toBe(facts.checkedAt);
		expect(row.source).toBe("health(): no answer in time");
	});

	test("the HTTP planes report not-applicable as their endpoint class", () => {
		expect(rowOf(healthyFacts(), "lightrag").endpointClass).toBe("not-applicable");
		expect(rowOf(healthyFacts(), "hindsight").endpointClass).toBe("not-applicable");
	});

	test("a data plane with no endpoint reports unset, and the proxy layer is unconfigured", () => {
		const facts = healthyFacts({ endpoints: {} });
		expect(rowOf(facts, "greptime").endpointClass).toBe("unset");
		expect(rowOf(facts, "tailscale-proxy")).toMatchObject({ state: "unconfigured", endpointClass: "unset" });
	});

	test("the Tailscale layer is ok with proxy and loopback endpoints, and reports the worst class", () => {
		expect(rowOf(healthyFacts({ endpoints: { greptime: "proxy", postgres: "loopback" } }), "tailscale-proxy")).toMatchObject({
			state: "ok",
			endpointClass: "proxy",
		});
	});

	test("a direct endpoint makes the Tailscale layer degraded and is reported as direct", () => {
		const facts = healthyFacts({ endpoints: { greptime: "proxy", dragonfly: "direct" } });
		expect(rowOf(facts, "tailscale-proxy")).toMatchObject({ state: "degraded", endpointClass: "direct" });
		expect(rowOf(facts, "dragonfly").endpointClass).toBe("direct");
	});

	test("counts add up to the ten rows", () => {
		const status = buildFabricStatus(withService("greptime", { answered: false }));
		const total = status.counts.ok + status.counts.degraded + status.counts.unavailable + status.counts.unconfigured;
		expect(total).toBe(FABRIC_RESOURCES.length);
		expect(status.counts.unavailable).toBe(1);
	});
});
