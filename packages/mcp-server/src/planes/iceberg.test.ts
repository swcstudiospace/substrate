import { describe, expect, test } from "bun:test";
import { defined } from "../test-support.ts";
import { type Row, decodeAvro } from "./iceberg-format.ts";
import { LEDGER_EVENTS } from "./iceberg-schema.ts";
import { fakeCatalog, MemoryBucket } from "./iceberg-test-support.ts";
import { batchProperty, COMPACT_MIN_FILES, createRestCatalog, IcebergError, KEEP_SNAPSHOTS, Lakehouse, loadIcebergSettings, SNAPSHOT_MAX_AGE_MS } from "./iceberg.ts";

const T0 = Date.UTC(2026, 11, 1);
const COMMIT = { commit: true } as const;
const rowsFor = (n: number): Row[] => [0, 1].map((i) => ({ session_id: `s${n}`, ts: new Date(T0 + n * 1000 + i).toISOString(), event_id: `e${n}-${i}`, hash: `h${n}${i}`, prev: "" }));

function setup(token?: string) {
	const bucket = new MemoryBucket();
	const server = fakeCatalog("lake", token === undefined ? {} : { token });
	const clock = { ms: T0 };
	return { bucket, server, clock, lake: new Lakehouse({ catalog: server.catalog, store: bucket, bucket: "lake", now: () => clock.ms }) };
}
const all = async (lake: Lakehouse): Promise<Row[]> => (await Array.fromAsync(lake.batches(LEDGER_EVENTS))).flat();
const snapshots = (server: ReturnType<typeof fakeCatalog>) => defined(server.tables.get("ledger_events")).snapshots;

describe("Iceberg settings (XFD-12)", () => {
	test("off and unset need nothing; shadow and enforce need a catalog URL, which keeps its path", () => {
		expect(loadIcebergSettings({ SUBSTRATE_ICEBERG_CATALOG_URL: "junk" })).toEqual({ mode: "off", catalogUrl: null, warehouse: null });
		expect(loadIcebergSettings({ SUBSTRATE_ICEBERG: "shadow", SUBSTRATE_ICEBERG_CATALOG_URL: "https://catalog.test/acct/bucket/", SUBSTRATE_ICEBERG_WAREHOUSE: "acct_bucket" })).toEqual({ mode: "shadow", catalogUrl: "https://catalog.test/acct/bucket", warehouse: "acct_bucket" });
	});
	test("a plaintext host, a URL with credentials and a bad mode are refused by variable name, never quoted", () => {
		for (const url of [undefined, "http://catalog.test", "https://user:hunter2@catalog.test/x", "https://catalog.test/?token=hunter2"]) {
			const load = () => loadIcebergSettings({ SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_ICEBERG_CATALOG_URL: url });
			expect(load).toThrow("SUBSTRATE_ICEBERG_CATALOG_URL");
			expect(load).not.toThrow("hunter2");
		}
		expect(() => loadIcebergSettings({ SUBSTRATE_ICEBERG: "on" })).toThrow("SUBSTRATE_ICEBERG must be");
	});
});

describe("the REST catalog", () => {
	test("health asks the catalog and the bucket, writes nothing, and the token rides only in the header", async () => {
		const { lake, server, bucket } = setup("sentinel-token");
		await lake.health();
		expect(server.requests).toEqual(["GET /base/v1/config"]);
		expect(server.headers[0]?.get("authorization")).toBe("Bearer sentinel-token");
		expect(bucket.calls).toEqual(["exists substrate-health"]);
	});
	test("a failing catalog or bucket is one typed error with no detail", async () => {
		const { lake, server, bucket } = setup("sentinel-token");
		server.failWith = 500;
		const failure = await lake.health().catch((cause: unknown) => cause);
		expect(failure).toBeInstanceOf(IcebergError);
		expect(failure).toMatchObject({ rule: "unavailable", message: "the Iceberg catalog answered http 500" });
		server.failWith = null;
		bucket.exists = async () => {
			throw new Error("bucket lake on host x refused key sentinel");
		};
		await expect(lake.health()).rejects.toMatchObject({ rule: "storage", message: "the lakehouse bucket did not answer" });
		await expect(createRestCatalog({ url: "https://c.test", warehouse: null, fetchImpl: (async () => Promise.reject(new Error("https://c.test sentinel"))) as unknown as typeof fetch }).probe()).rejects.toMatchObject({ message: "the Iceberg catalog did not answer" });
	});
	test("a token provider is asked on each call, so the token a later call rides can be a refreshed one", async () => {
		const seen: (string | null)[] = [];
		let minted = 0;
		const catalog = createRestCatalog({
			url: "https://c.test",
			warehouse: null,
			tokenProvider: async () => `minted-${++minted}`,
			fetchImpl: (async (_input: string, init: RequestInit) => {
				seen.push(new Headers(init.headers).get("authorization"));
				return new Response("{}");
			}) as unknown as typeof fetch,
		});
		await catalog.probe();
		await catalog.probe();
		expect(seen).toEqual(["Bearer minted-1", "Bearer minted-2"]);
		expect(minted).toBe(2);
	});
	test("a token provider's refusal reaches the caller as its own typed error", async () => {
		const catalog = createRestCatalog({
			url: "https://c.test",
			warehouse: null,
			tokenProvider: async () => {
				throw new IcebergError("unavailable", "the Iceberg catalog token could not be minted");
			},
			fetchImpl: (async () => new Response("{}")) as unknown as typeof fetch,
		});
		await expect(catalog.probe()).rejects.toMatchObject({ rule: "unavailable", message: "the Iceberg catalog token could not be minted" });
	});
	test("a 64-bit snapshot id from another writer survives the read, the assertion and the write", async () => {
		const wideId = "8744736658442914487";
		const sent: string[] = [];
		const metadata = `{"metadata":{"format-version":2,"table-uuid":"u","location":"s3://lake/t","last-sequence-number":1,"current-schema-id":0,"schemas":[{"schema-id":0,"fields":[]}],"partition-specs":[],"current-snapshot-id":${wideId},"snapshots":[{"snapshot-id":${wideId},"timestamp-ms":1,"manifest-list":"s3://lake/m"}]}}`;
		const catalog = createRestCatalog({
			url: "https://c.test",
			warehouse: null,
			fetchImpl: (async (input: string, init: RequestInit) => {
				if (init.method === "POST") sent.push(String(init.body));
				return new Response(input.endsWith("/config") ? "{}" : metadata);
			}) as unknown as typeof fetch,
		});
		const state = defined(await catalog.load("t"));
		expect(state.currentId).toBe(wideId);
		await catalog.commit("t", [], [{ action: "remove-snapshots", "snapshot-ids": [`\u0001${wideId}`] }]);
		expect(sent).toEqual([`{"requirements":[],"updates":[{"action":"remove-snapshots","snapshot-ids":[${wideId}]}]}`]);
	});
});

describe("append", () => {
	test("each batch is one snapshot; the same batch again is present and other content under its key is refused", async () => {
		const { lake, server } = setup();
		expect(await lake.append(LEDGER_EVENTS, "a", rowsFor(1), COMMIT)).toEqual({ state: "committed", rows: 2 });
		expect(await lake.append(LEDGER_EVENTS, "b", rowsFor(2), COMMIT)).toEqual({ state: "committed", rows: 2 });
		expect(await lake.append(LEDGER_EVENTS, "a", rowsFor(1), COMMIT)).toEqual({ state: "present", rows: 2 });
		await expect(lake.append(LEDGER_EVENTS, "a", rowsFor(3), COMMIT)).rejects.toMatchObject({ rule: "batch" });
		expect(snapshots(server)).toHaveLength(2);
		expect(await all(lake)).toEqual([...rowsFor(1), ...rowsFor(2)]);
	});
	test("a plan creates no table and writes no object", async () => {
		const { lake, server, bucket } = setup();
		expect(await lake.append(LEDGER_EVENTS, "a", rowsFor(1), { commit: false })).toEqual({ state: "planned", rows: 2 });
		expect(server.tables.size).toBe(0);
		expect(server.requests.some((request) => request.startsWith("POST"))).toBe(false);
		expect(bucket.map.size).toBe(0);
		expect(await lake.append(LEDGER_EVENTS, "a", [], COMMIT)).toEqual({ state: "present", rows: 0 });
	});
	test("a writer that lost the race is told so, and its rerun lands on top", async () => {
		const { lake, server, bucket } = setup();
		await lake.append(LEDGER_EVENTS, "a", rowsFor(1), COMMIT);
		const other = new Lakehouse({ catalog: server.catalog, store: bucket, bucket: "lake" });
		server.beforeCommit = async () => void (await other.append(LEDGER_EVENTS, "b", rowsFor(2), COMMIT));
		await expect(lake.append(LEDGER_EVENTS, "c", rowsFor(3), COMMIT)).rejects.toMatchObject({ rule: "conflict" });
		expect(await all(lake)).toHaveLength(4);
		await lake.append(LEDGER_EVENTS, "c", rowsFor(3), COMMIT);
		expect(await all(lake)).toHaveLength(6);
	});
	test("a live table with other columns, or outside the bucket, is refused before anything is written", async () => {
		const { lake, server, bucket } = setup();
		await lake.append(LEDGER_EVENTS, "a", rowsFor(1), COMMIT);
		const meta = defined(server.tables.get("ledger_events"));
		const objects = bucket.map.size;
		const schemas = meta.schemas;
		meta.schemas = [{ "schema-id": 0, fields: [{ id: 1, name: "session_id", type: "long", required: true }] }];
		await expect(lake.append(LEDGER_EVENTS, "b", rowsFor(2), COMMIT)).rejects.toMatchObject({ rule: "schema" });
		meta.schemas = schemas;
		meta.location = "s3://elsewhere/t";
		await expect(lake.append(LEDGER_EVENTS, "b", rowsFor(2), COMMIT)).rejects.toMatchObject({ rule: "unsupported" });
		expect(bucket.map.size).toBe(objects);
	});
});

describe("maintenance (XFD-15)", () => {
	const fill = async (s: ReturnType<typeof setup>, batches: number) => {
		for (let n = 0; n < batches; n++) {
			s.clock.ms = T0 + n * 3_600_000;
			await s.lake.append(LEDGER_EVENTS, `b${n}`, rowsFor(n), COMMIT);
		}
	};
	test("the plan lists expiring snapshots and compactions and changes nothing", async () => {
		const s = setup();
		await fill(s, COMPACT_MIN_FILES + 1);
		s.clock.ms = T0 + SNAPSHOT_MAX_AGE_MS + 2.5 * 3_600_000;
		const before = { tables: structuredClone(Object.fromEntries(s.server.tables)), objects: [...s.bucket.map.keys()] };
		s.server.requests.length = 0;
		s.bucket.calls.length = 0;
		const plan = await s.lake.planMaintenance(LEDGER_EVENTS);
		expect(plan).toMatchObject({ table: "ledger_events", snapshots: COMPACT_MIN_FILES + 1 });
		expect(plan.expire).toEqual(snapshots(s.server).slice(0, 3).map((snapshot) => String(snapshot["snapshot-id"])));
		expect(plan.compact).toHaveLength(COMPACT_MIN_FILES + 1);
		// Only the manifest lists: each later snapshot still names the earlier manifests and files.
		expect(plan.unreferenced).toHaveLength(3);
		expect(s.server.requests.every((request) => request.startsWith("GET"))).toBe(true);
		expect(s.bucket.calls.every((call) => call.startsWith("read"))).toBe(true);
		expect({ tables: Object.fromEntries(s.server.tables), objects: [...s.bucket.map.keys()] }).toEqual(before);
	});
	test("few files, young snapshots, the newest five and a tagged snapshot are left alone; a missing table is an empty plan", async () => {
		const s = setup();
		expect(await s.lake.planMaintenance(LEDGER_EVENTS)).toEqual({ table: "ledger_events", snapshots: 0, expire: [], compact: [], unreferenced: [] });
		await fill(s, KEEP_SNAPSHOTS + 1);
		expect(await s.lake.planMaintenance(LEDGER_EVENTS)).toMatchObject({ expire: [], compact: [] });
		s.clock.ms = T0 + 100 * SNAPSHOT_MAX_AGE_MS;
		expect((await s.lake.planMaintenance(LEDGER_EVENTS)).expire).toHaveLength(1);
		defined(s.server.tables.get("ledger_events")).refs = { audit: { type: "tag", "snapshot-id": snapshots(s.server)[0]?.["snapshot-id"] } };
		expect((await s.lake.planMaintenance(LEDGER_EVENTS)).expire).toEqual([]);
	});
	test("applied: one file holds the same rows, the planned snapshots are gone, no object is deleted, and a batch is still known", async () => {
		const s = setup();
		await fill(s, COMPACT_MIN_FILES + 1);
		s.clock.ms = T0 + 2 * SNAPSHOT_MAX_AGE_MS;
		const rows = await all(s.lake);
		const plan = await s.lake.applyMaintenance(LEDGER_EVENTS);
		expect(plan.expire).toHaveLength(COMPACT_MIN_FILES + 1 - KEEP_SNAPSHOTS);
		expect(await all(s.lake)).toEqual(rows);
		expect(await Array.fromAsync(s.lake.batches(LEDGER_EVENTS))).toHaveLength(1);
		expect(snapshots(s.server)).toHaveLength(KEEP_SNAPSHOTS + 1);
		expect(s.bucket.calls.some((call) => call.startsWith("delete"))).toBe(false);
		expect(await s.lake.append(LEDGER_EVENTS, "b0", rowsFor(0), COMMIT)).toEqual({ state: "present", rows: 2 });
		expect(defined(s.server.tables.get("ledger_events")).properties[batchProperty("b0")]).toMatch(/^[0-9a-f]{64}$/);
		// The next append carries the compacted manifest forward, and its counts are right.
		await s.lake.append(LEDGER_EVENTS, "late", rowsFor(50), COMMIT);
		expect(await all(s.lake)).toEqual([...rows, ...rowsFor(50)]);
		expect(snapshots(s.server).at(-1)?.summary).toMatchObject({ "total-records": String(rows.length + 2), "total-data-files": "2" });
	});
	test("a table with delete files is refused, not misread", async () => {
		const s = setup();
		await fill(s, 1);
		const list = defined([...s.bucket.map.keys()].find((key) => key.includes("/snap-")));
		const [manifest] = decodeAvro(defined(s.bucket.map.get(list)));
		expect(manifest?.["517"]).toBe(0);
		const file = Buffer.from(defined(s.bucket.map.get(list)));
		// content follows partition_spec_id, both one-byte zigzag ints after the path and length.
		const path = String(manifest?.["500"]);
		const at = file.lastIndexOf(path) + path.length;
		const length = Number(manifest?.["501"]) * 2 > 0x3fff ? 3 : 2;
		file[at + length + 1] = 2;
		s.bucket.map.set(list, file);
		await expect(all(s.lake)).rejects.toMatchObject({ rule: "unsupported" });
	});
});
