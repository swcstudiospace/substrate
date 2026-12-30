import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAssets } from "../../../../../../scripts/superset-assets.ts";
import { LocalBlobStore, sha256Digest } from "../../../blob-store.ts";
import type { SupersetDashboard, SupersetPort } from "../../../planes/superset.ts";
import { AGGREGATE_VIEWS, OPERATOR_VIEWS } from "../../../superset/roles.ts";
import type { ContractData } from "./contracts.ts";
import type { DriftData } from "./drift.ts";
import { RELEASED_COLUMNS, type ReleasedColumn } from "./released.ts";
import type { BlobData } from "./scrub.ts";
import { F, type LakehouseOptions } from "./shared.ts";
import { DB, emitted, memory, OPERATOR, type World, world } from "./testkit.ts";

async function contract(w: World, table: string, column: string, release: string) {
	const made = await w.harness.create<ContractData>(OPERATOR, F.contracts, { table, column, release });
	if (!made.ok) throw new Error(made.error);
	return made.record;
}

describe("CF-LAKEHOUSE-01 column contracts", () => {
	test("Given a new text column in an aggregate view, when checked, then the release is refused", async () => {
		const added: ReleasedColumn = { table: "wh_v_error_burn", column: "message", type: "string", sourceDataset: "wh_events", sensitivity: "text" };
		const w = world({ features: [F.contracts], options: { columns: [...RELEASED_COLUMNS, added], release: "r1" } });
		const record = await contract(w, "wh_v_error_burn", "warning_count", "r1");
		const released = await w.harness.act(OPERATOR, F.contracts, record.key, "release");
		expect(!released.ok && released.error).toContain("message");
	});

	test("Given a live table altered by hand, when checked, then it is VIOLATED", async () => {
		const w = world({ features: [F.contracts], options: { release: "r1" } });
		w.warehouse.table("wh_memory");
		const record = await contract(w, "wh_memory", "entry_id", "r1");
		await w.harness.act(OPERATOR, F.contracts, record.key, "release");
		expect((await w.harness.act(OPERATOR, F.contracts, record.key, "violate")).ok).toBe(false);
		w.warehouse.db.run(`ALTER TABLE ${DB}.wh_memory ADD COLUMN note VARCHAR`);
		const violated = await w.harness.act(OPERATOR, F.contracts, record.key, "violate");
		expect(violated.ok && violated.record.state).toBe("VIOLATED");
		expect(emitted(w.harness, "lakehouse.contract.violated")).toBe(1);
	});

	test("Given two releases adding different columns, when applied, then neither reuses a column id", async () => {
		const of = (column: string): ReleasedColumn => ({ table: "wh_memory", column, type: "string", sourceDataset: "memory_entries", sensitivity: "identifier" });
		const options: { -readonly [K in keyof LakehouseOptions]: LakehouseOptions[K] } = { release: "r1", columns: [of("entry_id"), of("first")] };
		const w = world({ features: [F.contracts], options });
		const a = await contract(w, "wh_memory", "entry_id", "r1");
		const b = await contract(w, "wh_memory", "first", "r1");
		options.release = "r2";
		options.columns = [of("entry_id"), of("second")];
		const c = await contract(w, "wh_memory", "second", "r2");
		const again = await contract(w, "wh_memory", "entry_id", "r2");
		expect(new Set([a, b, c].map((record) => record.data.columnId)).size).toBe(3);
		expect(again.data.columnId).toBe(a.data.columnId);
	});
});

describe("CF-LAKEHOUSE-09 parity", () => {
	const BUCKET = "2026-12-28T08:00:00.000Z";
	const key = (bucket: string) => `wh_memory|${bucket}|databend`;

	async function bucketed(bucket: string): Promise<World> {
		const w = world({ features: [F.parity, F.erasure, F.expiry], lakehouse: false });
		w.warehouse.table("wh_memory");
		const made = await w.harness.create(OPERATOR, F.parity, { table: "wh_memory", bucket, engine: "databend" });
		if (!made.ok) throw new Error(made.error);
		return w;
	}

	test("Given a missing row in Databend, when checked, then the bucket is DIVERGED", async () => {
		const w = await bucketed(BUCKET);
		memory(w.source, "a", "2026-12-28T08:10:00.000Z");
		expect((await w.harness.act(OPERATOR, F.parity, key(BUCKET), "match")).ok).toBe(false);
		const diverged = await w.harness.act(OPERATOR, F.parity, key(BUCKET), "diverge");
		expect(diverged.ok && diverged.record).toMatchObject({ state: "DIVERGED", data: { sourceRows: 1, engineRows: 0 } });
	});

	test("Given a bucket still receiving writes, when due, then it is not judged", async () => {
		const current = "2026-12-28T10:00:00.000Z";
		const w = await bucketed(current);
		memory(w.source, "a", "2026-12-28T10:29:00.000Z");
		expect((await w.harness.act(OPERATOR, F.parity, key(current), "match")).ok).toBe(false);
		expect((await w.harness.act(OPERATOR, F.parity, key(current), "diverge")).ok).toBe(false);
		expect((await w.harness.features.get(F.parity, key(current)))?.state).toBe("PENDING");
	});

	test("Given repair running while a late row arrives, when rechecked, then it converges without duplicates", async () => {
		const w = await bucketed(BUCKET);
		memory(w.source, "a", "2026-12-28T08:10:00.000Z");
		await w.harness.act(OPERATOR, F.parity, key(BUCKET), "diverge");
		expect((await w.harness.act(OPERATOR, F.parity, key(BUCKET), "repair")).ok).toBe(true);
		memory(w.source, "late", "2026-12-28T08:50:00.000Z");
		const matched = await w.harness.act(OPERATOR, F.parity, key(BUCKET), "rematch");
		expect(matched.ok && matched.record.state).toBe("MATCHED");
		expect(w.warehouse.count("wh_memory")).toBe(2);
	});
});

const BYTES = new TextEncoder().encode("blob bytes");
const DIGEST = sha256Digest(BYTES);

async function scrubbed(run: (w: World, store: LocalBlobStore, key: string, file: string) => Promise<void>): Promise<void> {
	const dir = await mkdtemp(join(tmpdir(), "scrub-"));
	try {
		const store = new LocalBlobStore(dir);
		const w = world({ features: [F.scrub], lakehouse: false, options: { blobSources: [{ name: "artefacts", store, referenced: async () => [DIGEST] }] } });
		const made = await w.harness.create(OPERATOR, F.scrub, { store: "artefacts", digest: DIGEST, round: 1 });
		if (!made.ok) throw new Error(made.error);
		await run(w, store, made.record.key, join(dir, DIGEST.slice(0, 2), DIGEST));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

describe("CF-LAKEHOUSE-10 integrity scrub", () => {
	test("Given a flipped byte, when scrubbed, then the blob is DAMAGED", () =>
		scrubbed(async (w, store, key, file) => {
			await store.put(BYTES);
			await writeFile(file, new TextEncoder().encode("blob bytez"));
			expect((await w.harness.act(OPERATOR, F.scrub, key, "healthy")).ok).toBe(false);
			const damaged = await w.harness.act<BlobData>(OPERATOR, F.scrub, key, "damaged");
			expect(damaged.ok && damaged.record).toMatchObject({ state: "DAMAGED", data: { problem: "corrupt" } });
		}));

	test("Given a referenced key absent, when scrubbed, then it is reported missing", () =>
		scrubbed(async (w, _store, key) => {
			await w.harness.sweep();
			expect((await w.harness.features.get<BlobData>(F.scrub, key))?.data.problem).toBe("missing");
			expect(emitted(w.harness, "lakehouse.blob.damaged")).toBe(1);
		}));

	test("Given a restore racing a rewrite, when both finish, then the bytes match the name", () =>
		scrubbed(async (w, store, key) => {
			await w.harness.act(OPERATOR, F.scrub, key, "damaged");
			const [restored] = await Promise.all([w.harness.act(OPERATOR, F.scrub, key, "restore", { bytesBase64: Buffer.from(BYTES).toString("base64") }), store.put(BYTES)]);
			expect(restored.ok && restored.record.state).toBe("RESTORED");
			expect(await store.get(DIGEST)).toEqual(BYTES);
		}));
});

const grant = (object: string) => `GRANT SELECT ON 'default'.'${DB}'.'${object}' TO ROLE \`superset_reader\``;

/** Superset serving exactly the repository's dashboards, and the reader role holding exactly the repository's grants. */
function twin(): { w: World; live: SupersetDashboard[] } {
	const live = structuredClone(readAssets().dashboards);
	const superset = { dashboards: async () => structuredClone(live) } as unknown as SupersetPort;
	const w = world({ features: [F.drift], lakehouse: false, options: { superset } });
	w.warehouse.grants = [...AGGREGATE_VIEWS, ...OPERATOR_VIEWS].map(grant);
	return { w, live };
}

function editChart(live: SupersetDashboard[]): string {
	const dashboard = live[0];
	const chart = dashboard?.charts[0];
	const setting = Object.keys(chart?.params ?? {})[0];
	if (dashboard === undefined || chart === undefined || setting === undefined) throw new Error("the repository has no chart");
	chart.params[setting] = "edited by hand";
	return `dashboard:${dashboard.slug}`;
}

describe("CF-LAKEHOUSE-11 dashboard drift", () => {
	test("Given a chart edited by hand, when diffed, then one drift event names the asset", async () => {
		const { w, live } = twin();
		await w.harness.sweep();
		expect(await w.harness.features.list(F.drift)).toHaveLength(0);
		const asset = editChart(live);
		await w.harness.sweep();
		const records = await w.harness.features.list<DriftData>(F.drift);
		expect(records.map((record) => [record.data.asset, record.state])).toEqual([[asset, "DRIFTED"]]);
		expect(emitted(w.harness, "lakehouse.dashboard.drift")).toBe(1);
	});

	test("Given a reader role that cannot be read, when swept, then dashboard drift is still recorded and the role is listed as unreadable", async () => {
		const { w, live } = twin();
		const asset = editChart(live);
		w.warehouse.failOnce = "SHOW GRANTS";
		await w.harness.sweep();
		expect((await w.harness.features.list<DriftData>(F.drift)).map((record) => [record.data.asset, record.state])).toEqual([[asset, "DRIFTED"]]);
		w.warehouse.failOnce = "SHOW GRANTS";
		const diff = await w.harness.query(OPERATOR, F.drift, "diff");
		if (!diff.ok) throw new Error(diff.error);
		expect((diff.result as DriftData[]).map((entry) => [entry.asset, entry.liveSha256 === null])).toEqual([["role:superset_reader", true], [asset, false]]);
	});

	test("Given unchanged drift on the next run, when diffed, then no new event", async () => {
		const { w, live } = twin();
		editChart(live);
		await w.harness.sweep();
		await w.harness.sweep();
		expect(emitted(w.harness, "lakehouse.dashboard.drift")).toBe(1);
	});

	test("Given memory-fabric's datasets are hidden from the service account, when swept and diffed, then it is never drift", async () => {
		const { w, live } = twin();
		const hidden = live.findIndex((dashboard) => dashboard.slug === "memory-fabric");
		const dashboard = live[hidden];
		if (dashboard === undefined) throw new Error("the repository has no memory-fabric dashboard");
		live[hidden] = { ...dashboard, charts: dashboard.charts.map((chart) => ({ ...chart, dataset: null })) };
		const diffed = async () => {
			await w.harness.sweep();
			const diff = await w.harness.query(OPERATOR, F.drift, "diff");
			if (!diff.ok) throw new Error(diff.error);
			return [await w.harness.features.list(F.drift), diff.result];
		};
		expect(await diffed()).toEqual([[], []]);
		// Nor when the account does not see the dashboard at all.
		live.splice(hidden, 1);
		expect(await diffed()).toEqual([[], []]);
	});

	test("Given a widened role, when diffed, then it is flagged above chart drift", async () => {
		const { w, live } = twin();
		editChart(live);
		w.warehouse.grants.push(grant("wh_memory"));
		const diff = await w.harness.query(OPERATOR, F.drift, "diff");
		if (!diff.ok) throw new Error(diff.error);
		expect((diff.result as DriftData[]).map((entry) => entry.severity)).toEqual(["role", "chart"]);
	});
});

const HOUR = "2026-12-28T10:00:00.000Z";
const SAMPLE = { dataset: "wh_memory", engine: "databend", hour: HOUR };

describe("CF-LAKEHOUSE-12 storage bytes", () => {
	const budgets = { "databend:wh_memory": 100 };

	test("Given a dataset over budget, when sampled, then one alert is raised", async () => {
		const w = world({ features: [F.storage], lakehouse: false, options: { budgets } });
		w.warehouse.bytes.set("wh_memory", 500);
		await w.harness.sweep();
		await w.harness.sweep();
		w.clock.ms += 3_600_000;
		await w.harness.sweep();
		expect(emitted(w.harness, "lakehouse.storage.over_budget")).toBe(1);
	});

	test("Given an engine unreachable, when sampled, then no value is recorded", async () => {
		const w = world({ features: [F.storage], lakehouse: false });
		w.warehouse.down = true;
		expect((await w.harness.create(OPERATOR, F.storage, SAMPLE)).ok).toBe(false);
		expect(await w.harness.features.list(F.storage)).toHaveLength(0);
	});

	test("Given two samplers in one hour, when both write, then one row exists", async () => {
		const w = world({ features: [F.storage], lakehouse: false });
		w.warehouse.bytes.set("wh_memory", 50);
		const outcomes = await Promise.all([w.harness.create(OPERATOR, F.storage, SAMPLE), w.harness.create(OPERATOR, F.storage, SAMPLE)]);
		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect(await w.harness.features.list(F.storage)).toHaveLength(1);
	});
});
