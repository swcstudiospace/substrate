/** XFD-31, XFD-36 and XFD-39 over the lakehouse: the live Iceberg leg and its backfill, on a fake catalog and an in-memory bucket. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { openStores } from "./cross-resource-run.ts";
import { databendManifest, icebergBackfill, icebergManifest, readManifests } from "./fabric/consistency-live.ts";
import { runBackfill } from "./fabric/backfill.ts";
import { type ManifestRead, tripleCheck, verifyManifests } from "./fabric/manifest.ts";
import { openLakehouse } from "./iceberg-lakehouse-open.ts";
import { archiveOf, chainEvents } from "./iceberg-lakehouse-support.ts";
import { writePeriod } from "./iceberg-lakehouse.ts";
import { exportPeriod } from "./ledger-period-archive.ts";
import { fakeCatalog, MemoryBucket } from "./planes/iceberg-test-support.ts";
import { Lakehouse } from "./planes/iceberg.ts";

const DAY = "2026-12-01";
const GAP = "2026-12-02";
const LAST = "2026-12-03";
const NOW = Date.parse("2026-12-10T00:00:00.000Z");
const RANGE = { from: `${DAY}T00:00:00.000Z`, to: "2026-12-04T00:00:00.000Z" };

/** Three days of which the middle one has no archive. */
async function setup() {
	const bucket = new MemoryBucket();
	const server = fakeCatalog("lake");
	const lake = new Lakehouse({ catalog: server.catalog, store: bucket, bucket: "lake" });
	const events = new Map([DAY, LAST].map((day) => [day, chainEvents(day, 4)]));
	const archive = archiveOf(bucket, (day) => events.get(day) ?? []);
	for (const day of events.keys()) expect((await exportPeriod(archive, day)).ok).toBe(true);
	const ledger: ManifestRead = { state: "read", truncated: false, rows: (events.get(DAY) ?? []).map((event) => ({ id: event.id, tsMs: Date.parse(event.ts), hash: event.hash })) };
	return { bucket, server, lake, archive, ledger };
}

const off = { state: "off", reason: "unset" } as const;
const reads = (ledger: ManifestRead, iceberg: ManifestRead) => ({ greptime: ledger, timescale: off, databend: off, iceberg });

describe("the Iceberg leg (XFD-31, XFD-36)", () => {
	test("a written day matches the ledger, and an injected mismatch is named", async () => {
		const s = await setup();
		await writePeriod(s.archive, s.lake, DAY, { commit: true });
		const iceberg = await icebergManifest(s.lake, DAY);
		const clean = verifyManifests(DAY, reads(s.ledger, iceberg), NOW);
		expect([clean.clean, clean.mismatches]).toEqual([true, 0]);
		expect(tripleCheck(DAY, reads(s.ledger, iceberg)).verdict).toBe("partial");

		if (s.ledger.state !== "read") throw new Error("unreachable");
		const edited: ManifestRead = { ...s.ledger, rows: s.ledger.rows.map((row, i) => (i === 3 ? { ...row, hash: "f".repeat(64) } : row)) };
		expect(verifyManifests(DAY, reads(edited, iceberg), NOW).stores.find((row) => row.store === "iceberg")).toMatchObject({ verdict: "mismatch", mismatches: { differing: 1 } });
		expect(tripleCheck(DAY, reads(edited, iceberg))).toMatchObject({ verdict: "diverged" });
	});

	test("a day ledger_periods does not name is failed, not judged; without a reader the leg is off", async () => {
		const s = await setup();
		expect(await icebergManifest(s.lake, DAY)).toEqual({ state: "failed", reason: "the day is not in ledger_periods" });
		const databend = { configured: false, query: async () => ({ ok: false as const, reason: "auth" as const }), snapshot: () => ({ version: null, database: "wh", latencyMs: null }) };
		expect((await databendManifest(databend, DAY)).state).toBe("off");
		expect((await readManifests({ greptime: null, timescale: null, databend }, DAY)).iceberg).toEqual({ state: "off", reason: "SUBSTRATE_ICEBERG is off" });
	});
});

describe("the Iceberg backfill (XFD-39)", () => {
	const memory = () => {
		let saved: string | null = null;
		return { loadCursor: async () => saved, saveCursor: async (cursor: string) => {
			saved = cursor;
		} };
	};

	test("a dry run writes nothing; apply writes the archived days once and leaves out the one with no archive", async () => {
		const s = await setup();
		const cursor = memory();
		const dry = await runBackfill("iceberg", icebergBackfill(s.archive, s.lake, RANGE, cursor), { apply: false, batch: 2 });
		expect(dry).toMatchObject({ rows: 3, fresh: 3, written: 0, complete: true });
		expect([s.server.tables.size, await cursor.loadCursor()]).toEqual([0, null]);

		const applied = await runBackfill("iceberg", icebergBackfill(s.archive, s.lake, RANGE, cursor), { apply: true, batch: 2 });
		expect(applied).toMatchObject({ rows: 3, fresh: 3, written: 2, complete: true });
		expect([await cursor.loadCursor(), (await icebergManifest(s.lake, LAST)).state, (await icebergManifest(s.lake, GAP)).state]).toEqual([LAST, "read", "failed"]);
		expect(await runBackfill("iceberg", icebergBackfill(s.archive, s.lake, RANGE, memory()), { apply: true })).toMatchObject({ duplicates: 2, fresh: 1, written: 0 });
	});

	test("an archive that does not verify stops the run", async () => {
		const s = await setup();
		for (const key of s.bucket.map.keys()) if (key.includes("blobs/")) s.bucket.map.set(key, new TextEncoder().encode("{}"));
		expect(await runBackfill("iceberg", icebergBackfill(s.archive, s.lake, RANGE, memory()), { apply: true })).toMatchObject({ stopped: "plane-failed", written: 0 });
	});
});

describe("check:resources over an unusable Iceberg setting", () => {
	const bad = `not-a-url-${crypto.randomUUID()}`;
	const env = { SUBSTRATE_ICEBERG: "shadow", SUBSTRATE_ICEBERG_CATALOG_URL: bad };

	test("a bad catalog URL fails the Iceberg leg and backfill by variable name, not the whole run", async () => {
		const opened = openStores(loadConfig({}), env);
		const { iceberg, databend } = await opened.stores.manifests(DAY);
		expect(iceberg).toMatchObject({ state: "failed", reason: expect.stringContaining("SUBSTRATE_ICEBERG_CATALOG_URL") });
		expect(JSON.stringify(iceberg)).not.toContain(bad);
		expect(databend.state).toBe("off");
		const request = { plane: "iceberg", apply: false, batch: undefined, maxRows: undefined, cursorFile: null } as const;
		expect(await opened.stores.backfill({ ...request, range: RANGE })).toContain("SUBSTRATE_ICEBERG_CATALOG_URL");
		await opened.close();
	});

	test("a ranged plane without its range is refused, never filled into Qdrant", async () => {
		const opened = openStores(loadConfig({}), env);
		const answer = await opened.stores.backfill({ plane: "iceberg", range: null, apply: false, batch: undefined, maxRows: undefined, cursorFile: null });
		expect(answer).toBe("iceberg backfill needs a day range");
		await opened.close();
	});
});

describe("opening the lakehouse from the environment", () => {
	const on = { SUBSTRATE_ICEBERG: "shadow", SUBSTRATE_ICEBERG_CATALOG_URL: "http://127.0.0.1:1" };

	test("off is null, a missing setting is named, and shadow never commits", () => {
		expect(openLakehouse({})).toBeNull();
		expect(openLakehouse(on)).toContain("SUBSTRATE_LEDGER_ARCHIVE_BUCKET");
		expect(openLakehouse({ ...on, SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" })).toContain("SUBSTRATE_R2_ENDPOINT");
		const opened = openLakehouse({ ...on, SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" }, { store: new MemoryBucket() });
		expect(typeof opened === "object" && opened?.commit).toBe(false);
	});

	const polaris = {
		SUBSTRATE_ICEBERG_CLIENT_ID: "lakehouse-id",
		SUBSTRATE_ICEBERG_CLIENT_SECRET: "lakehouse-secret",
		SUBSTRATE_ICEBERG_S3_ENDPOINT: "http://127.0.0.1:19000",
		SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID: "lakehouse-key",
		SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY: "lakehouse-key-secret",
	};

	test("a configured Polaris credential opens the lakehouse with no R2 settings at all (D6)", () => {
		const opened = openLakehouse({ ...on, SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake", ...polaris }, { store: new MemoryBucket() });
		expect(typeof opened === "object" && opened?.commit).toBe(false);
		const enforce = openLakehouse({ ...on, SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake", ...polaris }, { store: new MemoryBucket() });
		expect(typeof enforce === "object" && enforce?.commit).toBe(true);
	});

	test("half a Polaris credential is refused by variable name, not opened (D6)", () => {
		expect(() => openLakehouse({ ...on, SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake", SUBSTRATE_ICEBERG_CLIENT_ID: "lakehouse-id" })).toThrow("SUBSTRATE_ICEBERG_CLIENT_SECRET");
	});
});
