import { describe, expect, test } from "bun:test";
import { gatherFabricFacts } from "./gather.ts";
import { buildFabricStatus } from "./status.ts";
import { SLO_DEFAULTS, type SloReadings } from "@substrate/corpus";
import { FABRIC_RESOURCES, type CorpusSourceReading, type DragonflyReadinessVerdict, type FabricCostView, type FabricFacts, type FabricHealthParts, type FabricHealthView, type FabricSources } from "./types.ts";
import { degradedReadiness, okReadiness, unconfiguredReadiness, unavailableReadiness } from "./fixtures.ts";

const NOW = "2026-10-21T00:00:00.000Z";
const COST: FabricCostView = { status: "ok", projectedMonthlyUsd: 3, budgetUsd: 50 };
const CORPUS_READINGS: SloReadings = { freshnessS: 120, recall5: 0.9, ingestDocsPerS: 1 };

/** The synchronous view: every breaker closed, the cache answering. */
function snapshot(): FabricHealthView {
	return {
		cache: { enabled: true, connected: true, mode: "on", hits: 9, misses: 1, errors: 0, bypasses: 0 },
		eventBus: { enabled: true },
		tei: { model: "test-model", observedModel: "test-model", modelSource: "pinned", dimension: 384, latencyMs: 12 },
		anda: { version: null, latencyMs: null, lifecycle: "unconfigured" },
		databend: { version: "test-version", database: "substrate_warehouse", latencyMs: 12 },
	embedding: { planes: [], economics: [] },
		memoryExpiry: { mode: "report", expiredServedInLastBrief: 0 },
		stateReflect: { lagSeconds: 12, stale: false },
		deadLetterDepth: 0,
		andaMirrorDead: null,
		recallProvenance: null,
		hindsightOps: null,
		andaHealth: null,
		corpusDrifted: null,
		eventBuffer: { pending: 0, oldestAt: null },
		deadLetterEvicted: 0,
		docRefreshDeadLetterDepth: 0,
		lastNeardup: null,
		anchorVerify: null,
		breakers: {
			greptime: { state: "closed" },
			index: { state: "closed" },
			cache: { state: "closed" },
			hindsight: { state: "closed" },
			lightrag: { state: "closed" },
			tei: { state: "closed" },
			anda: null,
			databend: { state: "closed" },
		},
	};
}

/** Every plane answers its healthy reading. */
function healthyParts(): FabricHealthParts {
	return {
		greptime: Promise.resolve({ up: true, eventsWritable: true, writeTimedOut: false, writeUnread: false, lastProbeAt: null, lastProbeOk: null }),
		index: Promise.resolve(true),
		hindsight: Promise.resolve(true),
		lightrag: Promise.resolve(true),
		tei: Promise.resolve(true),
		anda: Promise.resolve(null),
		databend: Promise.resolve(true),
	};
}

/** A promise that never settles: a plane that misses every deadline. */
function never<T>(): Promise<T> {
	return new Promise<T>(() => undefined);
}

function sources(overrides: Partial<FabricSources> = {}): FabricSources {
	return {
		now: () => NOW,
		health: () => healthyParts(),
		snapshot,
		railwayCost: async () => COST,
		corpus: async () => ({ readings: CORPUS_READINGS, unread: null }),
		outbox: () => ({ size: 0, oldestAt: null }),
		config: {
			endpointPolicy: "enforce",
			endpointClasses: { greptime: "proxy" },
			configured: { dragonfly: true, "timescaledb-index": true, greptime: true, lightrag: true, hindsight: true, tei: true, anda: false, databend: true },
			teiEndpoint: "loopback",
			andaEndpoint: null,
			databendEndpoint: "loopback",
			dragonflyRefused: false,
			corpusEnabled: true,
			docsSlo: { ...SLO_DEFAULTS },
			databendFreshnessS: 86400,
		},
		...overrides,
	};
}

function rowOf(facts: FabricFacts, resource: string) {
	const row = buildFabricStatus(facts).resources.find((candidate) => candidate.resource === resource);
	if (row === undefined) throw new Error(`no row for ${resource}`);
	return row;
}

describe("gatherFabricFacts", () => {
	test("a throwing cloudRows source degrades to not gathered instead of rejecting the facts read", async () => {
		const facts = await gatherFabricFacts(sources({ cloudRows: () => { throw new Error("cloud down"); } }));
		expect(facts.cloud).toBeUndefined();
		expect(buildFabricStatus(facts)).not.toHaveProperty("cloud");
	});

	test("a gathered plane with a null snapshot still gets a showback row with unmeasured counts, served by status too", async () => {
		const facts = await gatherFabricFacts(sources({ planeSnapshots: () => ({ qdrant: null, redpanda: { mode: "shadow", probe: "ok", lastCall: "ok", breaker: "closed", succeeded: 2, failed: 1, skipped: 9 } }) }));
		expect(facts.showback).toEqual([
			{ plane: "qdrant", requests: null, bytesIn: null, bytesOut: null, priced: false },
			{ plane: "redpanda", requests: 3, bytesIn: null, bytesOut: null, priced: false },
		]);
		expect(buildFabricStatus(facts).showback).toEqual(facts.showback);
	});

	test("a prototype-built snapshot map and an undefined-valued entry still get plane and showback rows", async () => {
		const proto = { qdrant: { mode: "shadow" as const, probe: "ok" as const, lastCall: "ok" as const, breaker: "closed" as const, succeeded: 2, failed: 1, skipped: 9 } };
		const map = Object.create(proto) as Record<string, unknown>;
		map.redpanda = undefined;
		const facts = await gatherFabricFacts(sources({ planeSnapshots: () => map as never }));
		expect(facts.planes?.map((row) => row.resource)).toEqual(["qdrant", "redpanda"]);
		expect(facts.showback).toEqual([
			{ plane: "qdrant", requests: 3, bytesIn: null, bytesOut: null, priced: false },
			{ plane: "redpanda", requests: null, bytesIn: null, bytesOut: null, priced: false },
		]);
	});

	test("a null plane snapshot map reads as not gathered, like an absent source, instead of throwing", async () => {
		const facts = await gatherFabricFacts(sources({ planeSnapshots: () => null as never }));
		expect(facts.planes).toBeUndefined();
		expect(facts.showback).toBeUndefined();
		expect("showback" in facts).toBe(false);
		expect(buildFabricStatus(facts).showback).toBeUndefined();
	});

	test("a gathered empty plane snapshot map still carries showback: [] (absence means not gathered)", async () => {
		const facts = await gatherFabricFacts(sources({ planeSnapshots: () => ({}) }));
		expect(facts.planes).toEqual([]);
		expect(facts.showback).toEqual([]);
		// Status keeps its pre-existing contract: `planes` is omitted unless non-empty, so
		// presence of `planes` cannot be misread by existing consumers as a gathered signal.
		// `showback` (new in phase 137) carries the gathered-empty [].
		expect(buildFabricStatus(facts).planes).toBeUndefined();
		expect("planes" in buildFabricStatus(facts)).toBe(false);
		expect(buildFabricStatus(facts).showback).toEqual([]);
	});

	test("NATS, the hosted copies and R2 get showback rows, and unmeasured traffic reads null (XFD-85)", async () => {
		const facts = await gatherFabricFacts(
			sources({
				natsSnapshot: () => ({ mode: "enforce", probe: "ok", lastCall: "ok", breaker: "closed", published: 2, failed: 1, skipped: 0, otherSucceeded: 3, bytesIn: 40 }),
				showbackReadings: () => [
					{ plane: "dragonfly-cloud", requests: Number.NaN, bytesIn: null, bytesOut: null },
					{ plane: "r2", requests: 5, bytesIn: 100, bytesOut: 7 },
				],
			}),
		);
		expect(facts.showback).toEqual([
			{ plane: "nats", requests: 6, bytesIn: 40, bytesOut: null, priced: false },
			{ plane: "dragonfly-cloud", requests: null, bytesIn: null, bytesOut: null, priced: false },
			{ plane: "r2", requests: 5, bytesIn: 100, bytesOut: 7, priced: false },
		]);
	});

	test("every plane that answers reports its real state", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(facts.checkedAt).toBe(NOW);
		const status = buildFabricStatus(facts);
		expect(status.resources).toHaveLength(FABRIC_RESOURCES.length);
		expect(rowOf(facts, "greptime").state).toBe("ok");
		expect(rowOf(facts, "timescaledb-index").state).toBe("ok");
		expect(facts.railway).toEqual({ status: "ok", projectedMonthlyUsd: 3, budgetUsd: 50 });
	});

	test("the warehouse that answers is ok with its detail; one that never answers is unavailable and named", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(rowOf(facts, "databend")).toMatchObject({ state: "ok", endpointClass: "loopback", source: "probe().databend", detail: { version: "test-version", database: "substrate_warehouse", latencyMs: 12 } });
		const silent = await gatherFabricFacts(
			sources({ health: () => ({ ...healthyParts(), databend: never<boolean | null>() }) }),
			{ deadlineMs: 20 },
		);
		expect(rowOf(silent, "databend")).toMatchObject({ state: "unavailable", source: "probe().databend: timeout" });
	});

	test("a plane that never answers is unavailable with the timeout reason, and the others keep their real state", async () => {
		const facts = await gatherFabricFacts(
			sources({ health: () => ({ ...healthyParts(), index: never<boolean>() }) }),
			{ deadlineMs: 20 },
		);
		const index = rowOf(facts, "timescaledb-index");
		expect(index.state).toBe("unavailable");
		expect(index.source).toBe("health().index: timeout");
		expect(rowOf(facts, "greptime").state).toBe("ok");
		expect(rowOf(facts, "hindsight").state).toBe("ok");
		expect(rowOf(facts, "lightrag").state).toBe("ok");
		expect(rowOf(facts, "dragonfly").state).toBe("ok");
		expect(buildFabricStatus(facts).resources).toHaveLength(FABRIC_RESOURCES.length);
	});

	test("a plane that throws is failed, named as such, never a silent default", async () => {
		const facts = await gatherFabricFacts(
			sources({
				health: () => ({
					...healthyParts(),
					hindsight: Promise.reject(new Error("boom")),
				}),
			}),
		);
		expect(facts.services.hindsight.answered).toBeNull();
		expect(facts.services.hindsight.source).toBe("health().planes.hindsight: failed");
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a Greptime that never answers leaves the index and the other planes unaffected", async () => {
		const facts = await gatherFabricFacts(
			sources({ health: () => ({ ...healthyParts(), greptime: never<{ up: boolean; eventsWritable: boolean; writeTimedOut: boolean; writeUnread: boolean; lastProbeAt: number | null; lastProbeOk: boolean | null }>() }) }),
			{ deadlineMs: 20 },
		);
		expect(rowOf(facts, "greptime")).toMatchObject({ state: "unavailable" });
		expect(rowOf(facts, "timescaledb-index").state).toBe("ok");
	});

	test("a cost read that misses its deadline is unknown, so no cost suggestion can rest on it", async () => {
		const facts = await gatherFabricFacts(sources({ railwayCost: () => never<FabricCostView>() }), { deadlineMs: 20 });
		expect(facts.railway).toEqual({ status: "unknown", projectedMonthlyUsd: null, budgetUsd: null });
	});

	test("a dragonfly endpoint refused by policy is held, and its row is degraded", async () => {
		const base = sources();
		const facts = await gatherFabricFacts({ ...base, config: { ...base.config, dragonflyRefused: true } });
		expect(facts.services.dragonfly.held).toBe(true);
		expect(rowOf(facts, "dragonfly").state).toBe("degraded");
	});

	test("Hindsight retains parked in the outbox make Hindsight degraded", async () => {
		const facts = await gatherFabricFacts(sources({ outbox: () => ({ size: 2, oldestAt: "2026-10-20T23:00:00.000Z" }) }));
		expect(facts.services.hindsight.degraded).toBe(true);
		expect(facts.outbox).toEqual({ parked: 2, oldestAt: "2026-10-20T23:00:00.000Z" });
	});

	test("event-buffer and dead-letter snapshot values are carried into facts", async () => {
		const facts = await gatherFabricFacts(sources({
			snapshot: () => ({ ...snapshot(), eventBuffer: { pending: 3, oldestAt: "2026-10-20T23:00:00.000Z", max: 10000, durable: false }, deadLetterEvicted: 2, docRefreshDeadLetterDepth: 4 }),
		}));
		expect(facts.eventBuffer).toEqual({ pending: 3, oldestAt: "2026-10-20T23:00:00.000Z", max: 10000, durable: false });
		expect(facts.deadLetterEvicted).toBe(2);
		expect(facts.docRefreshDeadLetterDepth).toBe(4);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("TEI is read like its siblings: a probe that answers is ok, one that does not is unavailable, one that never answers times out, and its facts carry the client's reading", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(rowOf(facts, "tei")).toMatchObject({ state: "ok", endpointClass: "loopback", detail: { model: "test-model", modelSource: "pinned", dimension: 384, latencyMs: 12 } });
		const down = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), tei: Promise.resolve(false) }) }));
		expect(rowOf(down, "tei")).toMatchObject({ state: "unavailable", source: "probe().tei" });
		const silent = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), tei: never<boolean | null>() }) }), { deadlineMs: 20 });
		expect(rowOf(silent, "tei")).toMatchObject({ state: "unavailable", source: "probe().tei: timeout" });
		expect(rowOf(silent, "lightrag").state).toBe("ok");
		const refused = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), tei: Promise.reject(new Error("boom")) }) }));
		expect(rowOf(refused, "tei").source).toBe("probe().tei: failed");
	});

	test("an open TEI breaker makes the row unavailable even though the last probe answered", async () => {
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), breakers: { ...snapshot().breakers, tei: { state: "open" } } }) }));
		expect(rowOf(facts, "tei").state).toBe("unavailable");
	});

	test("hindsight and lightrag endpoint classes from config reach the facts (loopback is not unknown egress)", async () => {
		const base = sources();
		const facts = await gatherFabricFacts({ ...base, config: { ...base.config, hindsightEndpoint: "loopback", lightragEndpoint: "loopback" } });
		expect(facts.hindsightEndpoint).toBe("loopback");
		expect(facts.lightragEndpoint).toBe("loopback");
		const { residencyInventory } = await import("./governance.ts");
		expect(residencyInventory(facts).find((row) => row.resource === "hindsight")?.egress).toBe("none-loopback");
		expect(residencyInventory(facts).find((row) => row.resource === "lightrag")?.egress).toBe("none-loopback");
		const absent = await gatherFabricFacts(sources());
		expect(absent.hindsightEndpoint).toBeUndefined();
		expect(absent.lightragEndpoint).toBeUndefined();
		// Configured but unclassified (null class from an unparseable/absent URL): unknown, never unconfigured/direct.
		const unclassified = await gatherFabricFacts({ ...base, config: { ...base.config, hindsightEndpoint: null, lightragEndpoint: null } });
		expect(residencyInventory(unclassified).find((row) => row.resource === "hindsight")?.egress).toBe("unknown");
		expect(residencyInventory(unclassified).find((row) => row.resource === "lightrag")?.egress).toBe("unknown");
	});

	test("an unconfigured TEI is unconfigured and has no detail", async () => {
		const base = sources();
		const facts = await gatherFabricFacts({
			...base,
			health: () => ({ ...healthyParts(), tei: Promise.resolve(null) }),
			config: { ...base.config, configured: { ...base.config.configured, tei: false }, teiEndpoint: null },
		});
		const row = rowOf(facts, "tei");
		expect(row.state).toBe("unconfigured");
		expect(row.detail).toBeUndefined();
		expect(facts.tei.endpointClass).toBeNull();
	});
});

describe("the Dragonfly gate probe (phase 80)", () => {
	test("a probe ok is the dragonfly row, and the facts carry the verdict", async () => {
		const facts = await gatherFabricFacts(sources({ dragonflyProbe: async () => okReadiness() }));
		expect(rowOf(facts, "dragonfly")).toMatchObject({ state: "ok", source: "health().dragonflyReadiness" });
		expect(facts.dragonflyReadiness).toEqual(okReadiness());
	});

	test("degraded, unavailable and unconfigured verdicts map to the row and leave the other rows alone", async () => {
		for (const [verdict, state] of [[degradedReadiness(), "degraded"], [unavailableReadiness(), "unavailable"], [unconfiguredReadiness(), "unconfigured"]] as const) {
			const facts = await gatherFabricFacts(sources({ dragonflyProbe: async () => verdict }));
			expect(rowOf(facts, "dragonfly").state).toBe(state);
			expect(rowOf(facts, "greptime").state).toBe("ok");
			expect(facts.dragonflyReadiness).toEqual(verdict);
		}
	});

	test("a missing or null probe source keeps today's cache row exactly", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(rowOf(facts, "dragonfly")).toMatchObject({ state: "ok", source: "health().cache" });
		const nulls = await gatherFabricFacts(sources({ dragonflyProbe: async () => null }));
		expect(nulls.services.dragonfly).toEqual(facts.services.dragonfly);
	});

	test("a probe that misses the deadline is unavailable for its row alone", async () => {
		const facts = await gatherFabricFacts(sources({ dragonflyProbe: () => never<DragonflyReadinessVerdict | null>() }), { deadlineMs: 20 });
		expect(rowOf(facts, "dragonfly")).toMatchObject({ state: "unavailable", source: "health().dragonflyReadiness" });
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});
});

describe("the ingest-lag source (E22)", () => {
	test("a reading is carried into the facts", async () => {
		const facts = await gatherFabricFacts(sources({ ingestLag: async () => ({ p95Ms: 1200, sample: 50 }) }));
		expect(facts.ingestLag).toEqual({ p95Ms: 1200, sample: 50 });
	});

	test("a missing or null source keeps today's facts exactly", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(facts.ingestLag).toBeUndefined();
		const nulls = await gatherFabricFacts(sources({ ingestLag: async () => null }));
		expect(nulls).toEqual(facts);
	});

	test("a source that misses the deadline or throws leaves no reading, and the other rows keep their state", async () => {
		const timed = await gatherFabricFacts(sources({ ingestLag: () => never<{ p95Ms: number | null; sample: number } | null>() }), { deadlineMs: 20 });
		expect(timed.ingestLag).toBeUndefined();
		expect(rowOf(timed, "greptime").state).toBe("ok");
		const failed = await gatherFabricFacts(sources({ ingestLag: async () => { throw new Error("boom"); } }));
		expect(failed.ingestLag).toBeUndefined();
		expect(rowOf(failed, "greptime").state).toBe("ok");
	});
});

describe("the corpus row", () => {
	test("reads the corpus readings and judges them against the configured thresholds", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(facts.corpus).toEqual({ enabled: true, readings: CORPUS_READINGS, thresholds: SLO_DEFAULTS, unread: null });
		expect(rowOf(facts, "corpus")).toMatchObject({ state: "ok", source: "corpus.slo" });
		const base = sources();
		const strict = await gatherFabricFacts({ ...base, config: { ...base.config, docsSlo: { freshnessS: 60, recall5: 0.6, ingestDocsPerS: 0.2 } } });
		expect(rowOf(strict, "corpus")).toMatchObject({ state: "degraded", source: "corpus.slo: breached freshness" });
	});

	test("a corpus that is off is not asked and is unconfigured", async () => {
		let asked = 0;
		const base = sources();
		const facts = await gatherFabricFacts({
			...base,
			corpus: async () => {
				asked += 1;
				return { readings: CORPUS_READINGS, unread: null };
			},
			config: { ...base.config, corpusEnabled: false },
		});
		expect(asked).toBe(0);
		expect(facts.corpus.enabled).toBe(false);
		expect(rowOf(facts, "corpus").state).toBe("unconfigured");
	});

	test("readings that miss the deadline or throw make the corpus row degraded with the reason, and the planes keep their state", async () => {
		const slow = await gatherFabricFacts({ ...sources(), corpus: () => never<CorpusSourceReading>() }, { deadlineMs: 20 });
		expect(rowOf(slow, "corpus")).toMatchObject({ state: "degraded", source: "corpus.slo: timeout" });
		expect(rowOf(slow, "greptime").state).toBe("ok");
		const broken = await gatherFabricFacts({ ...sources(), corpus: () => Promise.reject(new Error("index gone")) });
		expect(rowOf(broken, "corpus")).toMatchObject({ state: "degraded", source: "corpus.slo: failed" });
		expect(broken.corpus.readings).toEqual({ freshnessS: null, recall5: null, ingestDocsPerS: null });
	});

	test("a source that answers with a failed manifest read makes the row degraded with that reason, whatever it kept as the last reading, and a healthy read is ok", async () => {
		for (const unread of ["timeout", "failed"] as const) {
			const facts = await gatherFabricFacts({ ...sources(), corpus: async () => ({ readings: CORPUS_READINGS, unread }) });
			expect(facts.corpus).toMatchObject({ readings: CORPUS_READINGS, unread });
			expect(rowOf(facts, "corpus")).toMatchObject({ state: "degraded", source: `corpus.slo: ${unread}` });
		}
		const healthy = await gatherFabricFacts(sources());
		expect(rowOf(healthy, "corpus")).toMatchObject({ state: "ok", source: "corpus.slo" });
	});
});

describe("a stalled write on the Greptime row", () => {
	test("a write probe still waiting at its bound makes the Greptime row unavailable with the timeout reason, never ok", async () => {
		const facts = await gatherFabricFacts(
			sources({ health: () => ({ ...healthyParts(), greptime: Promise.resolve({ up: true, eventsWritable: true, writeTimedOut: true, writeUnread: false, lastProbeAt: null, lastProbeOk: null }) }) }),
		);
		const row = rowOf(facts, "greptime");
		expect(row.state).toBe("unavailable");
		expect(row.source).toBe("health().greptime: timeout");
		expect(buildFabricStatus(facts).counts.ok).toBeLessThan(FABRIC_RESOURCES.length);
	});
});

describe("the LightRAG row", () => {
	test("a configured LightRAG whose probe answers true is ok, read from planes.lightrag", async () => {
		const facts = await gatherFabricFacts(sources());
		expect(facts.services.lightrag).toEqual({
			configured: true,
			held: false,
			answered: true,
			breaker: "closed",
			degraded: false,
			source: "health().planes.lightrag",
		});
		expect(rowOf(facts, "lightrag")).toMatchObject({ state: "ok", endpointClass: "not-applicable", source: "health().planes.lightrag" });
	});

	test("a probe that answers false is unavailable, never a pass", async () => {
		const facts = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), lightrag: Promise.resolve(false) }) }));
		expect(rowOf(facts, "lightrag").state).toBe("unavailable");
		expect(rowOf(facts, "hindsight").state).toBe("ok");
	});

	test("a probe that misses the deadline is unavailable with the timeout reason, and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), lightrag: never<boolean | null>() }) }), { deadlineMs: 20 });
		const row = rowOf(facts, "lightrag");
		expect(row.state).toBe("unavailable");
		expect(row.source).toBe("health().planes.lightrag: timeout");
		expect(rowOf(facts, "hindsight").state).toBe("ok");
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a probe that throws is failed, named as such", async () => {
		const facts = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), lightrag: Promise.reject(new Error("boom")) }) }));
		expect(rowOf(facts, "lightrag")).toMatchObject({ state: "unavailable", source: "health().planes.lightrag: failed" });
	});

	test("an unconfigured LightRAG is unconfigured, and a null probe answer never makes it healthy", async () => {
		const base = sources();
		const facts = await gatherFabricFacts({
			...base,
			health: () => ({ ...healthyParts(), lightrag: Promise.resolve(null) }),
			config: { ...base.config, configured: { ...base.config.configured, lightrag: false } },
		});
		expect(rowOf(facts, "lightrag").state).toBe("unconfigured");
		expect(buildFabricStatus(facts).counts.ok).toBe(FABRIC_RESOURCES.length - 2);
	});

	test("a configured LightRAG with no probe answer (null) is unavailable, not ok", async () => {
		const facts = await gatherFabricFacts(sources({ health: () => ({ ...healthyParts(), lightrag: Promise.resolve(null) }) }));
		expect(rowOf(facts, "lightrag").state).toBe("unavailable");
	});

	test("LightRAG set and hindsight unset: the lightrag row is live and the hindsight row is unconfigured", async () => {
		const base = sources();
		const facts = await gatherFabricFacts({
			...base,
			health: () => ({ ...healthyParts(), hindsight: Promise.resolve(null) }),
			config: { ...base.config, configured: { ...base.config.configured, hindsight: false } },
		});
		expect(rowOf(facts, "lightrag").state).toBe("ok");
		expect(rowOf(facts, "hindsight").state).toBe("unconfigured");
	});

	test("the LightRAG breaker state appears on its row: open is unavailable, half-open is degraded, off reads off", async () => {
		const withBreaker = (breaker: FabricHealthView["breakers"]["lightrag"]) =>
			gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), breakers: { ...snapshot().breakers, lightrag: breaker } }) }));
		const open = await withBreaker({ state: "open" });
		expect(open.services.lightrag.breaker).toBe("open");
		expect(rowOf(open, "lightrag").state).toBe("unavailable");
		const halfOpen = await withBreaker({ state: "half-open" });
		expect(halfOpen.services.lightrag.breaker).toBe("half-open");
		expect(rowOf(halfOpen, "lightrag").state).toBe("degraded");
		const off = await withBreaker(null);
		expect(off.services.lightrag.breaker).toBe("off");
		expect(rowOf(off, "lightrag").state).toBe("ok");
	});
});

describe("E27: realm lease hints", () => {
	test("a present reading is folded into facts.realmLeases, zero counts included", async () => {
		const facts = await gatherFabricFacts(sources({ realmLeases: async () => ({ held: 3, expired: 1 }) }));
		expect(facts.realmLeases).toEqual({ held: 3, expired: 1 });
		const zero = await gatherFabricFacts(sources({ realmLeases: async () => ({ held: 0, expired: 0 }) }));
		expect(zero.realmLeases).toEqual({ held: 0, expired: 0 });
	});

	test("an absent source keeps today's facts exactly: no realmLeases key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("realmLeases" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ realmLeases: async () => null }));
		expect("realmLeases" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ realmLeases: async () => { throw new Error("boom"); } }));
		expect("realmLeases" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a source that misses the deadline is silent", async () => {
		const facts = await gatherFabricFacts(sources({ realmLeases: () => never<{ held: number; expired: number } | null>() }), { deadlineMs: 20 });
		expect("realmLeases" in facts).toBe(false);
		expect(rowOf(facts, "hindsight").state).toBe("ok");
	});
});

describe("the lease-drift source (E28)", () => {
	test("a reading is carried into the facts, zero included", async () => {
		const facts = await gatherFabricFacts(sources({ leaseDrift: async () => 2 }));
		expect(facts.leaseDrift).toEqual({ staleHeartbeat: 2 });
		const zero = await gatherFabricFacts(sources({ leaseDrift: async () => 0 }));
		expect(zero.leaseDrift).toEqual({ staleHeartbeat: 0 });
	});

	test("an absent source keeps today's facts exactly: no leaseDrift key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("leaseDrift" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ leaseDrift: async () => null }));
		expect("leaseDrift" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ leaseDrift: async () => { throw new Error("boom"); } }));
		expect("leaseDrift" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a source that misses the deadline is silent", async () => {
		const facts = await gatherFabricFacts(sources({ leaseDrift: () => never<number | null>() }), { deadlineMs: 20 });
		expect("leaseDrift" in facts).toBe(false);
		expect(rowOf(facts, "hindsight").state).toBe("ok");
	});
});

describe("the rollup-freshness source (F31)", () => {
	test("a reading is carried into the facts, empty layers included", async () => {
		const facts = await gatherFabricFacts(sources({ rollupFreshness: async () => [{ layer: "ledger", ageSeconds: 3600 }, { layer: "index", ageSeconds: 10800 }] }));
		expect(facts.rollupFreshness).toEqual({ layers: [{ layer: "ledger", ageSeconds: 3600 }, { layer: "index", ageSeconds: 10800 }] });
		const empty = await gatherFabricFacts(sources({ rollupFreshness: async () => [] }));
		expect(empty.rollupFreshness).toEqual({ layers: [] });
	});

	test("an absent source keeps today's facts exactly: no rollupFreshness key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("rollupFreshness" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ rollupFreshness: async () => null }));
		expect("rollupFreshness" in facts).toBe(false);
	});

	test("a source that misses the deadline or throws is silent, and the other rows keep their state", async () => {
		const timed = await gatherFabricFacts(sources({ rollupFreshness: () => never<Array<{ layer: string; ageSeconds: number }> | null>() }), { deadlineMs: 20 });
		expect("rollupFreshness" in timed).toBe(false);
		expect(rowOf(timed, "timescaledb-index").state).toBe("ok");
		const failed = await gatherFabricFacts(sources({ rollupFreshness: async () => { throw new Error("boom"); } }));
		expect("rollupFreshness" in failed).toBe(false);
		expect(rowOf(failed, "greptime").state).toBe("ok");
	});
});

describe("the graph-history span source (F32)", () => {
	test("a reading is carried into the facts, null fields included", async () => {
		const facts = await gatherFabricFacts(sources({ historySpan: async () => ({ rowsEstimate: 12, newestAgeSeconds: 90000 }) }));
		expect(facts.historySpan).toEqual({ rowsEstimate: 12, newestAgeSeconds: 90000 });
		const empty = await gatherFabricFacts(sources({ historySpan: async () => ({ rowsEstimate: 0, newestAgeSeconds: null }) }));
		expect(empty.historySpan).toEqual({ rowsEstimate: 0, newestAgeSeconds: null });
	});

	test("an absent source keeps today's facts exactly: no historySpan key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("historySpan" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ historySpan: async () => null }));
		expect("historySpan" in facts).toBe(false);
	});

	test("a source that misses the deadline or throws is silent, and the other rows keep their state", async () => {
		const timed = await gatherFabricFacts(sources({ historySpan: () => never<{ rowsEstimate: number | null; newestAgeSeconds: number | null } | null>() }), { deadlineMs: 20 });
		expect("historySpan" in timed).toBe(false);
		expect(rowOf(timed, "timescaledb-index").state).toBe("ok");
		const failed = await gatherFabricFacts(sources({ historySpan: async () => { throw new Error("boom"); } }));
		expect("historySpan" in failed).toBe(false);
		expect(rowOf(failed, "greptime").state).toBe("ok");
	});
});

describe("the Hindsight bank-operation snapshot (F35)", () => {
	test("a present snapshot reading is folded into facts.hindsightOps, zeros included", async () => {
		const ops = { failed: 2, pending: 5, banksWithFailures: 1, oldestLastWriteAgeSeconds: 90061 };
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), hindsightOps: ops }) }));
		expect(facts.hindsightOps).toEqual(ops);
		expect(facts.hindsightOps?.oldestLastWriteAgeSeconds).toBe(90061);
		const zero = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), hindsightOps: { failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: null } }) }));
		expect(zero.hindsightOps).toEqual({ failed: 0, pending: 0, banksWithFailures: 0, oldestLastWriteAgeSeconds: null });
	});

	test("a null snapshot reading keeps today's facts exactly: no hindsightOps key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("hindsightOps" in facts).toBe(false);
	});
});

describe("the reverify-backlog source (F36)", () => {
	test("a reading is carried into the facts, zero included", async () => {
		const facts = await gatherFabricFacts(sources({ reverifyBacklog: async () => 3 }));
		expect(facts.reverifyBacklog).toEqual({ due: 3 });
		const zero = await gatherFabricFacts(sources({ reverifyBacklog: async () => 0 }));
		expect(zero.reverifyBacklog).toEqual({ due: 0 });
	});

	test("an absent source keeps today's facts exactly: no reverifyBacklog key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("reverifyBacklog" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ reverifyBacklog: async () => null }));
		expect("reverifyBacklog" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ reverifyBacklog: async () => { throw new Error("boom"); } }));
		expect("reverifyBacklog" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a source that misses the deadline is silent", async () => {
		const facts = await gatherFabricFacts(sources({ reverifyBacklog: () => never<number | null>() }), { deadlineMs: 20 });
		expect("reverifyBacklog" in facts).toBe(false);
		expect(rowOf(facts, "hindsight").state).toBe("ok");
	});
});

describe("the cache SWR counters (F34)", () => {
	test("present counters are carried into facts.cache; absent counters keep today's shape", async () => {
		const withCounters = await gatherFabricFacts(sources({
			snapshot: () => ({ ...snapshot(), cache: { ...snapshot().cache, stale: 4, wouldServeStale: 2, refreshes: 9, coalesced: 1 } }),
		}));
		expect(withCounters.cache).toEqual({ mode: "on", hits: 9, misses: 1, errors: 0, bypasses: 0, stale: 4, wouldServeStale: 2, refreshes: 9, coalesced: 1 });
		const without = await gatherFabricFacts(sources());
		expect(without.cache).toEqual({ mode: "on", hits: 9, misses: 1, errors: 0, bypasses: 0 });
	});
});

describe("the corpus-quarantine source (G46)", () => {
	test("a reading is carried into the facts, zeros included", async () => {
		const counts = { quarantined: 2, tombstoned: 5, active: 10, changeAgeS: 60, ingestAgeS: 3600 };
		const facts = await gatherFabricFacts(sources({ corpusQuarantine: async () => counts }));
		expect(facts.corpusQuarantine).toEqual(counts);
		const zero = await gatherFabricFacts(sources({ corpusQuarantine: async () => ({ quarantined: 0, tombstoned: 0, active: 0, changeAgeS: 0, ingestAgeS: 0 }) }));
		expect(zero.corpusQuarantine).toEqual({ quarantined: 0, tombstoned: 0, active: 0, changeAgeS: 0, ingestAgeS: 0 });
	});

	test("an absent source keeps today's facts exactly: no corpusQuarantine key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("corpusQuarantine" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ corpusQuarantine: async () => null }));
		expect("corpusQuarantine" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ corpusQuarantine: async () => { throw new Error("boom"); } }));
		expect("corpusQuarantine" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});

	test("a source that misses the deadline is silent", async () => {
		const facts = await gatherFabricFacts(sources({ corpusQuarantine: () => never<{ quarantined: number; tombstoned: number; active: number; changeAgeS: number | null; ingestAgeS: number | null } | null>() }), { deadlineMs: 20 });
		expect("corpusQuarantine" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});
});

describe("the neardup stamp snapshot (G47)", () => {
	test("a present stamp is folded into facts.lastNeardup, truncated or not", async () => {
		const stamp = { compared: 12, pairs: 3, truncated: true };
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), lastNeardup: stamp }) }));
		expect(facts.lastNeardup).toEqual(stamp);
		const complete = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), lastNeardup: { compared: 4, pairs: 1, truncated: false } }) }));
		expect(complete.lastNeardup).toEqual({ compared: 4, pairs: 1, truncated: false });
	});

	test("a null stamp keeps today's facts exactly: no lastNeardup key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("lastNeardup" in facts).toBe(false);
	});
});

describe("the Anda decision-link source (G45)", () => {
	test("a reading is carried into the facts, zeros included", async () => {
		const facts = await gatherFabricFacts(sources({ andaDecisions: async () => ({ runs: 7, withTxRef: 2 }) }));
		expect(facts.andaDecisions).toEqual({ runs: 7, withTxRef: 2 });
		const zero = await gatherFabricFacts(sources({ andaDecisions: async () => ({ runs: 0, withTxRef: 0 }) }));
		expect(zero.andaDecisions).toEqual({ runs: 0, withTxRef: 0 });
	});

	test("an absent source keeps today's facts exactly: no andaDecisions key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("andaDecisions" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ andaDecisions: async () => null }));
		expect("andaDecisions" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ andaDecisions: async () => { throw new Error("boom"); } }));
		expect("andaDecisions" in facts).toBe(false);
		expect(rowOf(facts, "greptime").state).toBe("ok");
	});
});

describe("the gate-open source (G48)", () => {
	test("a reading is carried into the facts, zero included", async () => {
		const facts = await gatherFabricFacts(sources({ gateOpen: async () => 2 }));
		expect(facts.gateOpen).toEqual({ held: 2 });
		const zero = await gatherFabricFacts(sources({ gateOpen: async () => 0 }));
		expect(zero.gateOpen).toEqual({ held: 0 });
	});

	test("an absent source keeps today's facts exactly: no gateOpen key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("gateOpen" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ gateOpen: async () => null }));
		expect("gateOpen" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ gateOpen: async () => { throw new Error("boom"); } }));
		expect("gateOpen" in facts).toBe(false);
		expect(rowOf(facts, "timescaledb-index").state).toBe("ok");
	});
});

describe("the anchor-verify stamp (G49)", () => {
	test("a stamp two hours before checkedAt ages to two hours, verdict flags carried", async () => {
		const atMs = Date.parse(NOW) - 2 * 3_600_000;
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), anchorVerify: { atMs, ok: true, trusted: true } }) }));
		expect(facts.anchorVerify).toEqual({ ageHours: 2, ok: true, trusted: true });
	});

	test("a failed, untrusted stamp carries both flags", async () => {
		const atMs = Date.parse(NOW) - 30 * 60_000;
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), anchorVerify: { atMs, ok: false, trusted: false } }) }));
		expect(facts.anchorVerify).toEqual({ ageHours: 0.5, ok: false, trusted: false });
	});

	test("a future stamp clamps to zero age", async () => {
		const atMs = Date.parse(NOW) + 3_600_000;
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), anchorVerify: { atMs, ok: true, trusted: false } }) }));
		expect(facts.anchorVerify).toEqual({ ageHours: 0, ok: true, trusted: false });
	});

	test("a null stamp keeps today's facts exactly: no anchorVerify key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("anchorVerify" in facts).toBe(false);
	});
});

describe("the anda-health snapshot (F37+H58+H60)", () => {
	test("a present andaHealth carries the widened probe-gate and last-run fields into the facts", async () => {
		const andaHealth = { persistFailures: 1, ledgerFailed: 2, parityQueries: 9, worstRecallAtK: 0.4, probeGate: { checks: 12, skips: 12 }, lastRunState: "error" };
		const facts = await gatherFabricFacts(sources({ snapshot: () => ({ ...snapshot(), andaHealth }) }));
		expect(facts.andaHealth).toEqual(andaHealth);
	});

	test("a null andaHealth keeps today's facts exactly: no andaHealth key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("andaHealth" in facts).toBe(false);
	});
});

describe("the pending skill proposals source (H51)", () => {
	test("a count folds to facts.skillsProposed.pending", async () => {
		const facts = await gatherFabricFacts(sources({ skillsProposed: async () => 3 }));
		expect(facts.skillsProposed).toEqual({ pending: 3 });
	});

	test("an absent source keeps today's facts exactly: no skillsProposed key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("skillsProposed" in facts).toBe(false);
	});

	test("a null count keeps today's facts exactly: no skillsProposed key", async () => {
		const facts = await gatherFabricFacts(sources({ skillsProposed: async () => null }));
		expect("skillsProposed" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ skillsProposed: async () => { throw new Error("boom"); } }));
		expect("skillsProposed" in facts).toBe(false);
		expect(rowOf(facts, "timescaledb-index").state).toBe("ok");
	});
});

describe("the Greptime write-probe age (H53)", () => {
	test("a probe 120s before checkedAt ages to 120 seconds, verdict carried", async () => {
		const facts = await gatherFabricFacts(sources({
			health: () => ({ ...healthyParts(), greptime: Promise.resolve({ up: true, eventsWritable: true, writeTimedOut: false, writeUnread: false, lastProbeAt: Date.parse(NOW) - 120_000, lastProbeOk: true }) }),
		}));
		expect(facts.greptimeWriteProbe).toEqual({ ok: true, ageSeconds: 120 });
	});

	test("a failed probe carries ok false with its age", async () => {
		const facts = await gatherFabricFacts(sources({
			health: () => ({ ...healthyParts(), greptime: Promise.resolve({ up: true, eventsWritable: true, writeTimedOut: false, writeUnread: false, lastProbeAt: Date.parse(NOW) - 30_000, lastProbeOk: false }) }),
		}));
		expect(facts.greptimeWriteProbe).toEqual({ ok: false, ageSeconds: 30 });
	});

	test("no probe yet keeps today's facts exactly: no greptimeWriteProbe key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("greptimeWriteProbe" in facts).toBe(false);
	});
});

describe("the shared-context source (H56)", () => {
	test("a reading is carried into the facts as keys, truncated or not, zero included", async () => {
		const facts = await gatherFabricFacts(sources({ sharedContextKeys: async () => ({ count: 12, truncated: true }) }));
		expect(facts.sharedContext).toEqual({ keys: 12, truncated: true });
		const complete = await gatherFabricFacts(sources({ sharedContextKeys: async () => ({ count: 3, truncated: false }) }));
		expect(complete.sharedContext).toEqual({ keys: 3, truncated: false });
		const zero = await gatherFabricFacts(sources({ sharedContextKeys: async () => ({ count: 0, truncated: false }) }));
		expect(zero.sharedContext).toEqual({ keys: 0, truncated: false });
	});

	test("an absent source keeps today's facts exactly: no sharedContext key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("sharedContext" in facts).toBe(false);
	});

	test("a null answer is silent", async () => {
		const facts = await gatherFabricFacts(sources({ sharedContextKeys: async () => null }));
		expect("sharedContext" in facts).toBe(false);
	});

	test("a source that throws is silent and the other rows keep their state", async () => {
		const facts = await gatherFabricFacts(sources({ sharedContextKeys: async () => { throw new Error("boom"); } }));
		expect("sharedContext" in facts).toBe(false);
		expect(rowOf(facts, "dragonfly").state).toBe("ok");
	});
});

describe("the warehouse coverage source (D2)", () => {
	test("the newest ingested stamp ages against checkedAt, with the total carried through", async () => {
		const facts = await gatherFabricFacts(sources({ warehouseCoverage: async () => ({ newestIngestedAt: "2026-10-20T00:00:00.000Z", totalRows: 4321 }) }));
		expect(facts.warehouse).toEqual({ newestIngestedAt: "2026-10-20T00:00:00.000Z", lagSeconds: 86400, totalRows: 4321, thresholdS: 86400, andaRecallWorst: null });
	});

	test("the config view's freshness bound is carried into facts.warehouse.thresholdS", async () => {
		const base = sources({ warehouseCoverage: async () => ({ newestIngestedAt: "2026-10-20T23:59:00.000Z", totalRows: 7 }) });
		const facts = await gatherFabricFacts({ ...base, config: { ...base.config, databendFreshnessS: 60 } });
		expect(facts.warehouse).toEqual({ newestIngestedAt: "2026-10-20T23:59:00.000Z", lagSeconds: 60, totalRows: 7, thresholdS: 60, andaRecallWorst: null });
	});

	test("an absent source keeps today's facts exactly: no warehouse key", async () => {
		const facts = await gatherFabricFacts(sources());
		expect("warehouse" in facts).toBe(false);
	});

	test("a null answer (unconfigured) and a thrown read are silent", async () => {
		const unconfigured = await gatherFabricFacts(sources({ warehouseCoverage: async () => null }));
		expect("warehouse" in unconfigured).toBe(false);
		const broken = await gatherFabricFacts(sources({ warehouseCoverage: async () => { throw new Error("boom"); } }));
		expect("warehouse" in broken).toBe(false);
	});

	test("no ingested rows yet reads lag null inside a present warehouse reading", async () => {
		const facts = await gatherFabricFacts(sources({ warehouseCoverage: async () => ({ newestIngestedAt: null, totalRows: 0 }) }));
		expect(facts.warehouse).toEqual({ newestIngestedAt: null, lagSeconds: null, totalRows: 0, thresholdS: 86400, andaRecallWorst: null });
	});

	test("the worst scored recall rides along; a non-finite reading reads null", async () => {
		const facts = await gatherFabricFacts(sources({ warehouseCoverage: async () => ({ newestIngestedAt: "2026-10-20T00:00:00.000Z", totalRows: 9, andaRecallWorst: 0.42 }) }));
		expect(facts.warehouse?.andaRecallWorst).toBe(0.42);
		const broken = await gatherFabricFacts(sources({ warehouseCoverage: async () => ({ newestIngestedAt: "2026-10-20T00:00:00.000Z", totalRows: 9, andaRecallWorst: Number.NaN }) }));
		expect(broken.warehouse?.andaRecallWorst).toBeNull();
	});
});
