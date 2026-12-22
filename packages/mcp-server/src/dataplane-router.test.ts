import { describe, expect, test } from "bun:test";
import { DATA_CLASSES, TODAY, routeDataClass, routeRecall, skippedForOutage, type PlaneStates } from "./dataplane-router.ts";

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
		for (const c of ["ledger", "cache"] as const) expect(routeDataClass(c, ALL_OK, { enabled: true })).toEqual({ dataClass: c, stores: TODAY[c], reason: "authoritative" });
		expect(routeDataClass("event-queue", ALL_OK, { enabled: true })).toEqual({ dataClass: "event-queue", stores: ["nats"], reason: "no-candidate" });
		expect(TODAY.ledger).toEqual(["greptime"]);
		expect(TODAY.cache).toEqual(["dragonfly"]);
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
