import { describe, expect, test } from "bun:test";
import { forgetMarker } from "../../../memory-forget.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { FeatureId } from "../../engine/types.ts";
import type { ErasureData } from "./erasure.ts";
import type { Stamp } from "./freshness.ts";
import { F } from "./shared.ts";
import { DB, emitted, memory, OPERATOR, type World, world } from "./testkit.ts";

const PLAN = "a".repeat(64);
const MARKER = forgetMarker(`fg_${"b".repeat(26)}`);
const ENTRY_TABLES = ["wh_anda_formation", "wh_anda_formation_dead", "wh_anda_salience", "wh_anda_formation_queue"];
const governed: SubstrateEvent = {
	id: "evt-forget",
	ts: "2026-12-28T10:00:00.000Z",
	surface: "omp",
	session_id: "s",
	graph_id: null,
	node_id: null,
	linear_identifier: null,
	step: null,
	repo: null,
	branch: null,
	actor: "human",
	kind: "note",
	summary: "governed forget",
	payload: { action: "memory.forget-governed", forget_id: `fg_${"b".repeat(26)}`, plan_digest: PLAN, entry_count: 1, substrate_writer: "omp" },
	hash: "0".repeat(64),
	prev: null,
} as unknown as SubstrateEvent;

function estate(features: readonly FeatureId[] = [F.erasure, F.sync, F.contracts], ledger: readonly SubstrateEvent[] = [governed]): World {
	const w = world({ features, ledger, lakehouse: false });
	for (const table of ["wh_memory", "wh_graph_nodes", "wh_sync_runs"]) w.warehouse.table(table);
	for (const table of ENTRY_TABLES) w.warehouse.table(table, "entry_id VARCHAR");
	return w;
}

const mirrored = (w: World, id: string): void => {
	w.warehouse.db.run(`INSERT INTO ${DB}.wh_memory (entry_id, created_at) VALUES (?, '2026-12-28T09:00:00.000Z')`, [id]);
};

async function sync(w: World): Promise<void> {
	w.clock.ms += 120_000;
	await w.harness.sweep();
}

const erasure = async (w: World): Promise<ErasureData & { state: string }> => {
	const record = await w.harness.features.get<ErasureData>(F.erasure, PLAN);
	if (record === null) throw new Error("no manifest");
	return { ...record.data, state: record.state };
};

describe("CF-LAKEHOUSE-06 erasure propagation", () => {
	test("Given forgotten entries mirrored to the warehouse, when applied, then no view returns them", async () => {
		const w = estate([F.erasure]);
		memory(w.source, "gone", "2026-12-28T09:00:00.000Z", MARKER);
		mirrored(w, "gone");
		w.warehouse.db.run(`CREATE VIEW ${DB}.wh_v_memory_recent AS SELECT entry_id FROM wh_memory`);
		await w.harness.observe(governed);
		await w.harness.sweep();
		expect(w.warehouse.count("wh_v_memory_recent", "entry_id = 'gone'")).toBe(0);
		expect((await erasure(w)).state).toBe("ERASED");
		expect(emitted(w.harness, "lakehouse.erasure.applied")).toBe(1);
	});

	test("the committing note is found behind any number of newer notes, and only an operator's counts", async () => {
		const forged = { ...governed, id: "forged", ts: "2026-12-28T10:20:00.000Z", payload: { ...governed.payload, forget_id: `fg_${"c".repeat(26)}`, substrate_writer: "codex" } };
		const newer = Array.from({ length: 600 }, (_, i): SubstrateEvent => ({ ...governed, id: `note-${i}`, ts: "2026-12-28T10:10:00.000Z", payload: { substrate_writer: "omp" } }));
		const w = estate([F.erasure], [forged, ...newer, governed]);
		memory(w.source, "gone", "2026-12-28T09:00:00.000Z", MARKER);
		const made = await w.harness.create(OPERATOR, F.erasure, { planDigest: PLAN });
		expect(made.ok).toBe(true);
		expect((await w.harness.act(OPERATOR, F.erasure, PLAN, "begin")).ok).toBe(true);
		expect((await erasure(w)).entryIds).toEqual(["gone"]);
	});

	test("Given an older snapshot with the rows, when checked, then it is RESIDUAL with its expiry", async () => {
		const w = estate([F.erasure]);
		memory(w.source, "gone", "2026-12-28T09:00:00.000Z", MARKER);
		w.warehouse.table("wh_memory__old", "entry_id VARCHAR");
		w.warehouse.db.run(`INSERT INTO ${DB}.wh_memory__old VALUES ('gone')`);
		w.warehouse.snapshots.set("wh_memory", [{ id: "old", timestamp: "2026-12-28T09:30:00.000Z" }]);
		await w.harness.observe(governed);
		await w.harness.sweep();
		const manifest = await erasure(w);
		expect(manifest.state).toBe("RESIDUAL");
		expect(manifest.residualUntil).toBe("2026-12-29T09:30:00.000Z");
	});

	test("Given a sync running during erasure, when it lands, then the rows are not reintroduced", async () => {
		const w = estate();
		memory(w.source, "gone", "2026-12-28T09:00:00.000Z", MARKER);
		memory(w.source, "kept", "2026-12-28T09:05:00.000Z");
		mirrored(w, "gone");
		await w.harness.observe(governed);
		// The sync read the source before the mark landed there.
		w.source.run("UPDATE memory_entries SET superseded_by = NULL WHERE id = 'gone'");
		await sync(w);
		expect(w.warehouse.count("wh_memory", "entry_id = 'gone'")).toBe(0);
		expect(w.warehouse.count("wh_memory", "entry_id = 'kept'")).toBe(1);
	});
});

describe("CF-LAKEHOUSE-07 incremental sync", () => {
	test("Given a deleted source row, when synced, then it leaves the warehouse", async () => {
		const w = estate();
		memory(w.source, "a", "2026-12-28T09:00:00.000Z");
		memory(w.source, "b", "2026-12-28T09:01:00.000Z");
		await sync(w);
		expect(w.warehouse.count("wh_memory")).toBe(2);
		w.source.run("DELETE FROM memory_entries WHERE id = 'a'");
		await sync(w);
		expect(w.warehouse.count("wh_memory", "entry_id = 'a'")).toBe(0);
		expect(w.warehouse.count("wh_memory")).toBe(1);
	});

	test("Given a batch replayed after a crash, when applied, then counts are unchanged", async () => {
		const w = estate();
		memory(w.source, "a", "2026-12-28T09:00:00.000Z");
		w.warehouse.failOnce = "wh_sync_runs WHERE";
		await sync(w);
		expect(w.warehouse.count("wh_memory")).toBe(1);
		await sync(w);
		await sync(w);
		expect(w.warehouse.count("wh_memory")).toBe(1);
	});

	test("Given a late transaction older than the watermark, when pulled with overlap, then it is not missed", async () => {
		const w = estate();
		memory(w.source, "a", "2026-12-28T10:00:00.000Z");
		await sync(w);
		memory(w.source, "late", "2026-12-28T09:59:00.000Z");
		await sync(w);
		expect(w.warehouse.count("wh_memory", "entry_id = 'late'")).toBe(1);
	});
});

async function stamp(w: World): Promise<Stamp> {
	const read = await w.harness.query(OPERATOR, F.freshness, "read", { view: "wh_memory" });
	if (!read.ok) throw new Error(read.error);
	return read.result as Stamp;
}

function ran(w: World, at: string): World {
	w.warehouse.db.run(`INSERT INTO ${DB}.wh_sync_runs (run_id, started_at, source, status) VALUES (?, ?, 'memory', 'succeeded')`, [`run-${at}`, at]);
	return w;
}

describe("CF-LAKEHOUSE-08 freshness stamps", () => {
	test("Given a stalled sync, when a view is read, then its stamp says STALE", async () => {
		const w = ran(estate([F.freshness]), "2026-12-28T08:00:00.000Z");
		expect((await stamp(w)).state).toBe("STALE");
		const made = await w.harness.create(OPERATOR, F.freshness, { view: "wh_memory", runId: "run-2026-12-28T08:00:00.000Z" });
		if (!made.ok) throw new Error(made.error);
		expect((await w.harness.features.get(F.freshness, made.record.key))?.state).toBe("STALE");
		expect(emitted(w.harness, "lakehouse.freshness.stale")).toBe(1);
	});

	test("Given an empty but fresh table, when read, then it is FRESH with zero rows", async () => {
		const w = ran(estate([F.freshness]), "2026-12-28T10:29:00.000Z");
		expect(await stamp(w)).toMatchObject({ state: "FRESH", rows: 0 });
	});

	test("Given a view the caller may not read, when read, then the query is forbidden, not unavailable", async () => {
		const w = ran(estate([F.freshness]), "2026-12-28T10:29:00.000Z");
		expect(await w.harness.query(OPERATOR, F.freshness, "read", { view: "wh_nothing" })).toMatchObject({ ok: false, code: "dataplane.forbidden" });
	});

	test("Given clock skew between engines, when computed, then source time is used", async () => {
		const w = ran(estate([F.freshness]), "2026-12-28T10:29:00.000Z");
		w.sourceTime = "2026-12-28T10:29:30.000Z";
		w.clock.ms += 3 * 3_600_000;
		expect(await stamp(w)).toMatchObject({ state: "FRESH", lagSeconds: 30 });
	});
});
