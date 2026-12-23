import { describe, expect, test } from "bun:test";
import { CLOUD_STORES, type CloudStates, DATA_CLASSES, type DataClass, PLACEMENT, type Residency, TODAY, isCloudStore, placeRoute, placementProblem, routeDataClass, routeRecall, skippedForOutage, type PlaneStates } from "./dataplane-router.ts";

const ALL_OK: PlaneStates = { qdrant: "ok", redpanda: "ok", clickhouse: "ok" };

describe("routeDataClass", () => {
	test("router off: every class keeps today's route whatever the planes say", () => {
		for (const c of DATA_CLASSES) expect(routeDataClass(c, ALL_OK, { enabled: false })).toEqual({ dataClass: c, stores: TODAY[c], reason: "router-off" });
	});
	test("router on but every new plane off, unknown or unavailable: today's route for every class", () => {
		for (const state of ["unknown", "unavailable", "degraded"] as const) {
			for (const c of DATA_CLASSES) expect(routeDataClass(c, { qdrant: state, redpanda: state, clickhouse: state }, { enabled: true }).stores).toEqual(TODAY[c]);
		}
		for (const c of DATA_CLASSES) expect(routeDataClass(c, {}, { enabled: true }).stores).toEqual(TODAY[c]);
	});
	test("an ok plane is prepended and today's stores stay as fallbacks", () => {
		expect(routeDataClass("vector-recall", ALL_OK, { enabled: true })).toEqual({ dataClass: "vector-recall", stores: ["qdrant", "lightrag", "hindsight"], reason: "plane-ok" });
		expect(routeDataClass("cdc-stream", ALL_OK, { enabled: true }).stores).toEqual(["redpanda", "nats-outbox"]);
		expect(routeDataClass("telemetry-olap", ALL_OK, { enabled: true }).stores).toEqual(["clickhouse", "databend"]);
	});
	test("a plane that goes down falls through to today's route, class by class", () => {
		const r = routeDataClass("vector-recall", { qdrant: "degraded", redpanda: "ok", clickhouse: "ok" }, { enabled: true });
		expect(r).toEqual({ dataClass: "vector-recall", stores: TODAY["vector-recall"], reason: "plane-not-ok" });
		expect(routeDataClass("cdc-stream", { qdrant: "degraded", redpanda: "ok" }, { enabled: true }).stores[0]).toBe("redpanda");
	});
	test("authoritative and queue classes can never be re-routed by any input", () => {
		for (const c of ["ledger"] as const) expect(routeDataClass(c, ALL_OK, { enabled: true })).toEqual({ dataClass: c, stores: TODAY[c], reason: "authoritative" });
		expect(routeDataClass("cache", ALL_OK, { enabled: true })).toEqual({ dataClass: "cache", stores: TODAY.cache, reason: "no-candidate" });
		expect(routeDataClass("event-queue", ALL_OK, { enabled: true })).toEqual({ dataClass: "event-queue", stores: ["nats"], reason: "no-candidate" });
		expect(TODAY.ledger).toEqual(["greptime"]);
		expect(TODAY.cache).toEqual(["dragonfly"]);
	});
});

describe("placeRoute (XFD-22)", () => {
	const ALL_UP: CloudStates = Object.fromEntries(CLOUD_STORES.map((store) => [store, "ok"]));
	const RESIDENCIES: readonly Residency[] = ["local-only", "derived-cloud-ok", "cloud-ok"];
	const today = (dataClass: DataClass) => ({ dataClass, stores: TODAY[dataClass] });

	test("matrix: a local-only or authoritative class never gets a cloud store, even from a policy that names every one", () => {
		for (const dataClass of DATA_CLASSES) {
			for (const residency of RESIDENCIES) {
				for (const access of ["read", "write"] as const) {
					const { stores } = placeRoute(today(dataClass), ALL_UP, { access, policy: { dataClass, residency, stores: [...CLOUD_STORES, ...TODAY[dataClass]] } });
					// Today's placement is the ceiling: only these three classes may read a hosted copy, none may write one, and a policy can only narrow that.
					const allowed = ["telemetry-olap", "cache", "index-read"].includes(dataClass) && residency !== "local-only" && access === "read";
					expect({ dataClass, residency, access, cloud: stores.some(isCloudStore) }).toEqual({ dataClass, residency, access, cloud: allowed });
					// The local route is always there, in order, at the end.
					expect(stores.slice(-TODAY[dataClass].length)).toEqual([...TODAY[dataClass]]);
				}
			}
		}
	});

	test("a caller policy cannot widen past its class or today's placement ceiling", () => {
		// Mismatched class: an index-read policy must not route presence reads to a cloud store.
		expect(placeRoute(today("presence"), ALL_UP, { policy: { dataClass: "index-read", residency: "derived-cloud-ok", stores: ["timescaledb-cloud", "dragonfly"] } })).toEqual({ dataClass: "presence", stores: ["dragonfly"], reason: "policy-mismatch" });
		// Presence is local-only in PLACEMENT, so even a cloud-ok policy naming spacetimedb-cloud stays local.
		expect(placeRoute(today("presence"), ALL_UP, { policy: { dataClass: "presence", residency: "cloud-ok", stores: ["spacetimedb-cloud", "dragonfly"] } })).toEqual({ dataClass: "presence", stores: ["dragonfly"], reason: "local-only" });
		// index-read's ceiling is derived-cloud-ok, so a cloud-ok policy still keeps writes local.
		expect(placeRoute(today("index-read"), ALL_UP, { access: "write", policy: { dataClass: "index-read", residency: "cloud-ok", stores: ["timescaledb-cloud", "timescaledb"] } }).reason).toBe("local-writes");
	});

	test("a local store the class may never use is dropped from the incoming route (F-4)", () => {
		expect(placeRoute({ dataClass: "ledger", stores: ["qdrant"] }, ALL_UP)).toEqual({ dataClass: "ledger", stores: ["greptime"], reason: "local-only" });
	});

	test("a cloud store already in the incoming route is dropped for a local-only class", () => {
		expect(placeRoute({ dataClass: "ledger", stores: ["databend-cloud", "greptime"] }, ALL_UP)).toEqual({ dataClass: "ledger", stores: ["greptime"], reason: "local-only" });
	});

	test("today's placement is sound, and a contradictory policy is named", () => {
		for (const dataClass of DATA_CLASSES) expect(placementProblem(PLACEMENT[dataClass])).toBeNull();
		expect(placementProblem({ dataClass: "index", residency: "derived-cloud-ok", stores: ["timescaledb"] })).toContain("authoritative");
		expect(placementProblem({ dataClass: "presence", residency: "local-only", stores: ["spacetimedb-cloud"] })).toContain("local-only");
	});

	test("reads use an ok cloud store first, any other state and every write stay local", () => {
		expect(placeRoute(today("index-read"), ALL_UP)).toEqual({ dataClass: "index-read", stores: ["timescaledb-cloud", "timescaledb"], reason: "cloud-ok" });
		expect(placeRoute(today("telemetry-olap"), ALL_UP).stores).toEqual(["databend-cloud", "databend"]);
		expect(placeRoute(today("cache"), ALL_UP).stores).toEqual(["dragonfly-cloud", "dragonfly"]);
		expect(placeRoute(today("index-read"), ALL_UP, { access: "write" })).toMatchObject({ stores: ["timescaledb"], reason: "local-writes" });
		for (const state of ["unknown", "degraded", "unavailable", "unconfigured"] as const) {
			expect(placeRoute(today("index-read"), { "timescaledb-cloud": state })).toMatchObject({ stores: ["timescaledb"], reason: "cloud-not-ok" });
		}
		expect(placeRoute(today("index-read"), {}).reason).toBe("cloud-not-ok");
		expect(placeRoute(today("telemetry-olap"), ALL_UP, { policy: { dataClass: "telemetry-olap", residency: "cloud-ok", stores: ["databend"] } }).reason).toBe("policy-narrowed");
	});

	test("the new authoritative classes are never re-routed by the v1.18 router either", () => {
		for (const c of ["index", "coordination"] as const) expect(routeDataClass(c, ALL_OK, { enabled: true })).toEqual({ dataClass: c, stores: ["timescaledb"], reason: "authoritative" });
	});
});

describe("routeRecall (XFD-65)", () => {
	test("router off: every store is asked whatever its state", () => {
		expect(routeRecall({ qdrant: "unavailable" }, { enabled: false })).toEqual({ stores: ["qdrant", "lightrag", "anda"], skipped: [] });
	});
	test("an unavailable row is skipped with its reason and the others stay", () => {
		expect(routeRecall({ qdrant: "unavailable", lightrag: "ok", anda: "ok" }, { enabled: true })).toEqual({ stores: ["lightrag", "anda"], skipped: [{ store: "qdrant", reason: "unavailable" }] });
	});
	test("a degraded store is still asked, so a half-open breaker can close", () => {
		expect(routeRecall({ qdrant: "degraded", lightrag: "degraded", anda: "degraded" }, { enabled: true })).toEqual({ stores: ["qdrant", "lightrag", "anda"], skipped: [] });
	});
	test("every store down: all are skipped, each with its own reason; no reading is unknown", () => {
		expect(routeRecall({ qdrant: "unavailable", lightrag: "unconfigured" }, { enabled: true })).toEqual({
			stores: [],
			skipped: [
				{ store: "qdrant", reason: "unavailable" },
				{ store: "lightrag", reason: "unconfigured" },
				{ store: "anda", reason: "unknown" },
			],
		});
	});
	test("an outage keeps an answer out of the caches; a store that is only unconfigured does not", () => {
		for (const reason of ["unavailable", "unknown"] as const) expect(skippedForOutage([{ store: "lightrag", reason: "unconfigured" }, { store: "qdrant", reason }])).toBe(true);
		expect(skippedForOutage([{ store: "lightrag", reason: "unconfigured" }])).toBe(false);
		expect(skippedForOutage(undefined)).toBe(false);
	});
});
