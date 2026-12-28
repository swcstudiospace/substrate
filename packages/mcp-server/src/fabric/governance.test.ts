/**
 * Phase 137 (XFD-85…90): showback rows carry counts/bytes and never a price,
 * the residency inventory classifies every store in the existing registry,
 * every plane call over the fakes leaves an audit record in the closed outcome
 * vocabulary with no secret text, and the retention dry run lists candidates
 * with their gate state while deleting nothing.
 */
import { describe, expect, test } from "bun:test";
import { planRetention } from "../loop-retention.ts";
import { createFakeClickHousePort, ClickHousePlane } from "../planes/clickhouse.ts";
import { createFakeQdrantPort, QdrantPlane } from "../planes/qdrant.ts";
import { createFakeRedpandaPort, RedpandaPlane } from "../planes/redpanda.ts";
import { NatsPlane, type NatsPort } from "../planes/nats.ts";
import { FakeGate } from "../planes/plane-kit.ts";
import { healthyFacts, unconfiguredFacts } from "./fixtures.ts";
import { DATA_CLASSES, PLACEMENT } from "../dataplane-router.ts";
import { CloudPlane } from "../planes/cloud.ts";
import { buildFabricStatus } from "./status.ts";
import {
	AUDIT_OUTCOMES,
	auditRecordForResult,
	buildShowbackRows,
	dryRunExpiry,
	egressOf,
	RETENTION_TABLE,
	residencyInventory,
	STORE_CLASSIFICATION,
	placementResidency,
	UnclassifiedStoreError,
	UNREGISTERED_STORES,
	showbackRow,
	showbackRowFromSnapshot,
} from "./governance.ts";
import { FABRIC_RESOURCES } from "./types.ts";

describe("showback rows (XFD-85)", () => {
	test("counts and bytes appear, and the row is never priced", () => {
		expect(buildShowbackRows([{ plane: "qdrant", requests: 12, bytesIn: 400, bytesOut: 900 }])).toEqual([
			{ plane: "qdrant", requests: 12, bytesIn: 400, bytesOut: 900, priced: false },
		]);
	});

	test("an unmeasured or impossible count is null, never a fabricated zero or price", () => {
		const row = showbackRow({ plane: "nats", requests: Number.NaN, bytesIn: -1, bytesOut: null });
		expect(row).toEqual({ plane: "nats", requests: null, bytesIn: null, bytesOut: null, priced: false });
		expect(Object.keys(row).sort()).toEqual(["bytesIn", "bytesOut", "plane", "priced", "requests"]);
	});

	test("skipped calls are never counted as requests (an off plane serves nothing)", () => {
		expect(showbackRowFromSnapshot("qdrant", { mode: "off", probe: null, lastCall: null, breaker: "closed", succeeded: 2, failed: 1, skipped: 100 })).toEqual({
			plane: "qdrant",
			requests: 3,
			bytesIn: null,
			bytesOut: null,
			priced: false,
		});
		expect(showbackRowFromSnapshot("qdrant", { mode: "off", probe: null, lastCall: null, breaker: "closed", succeeded: 0, failed: 0, skipped: 50 }).requests).toBe(0);
	});

	test("a plane snapshot counts every settled call as a request and measures no bytes", async () => {
		const plane = new QdrantPlane({ mode: "shadow", port: createFakeQdrantPort() });
		await plane.getCollection("c");
		expect(showbackRowFromSnapshot("qdrant", plane.snapshot())).toEqual({
			plane: "qdrant",
			requests: 1,
			bytesIn: null,
			bytesOut: null,
			priced: false,
		});
	});
});

describe("residency inventory (XFD-86 minimal)", () => {
	test("every store in the existing registry is classified, and the ledger and index are authoritative", () => {
		const rows = residencyInventory(healthyFacts());
		expect(rows.map((row) => row.resource)).toEqual([...FABRIC_RESOURCES, ...UNREGISTERED_STORES]);
		for (const row of rows) expect(STORE_CLASSIFICATION[row.resource]).toBe(row.storeClass);
		expect(rows.find((row) => row.resource === "greptime")).toMatchObject({ storeClass: "authoritative", egress: "tailscale" });
		expect(rows.find((row) => row.resource === "timescaledb-index")).toMatchObject({ storeClass: "authoritative", egress: "none-loopback" });
		expect(rows.find((row) => row.resource === "databend")).toMatchObject({ storeClass: "derived", egress: "none-loopback" });
		// Configured non-DB stores with no named endpoint class read unknown egress, never an invented direct-internet.
		expect(rows.find((row) => row.resource === "hindsight")?.egress).toBe("unknown");
		expect(rows.find((row) => row.resource === "lightrag")?.egress).toBe("unknown");
		expect(rows.find((row) => row.resource === "tailscale-proxy")?.egress).toBe("tailscale");
		expect(rows.find((row) => row.resource === "corpus")?.egress).toBe("unknown");
	});

	test("a configured store with an absent/null endpoint class reads unknown egress, never unconfigured", () => {
		const rows = residencyInventory(healthyFacts({ endpoints: {}, anda: { endpointClass: null, version: null, latencyMs: null, lifecycle: "unconfigured" }, hindsightEndpoint: null, lightragEndpoint: null }));
		expect(rows.find((row) => row.resource === "greptime")?.egress).toBe("unknown");
		expect(rows.find((row) => row.resource === "hindsight")?.egress).toBe("unknown");
		expect(rows.find((row) => row.resource === "lightrag")?.egress).toBe("unknown");
		// Null tei/anda/databend classes with a configured service are configured-but-unclassifiable: unknown.
		const base = healthyFacts();
		const configuredNull = residencyInventory({ ...base, tei: { ...base.tei, endpointClass: null }, anda: { ...base.anda, endpointClass: null }, databend: { ...base.databend, endpointClass: null }, services: { ...base.services, anda: { ...base.services.anda, configured: true } } });
		expect(configuredNull.find((row) => row.resource === "tei")?.egress).toBe("unknown");
		expect(configuredNull.find((row) => row.resource === "anda")?.egress).toBe("unknown");
		expect(configuredNull.find((row) => row.resource === "databend")?.egress).toBe("unknown");
	});

	test("proxy egress reads the proxy's own class: a direct sibling stays tailscale, all-loopback reads unknown (proxy may serve non-DB planes)", () => {
		expect(residencyInventory(healthyFacts({ endpoints: { greptime: "proxy", postgres: "direct", dragonfly: "loopback" } })).find((row) => row.resource === "tailscale-proxy")?.egress).toBe("tailscale");
		expect(residencyInventory(healthyFacts({ endpoints: { greptime: "loopback", postgres: "loopback", dragonfly: "loopback" } })).find((row) => row.resource === "tailscale-proxy")?.egress).toBe("unknown");
	});

	test("an unconfigured store egresses nowhere, and a direct endpoint is direct-internet", () => {
		expect(residencyInventory({ ...unconfiguredFacts(), storeEndpoints: {} }).every((row) => row.egress === "unconfigured")).toBe(true);
		expect(egressOf("direct")).toBe("direct-internet");
		expect(egressOf(undefined)).toBe("unconfigured");
		expect(egressOf("bogus" as never)).toBe("unknown");
	});
});

describe("residency under placement (XFD-86)", () => {
	test("every PLACEMENT data class has a class, and every store it may name has a class and an egress", () => {
		const facts = { ...healthyFacts(), storeEndpoints: { qdrant: "loopback", "timescaledb-cloud": "cloud-tls", nats: null } } as const;
		const rows = placementResidency(residencyInventory(facts));
		expect(rows.map((row) => row.dataClass).sort()).toEqual([...DATA_CLASSES].sort());
		for (const row of rows) {
			expect(row.stores.map((entry) => entry.store)).toEqual([...PLACEMENT[row.dataClass].stores]);
			for (const entry of row.stores) expect(["none-loopback", "tailscale", "direct-internet", "unconfigured", "unknown"]).toContain(entry.egress);
		}
		expect(rows.find((row) => row.dataClass === "ledger")).toMatchObject({ residency: "local-only", storeClass: "authoritative" });
		expect(rows.find((row) => row.dataClass === "index-read")?.stores).toEqual([
			{ store: "timescaledb-cloud", storeClass: "derived", egress: "direct-internet" },
			{ store: "timescaledb", storeClass: "authoritative", egress: "none-loopback" },
		]);
		expect(rows.find((row) => row.dataClass === "vector-recall")?.stores[0]).toEqual({ store: "qdrant", storeClass: "derived", egress: "none-loopback" });
		expect(rows.find((row) => row.dataClass === "telemetry-olap")?.stores.find((entry) => entry.store === "clickhouse")?.egress).toBe("unconfigured");
	});

	test("a store nobody classified fails instead of being guessed", () => {
		const placement = { ledger: { dataClass: "ledger", residency: "local-only", stores: ["mystery" as never] } } as const;
		expect(() => placementResidency([], placement)).toThrow(UnclassifiedStoreError);
	});

	test("status serves the view only when the store endpoints were gathered", () => {
		expect(buildFabricStatus(healthyFacts()).residency).toBeUndefined();
		expect(buildFabricStatus({ ...healthyFacts(), storeEndpoints: {} }).residency?.placement).toHaveLength(DATA_CLASSES.length);
	});
});

describe("cloud-plane audit hook (XFD-88)", () => {
	const cloudPlane = (records: unknown[], probePort: () => Promise<void>) =>
		new CloudPlane({ name: "databend-cloud", mode: "enforce", endpointClass: "cloud-tls", probePort, closePort: async () => {}, audit: (plane, result) => records.push(auditRecordForResult(plane, result)) });

	test("a failed cloud call leaves exactly the plane and the outcome", async () => {
		const records: unknown[] = [];
		await cloudPlane(records, async () => {}).read(async () => {
			throw new Error("https://user:secret@warehouse.example refused");
		});
		expect(records).toEqual([{ plane: "databend-cloud", outcome: "failed-error" }]);
	});

	test("a probe records as a probe and a read as a success", async () => {
		const records: unknown[] = [];
		const plane = cloudPlane(records, async () => {});
		await plane.probe();
		await plane.read(async () => 1);
		expect(records).toEqual([
			{ plane: "databend-cloud", outcome: "probed-ok" },
			{ plane: "databend-cloud", outcome: "succeeded" },
		]);
	});
});

describe("measured bytes (XFD-85)", () => {
	test("a plane that knows its payload sizes reports them on its showback row", async () => {
		const plane = new RedpandaPlane({ mode: "shadow", port: createFakeRedpandaPort() });
		await plane.publish("fabric-events", { key: "k", value: "héllo", dedupeKey: "d" });
		expect(showbackRowFromSnapshot("redpanda", plane.snapshot())).toMatchObject({ requests: 1, bytesIn: 6, bytesOut: null });
	});
});

describe("audit-record completeness over the plane fakes (XFD-88)", () => {
	const rigs = [
		{
			name: "qdrant",
			make: (mode: "off" | "shadow") => {
				const port = createFakeQdrantPort();
				const plane = new QdrantPlane({ mode, port, deadlineMs: 25 });
				return { plane, port, call: () => plane.getCollection("c") };
			},
		},
		{
			name: "redpanda",
			make: (mode: "off" | "shadow") => {
				const port = createFakeRedpandaPort();
				const plane = new RedpandaPlane({ mode, port, deadlineMs: 25 });
				return { plane, port, call: () => plane.publish("fabric-x", { key: "k", value: "v", dedupeKey: "d" }) };
			},
		},
		{
			name: "clickhouse",
			make: (mode: "off" | "shadow") => {
				const port = createFakeClickHousePort();
				const plane = new ClickHousePlane({ mode, port, deadlineMs: 25 });
				return { plane, port, call: () => plane.insertRows("substrate_t", [{ a: 1 }]) };
			},
		},
		{
			name: "nats",
			make: (mode: "off" | "shadow") => {
				const gate = new FakeGate();
				const port: NatsPort = {
					publish: () => gate.gate(),
					pull: async () => {
						await gate.gate();
						return [];
					},
					lastOnSubject: async () => {
						await gate.gate();
						return null;
					},
					probe: () => gate.gate(),
					close: async () => {},
				};
				const plane = new NatsPlane({ mode, port, deadlineMs: 25 });
				return { plane, port: gate, call: () => plane.publish("fabric.a.b", { key: "k", value: "v" }, { dedupeKey: "d" }) };
			},
		},
	];

	for (const { name, make } of rigs) {
		test(`${name}: succeeded, failed-error, failed-timeout, failed-breaker-open and skipped-off each leave a closed-vocabulary record with no error text`, async () => {
			const records: string[] = [];
			const record = (result: unknown) => {
				const row = auditRecordForResult(name, result as Parameters<typeof auditRecordForResult>[1]);
				expect(AUDIT_OUTCOMES).toContain(row.outcome);
				expect(Object.keys(row).sort()).toEqual(["outcome", "plane"]);
				records.push(JSON.stringify(row));
				return row;
			};

			const on = make("shadow");
			expect(record(await on.call()).outcome).toBe("succeeded");
			on.port.failNext(1);
			expect(record(await on.call()).outcome).toBe("failed-error");
			on.port.hangNext();
			expect(record(await on.call()).outcome).toBe("failed-timeout");
			expect(record(await on.plane.probe()).outcome).toBe("probed-ok");

			// Drive the breaker open through the real plane: failures until a call
			// settles via the open breaker without touching the port.
			let breakerOutcome: string | undefined;
			for (let i = 0; i < 12 && breakerOutcome === undefined; i += 1) {
				on.port.failNext(1);
				const callsBefore = on.port.calls;
				const outcome = record(await on.call()).outcome;
				if (outcome === "failed-breaker-open") {
					breakerOutcome = outcome;
					expect(on.port.calls).toBe(callsBefore);
				} else {
					expect(outcome).toBe("failed-error");
				}
			}
			expect(breakerOutcome).toBe("failed-breaker-open");

			const off = make("off");
			expect(record(await off.call()).outcome).toBe("skipped-off");
			expect(off.port.calls).toBe(0);

			for (const text of records) {
				expect(text).not.toContain("fake port failure");
				expect(text).not.toMatch(/https?:|api[_-]?key|password|bearer/i);
			}
		});
	}
});

describe("audit records for mis-typed runtime results (XFD-88)", () => {
	test("null, non-object, ok-less and reason-less failures are failed-error, never a throw", () => {
		expect(auditRecordForResult("qdrant", null as never)).toEqual({ plane: "qdrant", outcome: "failed-error" });
		expect(auditRecordForResult("qdrant", "boom" as never)).toEqual({ plane: "qdrant", outcome: "failed-error" });
		expect(auditRecordForResult("qdrant", {} as never)).toEqual({ plane: "qdrant", outcome: "failed-error" });
		expect(auditRecordForResult("qdrant", { ok: false } as never)).toEqual({ plane: "qdrant", outcome: "failed-error" });
		expect(auditRecordForResult("qdrant", { ok: false, outcome: "failed" } as never)).toEqual({ plane: "qdrant", outcome: "failed-error" });
		expect(auditRecordForResult("qdrant", { ok: false, outcome: "failed", reason: "timeout" })).toEqual({ plane: "qdrant", outcome: "failed-timeout" });
		// A mis-typed outcome must not mask a named failure reason.
		expect(auditRecordForResult("qdrant", { ok: false, outcome: "skipped", reason: "timeout" } as never)).toEqual({ plane: "qdrant", outcome: "failed-timeout" });
		expect(auditRecordForResult("qdrant", { ok: false, outcome: "skipped", reason: "breaker-open" } as never)).toEqual({ plane: "qdrant", outcome: "failed-breaker-open" });
		expect(auditRecordForResult("qdrant", { ok: false, outcome: "skipped", reason: "off" } as never)).toEqual({ plane: "qdrant", outcome: "skipped-off" });
	});
});

describe("audit records for bare probe successes (XFD-88)", () => {
	test("a carried value or a non-probe outcome is a succeeded call; only a valueless probe is probed-ok", () => {
		expect(auditRecordForResult("tei", { ok: true })).toEqual({ plane: "tei", outcome: "succeeded" });
		expect(auditRecordForResult("qdrant", { ok: true, value: undefined, outcome: "probed" } as never)).toEqual({ plane: "qdrant", outcome: "probed-ok" });
		expect(auditRecordForResult("qdrant", { ok: true, value: 1, outcome: "probed" } as never)).toEqual({ plane: "qdrant", outcome: "succeeded" });
		for (const falsy of [0, false, ""]) {
			expect(auditRecordForResult("qdrant", { ok: true, value: falsy, outcome: "probed" } as never)).toEqual({ plane: "qdrant", outcome: "probed-ok" });
			expect(auditRecordForResult("qdrant", { ok: true, value: falsy } as never)).toEqual({ plane: "qdrant", outcome: "succeeded" });
		}
		expect(auditRecordForResult("qdrant", { ok: true, outcome: "probed" })).toEqual({ plane: "qdrant", outcome: "probed-ok" });
		expect(auditRecordForResult("qdrant", { ok: true, value: 1 })).toEqual({ plane: "qdrant", outcome: "succeeded" });
		expect(auditRecordForResult("nats", { ok: true, value: 1, outcome: "published" } as never)).toEqual({ plane: "nats", outcome: "succeeded" });
		expect(auditRecordForResult("nats", { ok: true, outcome: "published" } as never)).toEqual({ plane: "nats", outcome: "succeeded" });
		expect(auditRecordForResult("qdrant", { ok: true, outcome: "deleted" } as never)).toEqual({ plane: "qdrant", outcome: "succeeded" });
	});
});

describe("retention table and dry-run expiry (XFD-89)", () => {
	const candidates = [
		{ plane: "ledger", id: "2026-01-01", ageDays: 200 },
		{ plane: "index", id: "sweep-class-a", ageDays: 200 },
		{ plane: "dragonfly", id: "cache-key", ageDays: 200 },
	];
	const blockedPlan = () =>
		planRetention({
			expiringDays: ["2026-01-01"],
			verifiedDays: [],
			archived: [{ hour: "2026-01-01T00", root: "root-a", eventCount: 3 }],
			anchored: [{ hour: "2026-01-01T00", root: "root-b" }],
		});
	const openPlan = () =>
		planRetention({
			expiringDays: ["2026-01-01"],
			verifiedDays: ["2026-01-01"],
			archived: [{ hour: "2026-01-01T00", root: "root-a", eventCount: 3 }],
			anchored: [{ hour: "2026-01-01T00", root: "root-a" }],
		});

	test("the table names a TTL and gate per plane that exists, ledger behind the archive gate", () => {
		expect(RETENTION_TABLE.find((row) => row.plane === "greptime")).toEqual({ plane: "greptime", ttl: "180d", gate: "ledger-archive" });
		expect(RETENTION_TABLE.find((row) => row.plane === "timescaledb-index")?.gate).toBe("per-plane-flag");
		for (const resource of FABRIC_RESOURCES) {
			const row = RETENTION_TABLE.find((entry) => entry.plane === resource);
			expect(row, `RETENTION_TABLE row for ${resource}`).toBeDefined();
			expect(["ledger-archive", "per-plane-flag", "none"]).toContain(row?.gate ?? "");
			expect(row?.ttl === null || typeof row?.ttl === "string").toBe(true);
		}
		for (const plane of ["lightrag", "hindsight", "anda", "tei", "tailscale-proxy", "corpus"]) {
			expect(RETENTION_TABLE.find((row) => row.plane === plane)).toEqual({ plane, ttl: null, gate: "none" });
		}
	});

	test("fabric names and retention aliases reach the same row, and only an old proposed day is a candidate", () => {
		const rows = dryRunExpiry(
			[
				{ plane: "greptime", id: "2026-01-01", ageDays: 200 },
				{ plane: "greptime", id: "2026-01-01", ageDays: 10 },
				{ plane: "ledger", id: "2099-01-01", ageDays: 400 },
				{ plane: "timescaledb-index", id: "sweep-class-a", ageDays: 200 },
			],
			openPlan(),
		);
		// The index row (ttl null, per-plane-flag) reads blocked-per-plane-flag until its flag is on.
		expect(rows.map((row) => row.gateState)).toEqual(["candidate", "not-expired", "blocked-archive-gate", "blocked-per-plane-flag"]);
		expect(dryRunExpiry([{ plane: "timescaledb-index", id: "sweep-class-a", ageDays: 200 }], openPlan(), { perPlaneFlags: { index: true } })[0]?.gateState).toBe("no-ttl");
		expect(dryRunExpiry([{ plane: "index", id: "sweep-class-a", ageDays: 200 }], openPlan(), { perPlaneFlags: { "timescaledb-index": true } })[0]?.gateState).toBe("no-ttl");
		expect(dryRunExpiry([{ plane: "index", id: "sweep-class-a", ageDays: 200 }], openPlan(), { table: [{ plane: "timescaledb-index", ttl: "30d", gate: "per-plane-flag" }], perPlaneFlags: { index: true } })[0]?.gateState).toBe("candidate");
		expect(dryRunExpiry([{ plane: "index", id: "sweep-class-a", ageDays: 200 }], openPlan(), { table: [{ plane: "timescaledb-index", ttl: "30d", gate: "per-plane-flag" }], perPlaneFlags: { ledger: true } })[0]?.gateState).toBe("blocked-per-plane-flag");
		expect(dryRunExpiry([{ plane: "greptime", id: "2026-01-01", ageDays: 200 }], blockedPlan())[0]?.gateState).toBe("blocked-archive-gate");
	});

	test("archive gate is reported before the TTL age check, so it is never masked as not-expired", () => {
		// A day the open plan does not cover is blocked-archive-gate at any age, even below the TTL.
		expect(dryRunExpiry([{ plane: "greptime", id: "2099-01-01", ageDays: 10 }], openPlan())[0]?.gateState).toBe("blocked-archive-gate");
		// A blocked plan blocks a young covered day too, rather than reporting not-expired.
		expect(dryRunExpiry([{ plane: "greptime", id: "2026-01-01", ageDays: 10 }], blockedPlan())[0]?.gateState).toBe("blocked-archive-gate");
		// A hand-built plan without expiringDays fails the gate closed at any age.
		const handPlan = openPlan();
		Reflect.deleteProperty(handPlan, "expiringDays");
		expect(dryRunExpiry([{ plane: "greptime", id: "2026-01-01", ageDays: 10 }], handPlan)[0]?.gateState).toBe("blocked-archive-gate");
		// A covered day inside an open plan still reads not-expired when young.
		expect(dryRunExpiry([{ plane: "greptime", id: "2026-01-01", ageDays: 10 }], openPlan())[0]?.gateState).toBe("not-expired");
	});

	test("explicit null hindsight/lightrag endpoints read unknown only for a configured store, unconfigured otherwise", () => {
		const base = healthyFacts({ hindsightEndpoint: null, lightragEndpoint: null });
		const facts = { ...base, services: { ...base.services, hindsight: { ...base.services.hindsight, configured: false }, lightrag: { ...base.services.lightrag, configured: false } } };
		const rows = residencyInventory(facts);
		// Null with an unconfigured services reading proves nothing was configured: unconfigured, never unknown.
		expect(rows.find((row) => row.resource === "hindsight")?.egress).toBe("unconfigured");
		expect(rows.find((row) => row.resource === "lightrag")?.egress).toBe("unconfigured");
		// Null with a configured services reading is set-but-unclassifiable: unknown.
		expect(residencyInventory(base).find((row) => row.resource === "hindsight")?.egress).toBe("unknown");
		expect(residencyInventory(base).find((row) => row.resource === "lightrag")?.egress).toBe("unknown");
		// An absent services reading proves nothing for any plane: unconfigured.
		const noServices = { ...base, tei: { ...base.tei, endpointClass: null }, databend: { ...base.databend, endpointClass: null } } as Partial<typeof base>;
		delete noServices.services;
		const absentRows = residencyInventory(noServices as typeof base);
		expect(absentRows.find((row) => row.resource === "hindsight")?.egress).toBe("unconfigured");
		expect(absentRows.find((row) => row.resource === "lightrag")?.egress).toBe("unconfigured");
		expect(absentRows.find((row) => row.resource === "tei")?.egress).toBe("unconfigured");
		expect(absentRows.find((row) => row.resource === "databend")?.egress).toBe("unconfigured");
		// A hand-built plan with no expiringDays fails the archive gate closed.
		const handPlan = openPlan();
		Reflect.deleteProperty(handPlan, "expiringDays");
		expect(dryRunExpiry([{ plane: "greptime", id: "2026-01-01", ageDays: 200 }], handPlan)[0]?.gateState).toBe("blocked-archive-gate");
	});

	test("archive-gate refusal: an unverified archive blocks ledger candidates and nothing deletes", () => {
		const rows = dryRunExpiry(candidates, blockedPlan());
		expect(rows).toContainEqual({ plane: "ledger", id: "2026-01-01", ageDays: 200, gateState: "blocked-archive-gate", deletes: false });
		expect(rows.find((row) => row.plane === "dragonfly")?.gateState).toBe("no-ttl");
		expect(rows.every((row) => row.deletes === false)).toBe(true);
	});

	test("an unparseable TTL fails closed as not-expired, and a per-plane-flag gate needs the plane flag on", () => {
		const badTtl = dryRunExpiry([{ plane: "future", id: "x", ageDays: 1 }], openPlan(), { table: [{ plane: "future", ttl: "soon", gate: "none" }] });
		// 'none' with an unparseable TTL is still contradictory: blocked-no-gate at any age, never not-expired.
		expect(badTtl[0]?.gateState).toBe("blocked-no-gate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: "soon", gate: "none" }] })[0]?.gateState).toBe("blocked-no-gate");
		const flagged = [{ plane: "future", ttl: "30d", gate: "per-plane-flag" as const }];
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: flagged })[0]?.gateState).toBe("blocked-per-plane-flag");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: flagged, perPlaneFlags: { future: true } })[0]?.gateState).toBe("candidate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: flagged, perPlaneFlags: { future: false } })[0]?.gateState).toBe("blocked-per-plane-flag");
		// gate 'none' with a TTL is contradictory: blocked-no-gate surfaces it, never masked as no-ttl or a candidate.
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: "30d", gate: "none" }] })[0]?.gateState).toBe("blocked-no-gate");
		// The gate check runs before the age/TTL check: a young candidate under a parseable
		// 'none' TTL still surfaces blocked-no-gate, and an unrecognised gate fails closed
		// at any age instead of being masked as not-expired.
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 1 }], openPlan(), { table: [{ plane: "future", ttl: "30d", gate: "none" }] })[0]?.gateState).toBe("blocked-no-gate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 1 }], openPlan(), { table: [{ plane: "future", ttl: "30d", gate: "bogus" as never }] })[0]?.gateState).toBe("blocked-unknown-gate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: "30d", gate: "bogus" as never }] })[0]?.gateState).toBe("blocked-unknown-gate");
		// Unrecognised gate with no TTL fails closed as its own state, never masked as `no-ttl` by the
		// null-TTL branch and never misnamed `blocked-per-plane-flag` (a flag cannot clear a bogus gate).
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: null, gate: "bogus" as never }] })[0]?.gateState).toBe("blocked-unknown-gate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: null, gate: "bogus" as never }], perPlaneFlags: { future: true } })[0]?.gateState).toBe("blocked-unknown-gate");
		expect(dryRunExpiry([{ plane: "future", id: "x", ageDays: 200 }], openPlan(), { table: [{ plane: "future", ttl: null, gate: "none" }] })[0]?.gateState).toBe("no-ttl");
	});

	test("a verified archive covering the expiring day makes ledger candidates listable, still deleting nothing", () => {
		const rows = dryRunExpiry(candidates, openPlan());
		expect(rows.find((row) => row.plane === "ledger")?.gateState).toBe("candidate");
		expect(rows.every((row) => row.deletes === false)).toBe(true);
	});
});
