import { describe, expect, test } from "bun:test";
import { envelopeIdempotencyKey } from "./event.ts";
import {
	type Finding,
	type LeaseHold,
	buildReport,
	compareGenerations,
	compareLeases,
	compareMemory,
	detectReconcileForks,
	lateReconcileIds,
	orderEnvelopedForRead,
	RECONCILE_REPAIR_DOC_ID,
	RECONCILE_RUN_DOC_ID,
	reconcileEnvelope,
	reconcileIdempotencyKey,
} from "./reconcile.ts";

/**
 * Pure reconcile core (Phase 78, U1). No I/O: every input is an in-memory
 * map or set, so these tests pin the drift semantics of D78-2 to D78-4.
 */

const hold = (surface: string, session_id: string, epoch: number): LeaseHold => ({
	surface,
	session_id,
	epoch,
});

describe("compareLeases", () => {
	test("ledger holds and index is free is drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
			new Map([["g1/n1", null]]),
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.comparison).toBe("lease");
		expect(findings[0]?.key).toBe("g1/n1");
		expect(findings[0]?.detail).toContain("ledger holds");
		expect(findings[0]?.detail).toContain("index is free");
	});

	test("ledger holds and index has no entry for the key is drift", () => {
		const findings = compareLeases(new Map([["g1/n1", hold("cli", "s1", 2)]]), new Map());
		expect(findings.map((f) => f.key)).toEqual(["g1/n1"]);
		expect(findings[0]?.detail).toContain("index is free");
	});

	test("index holds and ledger is free is drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", null]]),
			new Map([["g1/n1", hold("mcp", "s9", 5)]]),
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.key).toBe("g1/n1");
		expect(findings[0]?.detail).toContain("index holds");
		expect(findings[0]?.detail).toContain("ledger is free");
	});

	test("identity mismatch on surface is drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
			new Map([["g1/n1", hold("mcp", "s1", 2)]]),
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.detail).toContain("identity differs");
	});

	test("identity mismatch on session is drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
			new Map([["g1/n1", hold("cli", "s2", 2)]]),
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.detail).toContain("identity differs");
	});

	test("identity mismatch on epoch is drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
			new Map([["g1/n1", hold("cli", "s1", 3)]]),
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.detail).toContain("identity differs");
	});

	test("identical holds on both sides are not drift", () => {
		const findings = compareLeases(
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
			new Map([["g1/n1", hold("cli", "s1", 2)]]),
		);
		expect(findings).toEqual([]);
	});

	test("free on both sides is not drift, even when both maps carry the key", () => {
		const findings = compareLeases(new Map([["g1/n1", null]]), new Map([["g1/n1", null]]));
		expect(findings).toEqual([]);
	});

	test("an empty pair of maps yields no findings", () => {
		expect(compareLeases(new Map(), new Map())).toEqual([]);
	});

	test("findings come back sorted by key regardless of map insertion order", () => {
		const findings = compareLeases(
			new Map([
				["g2/n1", hold("cli", "s1", 1)],
				["g1/n2", hold("cli", "s1", 1)],
			]),
			new Map([["g1/n1", hold("mcp", "s2", 1)]]),
		);
		expect(findings.map((f) => f.key)).toEqual(["g1/n1", "g1/n2", "g2/n1"]);
	});
});

describe("compareMemory", () => {
	test("index row with no accepted ledger event is drift", () => {
		const findings = compareMemory(new Set(["m1"]), new Set());
		expect(findings).toHaveLength(1);
		expect(findings[0]?.comparison).toBe("memory");
		expect(findings[0]?.key).toBe("m1");
		expect(findings[0]?.detail).toContain("no accepted audit event");
	});

	test("accepted ledger event with no index row is drift", () => {
		const findings = compareMemory(new Set(), new Set(["m2"]));
		expect(findings).toHaveLength(1);
		expect(findings[0]?.comparison).toBe("memory");
		expect(findings[0]?.key).toBe("m2");
		expect(findings[0]?.detail).toContain("no index memory row");
	});

	test("an id present on both sides is not drift", () => {
		expect(compareMemory(new Set(["m1"]), new Set(["m1"]))).toEqual([]);
	});

	test("both directions are reported and sorted by entry id", () => {
		const findings = compareMemory(new Set(["m3", "m1"]), new Set(["m2", "m1"]));
		expect(findings.map((f) => [f.key, f.detail.includes("no accepted")])).toEqual([
			["m2", false],
			["m3", true],
		]);
	});
});

describe("compareGenerations", () => {
	test("a generation counter whose graph is absent from the index is an orphan", () => {
		const findings = compareGenerations(new Set(["g-gone"]), new Set(["g-live"]));
		expect(findings).toHaveLength(1);
		const orphan = findings[0] as Finding;
		expect(orphan.comparison).toBe("generation");
		expect(orphan.key).toBe("substrate:v1:gen:graph:g-gone");
		expect(orphan.detail).toContain("g-gone");
	});

	test("a counter whose graph is indexed is not an orphan", () => {
		expect(compareGenerations(new Set(["g1"]), new Set(["g1", "g2"]))).toEqual([]);
	});

	test("an index graph with no counter is not reported", () => {
		expect(compareGenerations(new Set(), new Set(["g1"]))).toEqual([]);
	});

	test("orphans come back sorted by key", () => {
		const findings = compareGenerations(new Set(["gB", "gA", "gC"]), new Set(["gC"]));
		expect(findings.map((f) => f.key)).toEqual([
			"substrate:v1:gen:graph:gA",
			"substrate:v1:gen:graph:gB",
		]);
	});
});

describe("buildReport", () => {
	const base = {
		generated_at: "2026-11-02T00:00:00.000Z",
		window_hours: 24,
		counts: { "ledger.lease": 3, "index.graph": 2 },
		truncated: { cache: false },
		unchecked_memory_rows: 0,
		unchecked_layers: [],
	};

	test("no findings and no truncation is clean", () => {
		const report = buildReport({ ...base, findings: [] });
		expect(report.schema).toBe("substrate.reconcile.report.v1");
		expect(report.findings).toEqual([]);
		expect(report.clean).toBe(true);
		expect(report.first).toEqual({ lease: null, memory: null, generation: null });
		expect(report.generated_at).toBe(base.generated_at);
		expect(report.window_hours).toBe(24);
		expect(report.unchecked_memory_rows).toBe(0);
		expect(report.unchecked_layers).toEqual([]);
		expect(report.counts).toEqual({ "index.graph": 2, "ledger.lease": 3 });
	});

	test("unchecked layers are reported as given, and the run is not clean while one of its classes is truncated", () => {
		const report = buildReport({ ...base, unchecked_layers: ["cache"], truncated: { "cache.brief": true }, findings: [] });
		expect(report.unchecked_layers).toEqual(["cache"]);
		expect(report.clean).toBe(false);
	});

	test("a truncation flag makes the report not clean even with no findings", () => {
		const report = buildReport({ ...base, truncated: { cache: true }, findings: [] });
		expect(report.findings).toEqual([]);
		expect(report.clean).toBe(false);
		expect(report.truncated).toEqual({ cache: true });
	});

	test("any single truncation flag among several makes the report not clean", () => {
		const report = buildReport({
			...base,
			truncated: { cache: false, memory: true },
			findings: [],
		});
		expect(report.clean).toBe(false);
	});

	test("any finding makes the report not clean", () => {
		const report = buildReport({
			...base,
			findings: [{ comparison: "memory", key: "m1", detail: "x" }],
		});
		expect(report.clean).toBe(false);
	});

	test("findings are sorted by key across comparisons", () => {
		const report = buildReport({
			...base,
			findings: [
				{ comparison: "generation", key: "substrate:v1:gen:graph:gA", detail: "d" },
				{ comparison: "lease", key: "g1/n1", detail: "d" },
				{ comparison: "memory", key: "m0", detail: "d" },
			],
		});
		expect(report.findings.map((f) => f.key)).toEqual([
			"g1/n1",
			"m0",
			"substrate:v1:gen:graph:gA",
		]);
	});

	test("first is the first finding of each comparison in sorted order", () => {
		const report = buildReport({
			...base,
			findings: [
				{ comparison: "lease", key: "g2/n1", detail: "later lease" },
				{ comparison: "memory", key: "m9", detail: "later memory" },
				{ comparison: "lease", key: "g1/n1", detail: "first lease" },
				{ comparison: "memory", key: "m1", detail: "first memory" },
				{ comparison: "generation", key: "substrate:v1:gen:graph:z", detail: "only gen" },
			],
		});
		expect(report.first.lease?.key).toBe("g1/n1");
		expect(report.first.lease?.detail).toBe("first lease");
		expect(report.first.memory?.key).toBe("m1");
		expect(report.first.memory?.detail).toBe("first memory");
		expect(report.first.generation?.key).toBe("substrate:v1:gen:graph:z");
	});

	test("first is null for a comparison with no findings", () => {
		const report = buildReport({
			...base,
			findings: [{ comparison: "lease", key: "g1/n1", detail: "d" }],
		});
		expect(report.first.lease?.key).toBe("g1/n1");
		expect(report.first.memory).toBeNull();
		expect(report.first.generation).toBeNull();
	});

	test("does not mutate the input findings array", () => {
		const findings: Finding[] = [
			{ comparison: "memory", key: "m2", detail: "d" },
			{ comparison: "memory", key: "m1", detail: "d" },
		];
		buildReport({ ...base, findings });
		expect(findings.map((f) => f.key)).toEqual(["m2", "m1"]);
	});

	test("end to end: comparator output feeds buildReport with correct first and clean", () => {
		const lease = compareLeases(new Map([["g1/n1", hold("cli", "s1", 1)]]), new Map());
		const memory = compareMemory(new Set(), new Set(["m1"]));
		const generation = compareGenerations(new Set(["gone"]), new Set());
		const report = buildReport({
			...base,
			findings: [...lease, ...memory, ...generation],
		});
		expect(report.clean).toBe(false);
		expect(report.findings.map((f) => f.comparison)).toEqual(["lease", "memory", "generation"]);
		expect(report.first.lease?.key).toBe("g1/n1");
		expect(report.first.memory?.key).toBe("m1");
		expect(report.first.generation?.key).toBe("substrate:v1:gen:graph:gone");
	});
});

describe("reconcile envelope (Wave 3 sole-fabric rule)", () => {
	test("the run and repair documents are distinct envelope ids", () => {
		expect(RECONCILE_RUN_DOC_ID).not.toBe(RECONCILE_REPAIR_DOC_ID);
		expect(RECONCILE_RUN_DOC_ID.length).toBeGreaterThanOrEqual(8);
		expect(RECONCILE_REPAIR_DOC_ID.length).toBeGreaterThanOrEqual(8);
	});

	test("the idempotency key reuses the envelope's own doc_id:seq scheme, never a second scheme", () => {
		const envelope = reconcileEnvelope(7, "2026-11-02T12:00:00.000Z");
		expect(envelope.doc_id).toBe(RECONCILE_RUN_DOC_ID);
		expect(reconcileIdempotencyKey(envelope)).toBe(
			envelopeIdempotencyKey({ idempotency_key: undefined, doc_id: envelope.doc_id, seq: envelope.seq })!,
		);
		expect(reconcileIdempotencyKey(envelope)).toBe(`${RECONCILE_RUN_DOC_ID}:7`);
	});

	test("the same envelope replays to the same key; a new seq is a new write", () => {
		const first = reconcileEnvelope(3, "2026-11-02T12:00:00.000Z");
		const replay = reconcileEnvelope(3, "2026-11-02T12:00:01.000Z");
		expect(reconcileIdempotencyKey(replay)).toBe(reconcileIdempotencyKey(first));
		expect(reconcileIdempotencyKey(reconcileEnvelope(4, replay.arrived_ts))).not.toBe(reconcileIdempotencyKey(first));
	});

	test("out-of-order arrivals are accepted and flagged late, in either page order", () => {
		const rows = [
			{ id: "tip", doc_id: "doc.a", seq: 5 },
			{ id: "late", doc_id: "doc.a", seq: 3 },
			{ id: "other", doc_id: "doc.b", seq: 1 },
		];
		expect(lateReconcileIds(rows)).toEqual(["late"]);
		expect(lateReconcileIds([...rows].reverse())).toEqual(["late"]);
		expect(lateReconcileIds([])).toEqual([]);
	});

	test("a repeated seq is not late: only what falls behind the tip is flagged", () => {
		const rows = [
			{ id: "a", doc_id: "doc.a", seq: 2 },
			{ id: "b", doc_id: "doc.a", seq: 2 },
		];
		expect(lateReconcileIds(rows)).toEqual([]);
	});

	test("the read-time ordering never reorders the write path's input", () => {
		const rows = [
			{ id: "b", doc_id: "doc.a", seq: 2 },
			{ id: "a", doc_id: "doc.a", seq: 1 },
		];
		const ordered = orderEnvelopedForRead(rows);
		expect(ordered.map((row) => row.id)).toEqual(["a", "b"]);
		expect(rows.map((row) => row.id)).toEqual(["b", "a"]);
	});

	test("fork detection keeps both branches and flags only the second claimant", () => {
		const events = [
			{ hash: "h1", prev: null },
			{ hash: "h2", prev: "h1" },
			{ hash: "h3", prev: "h1" },
		];
		expect(detectReconcileForks(events)).toEqual([{ hash: "h3", prev: "h1" }]);
		expect(events).toHaveLength(3);
	});

	test("buildReport echoes the envelope and late flags, and omits both when the run carries none", () => {
		const envelope = reconcileEnvelope(9, "2026-11-02T12:00:00.000Z");
		const withEnvelope = buildReport({
			generated_at: envelope.arrived_ts,
			window_hours: 24,
			counts: {},
			truncated: {},
			unchecked_memory_rows: 0,
			unchecked_layers: [],
			findings: [],
			envelope,
			late: ["row-1"],
		});
		expect(withEnvelope.envelope).toEqual(envelope);
		expect(withEnvelope.late).toEqual(["row-1"]);
		const without = buildReport({
			generated_at: envelope.arrived_ts,
			window_hours: 24,
			counts: {},
			truncated: {},
			unchecked_memory_rows: 0,
			unchecked_layers: [],
			findings: [],
		});
		expect(without.envelope).toBeUndefined();
		expect(without.late).toBeUndefined();
	});
});
