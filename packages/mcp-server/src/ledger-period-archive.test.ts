import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { S3Like } from "./blob-store-s3.ts";
import { LocalBlobStore, sha256Digest } from "./blob-store.ts";
import type { GreptimeConfig } from "./config.ts";
import { loadLedgerSettings } from "./ledger-settings.ts";
import { canonicalJson, eventHash } from "./event.ts";
import { type ExportPage, type ExportWindowQuery, GreptimeClient } from "./greptime.ts";
import { greptimePeriodReader } from "./ledger-period-archive-greptime.ts";
import { ArchiveStoreError, S3ArchiveObjectStore } from "./ledger-period-archive-s3.ts";
import {
	type ArchiveObjectStore,
	exportPeriod,
	manifestKey,
	type PeriodArchivePorts,
	PeriodReadError,
	restorePeriod,
	ttlWindowMs,
	verifyPeriod,
	verifyTtlWindow,
} from "./ledger-period-archive.ts";
import type { SubstrateEvent } from "./types.ts";

const PERIOD = "2026-12-14";
/** A period the real clock has long passed, so a TTL applied through `applyTtl` expires it. */
const OLD = "2020-01-01";
const CLOCK = new Date("2026-12-15T03:30:00.000Z");
/** A `now` at which a 180-day TTL expires `PERIOD` and not `2027-06-14`. */
const LATER = new Date("2027-06-15T00:00:00.000Z");
const TTL_180D = ttlWindowMs("180d");
const enc = new TextEncoder();
const config: GreptimeConfig = { url: "http://greptime.test", user: "u", password: "p", db: "substrate" };

let base: string;
const originalFetch = globalThis.fetch;

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "period-archive-"));
});

afterEach(() => {
	rmSync(base, { recursive: true, force: true });
	globalThis.fetch = originalFetch;
});

/** A hash-linked chain of `n` events in one session, each hashed with the ledger's own `eventHash`. */
function chain(n: number, summaryFor: (i: number) => string = (i) => `event ${i}`, period = PERIOD): SubstrateEvent[] {
	const events: SubstrateEvent[] = [];
	let prev: string | null = null;
	for (let i = 0; i < n; i++) {
		const body = {
			id: `evt-${String(i).padStart(3, "0")}`,
			ts: `${period}T00:00:${String(i).padStart(2, "0")}.000Z`,
			surface: "substrate" as const,
			session_id: "s-1",
			graph_id: "g-1",
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent" as const,
			kind: "note" as const,
			summary: summaryFor(i),
			payload: { i },
			prev,
		};
		const hash = eventHash(body);
		events.push({ ...body, hash });
		prev = hash;
	}
	return events;
}

class MemoryObjects implements ArchiveObjectStore {
	readonly map = new Map<string, Uint8Array>();
	async write(key: string, bytes: Uint8Array): Promise<void> {
		this.map.set(key, bytes);
	}
	async read(key: string): Promise<Uint8Array | null> {
		return this.map.get(key) ?? null;
	}
}

function harness(events: SubstrateEvent[] = chain(3), period = PERIOD) {
	const blobs = new LocalBlobStore(join(base, "blobs"));
	const objects = new MemoryObjects();
	const ports: PeriodArchivePorts = {
		readPeriod: async () => events,
		blobs,
		objects,
		now: () => CLOCK,
		liveHead: async () => events.at(-1)?.hash ?? null,
		livePeriods: async () => [period],
	};
	return { blobs, objects, ports };
}

async function readManifest(objects: ArchiveObjectStore, period = PERIOD): Promise<Record<string, unknown>> {
	const raw = await objects.read(manifestKey(period));
	if (raw === null) throw new Error("no manifest");
	return JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
}

/** The `exportWindow` row shape for one event: `ts` as epoch millis and `payload` as JSON text, as Greptime stores it. */
function toRow(event: SubstrateEvent): Record<string, unknown> {
	return { ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) };
}

/** An `exportWindow` over `events`: `[from, to)` on `ts`, `(ts, id)` keyset pages of `limit` rows. */
function pagedSource(events: SubstrateEvent[]) {
	return {
		async exportWindow(query: ExportWindowQuery): Promise<ExportPage> {
			const sorted = [...events].sort((a, b) => (a.ts === b.ts ? (a.id < b.id ? -1 : 1) : a.ts < b.ts ? -1 : 1));
			const after = query.after;
			const inWindow = sorted.filter(
				(event) =>
					event.ts >= query.from &&
					event.ts < query.to &&
					(after === undefined || event.ts > after.ts || (event.ts === after.ts && event.id > after.id)),
			);
			const page = inWindow.slice(0, query.limit);
			const last = page.at(-1);
			const next = inWindow.length > page.length && last !== undefined ? { ts: last.ts, id: last.id } : null;
			return { events: page.map(toRow), ingest: [], anchors: [], next };
		},
	};
}

/** A Greptime reply for `SHOW CREATE TABLE` and an affected-rows reply for every other statement. */
function stubRetentionTables(ttls: Partial<Record<"agent_events" | "event_ingest", string>>): { sql: string[] } {
	const sql: string[] = [];
	globalThis.fetch = (async (_url: string, init: RequestInit) => {
		const statement = new URLSearchParams(String(init.body)).get("sql") ?? "";
		sql.push(statement);
		const table = /SHOW CREATE TABLE "([^"]+)"/.exec(statement)?.[1];
		const ttl = table === undefined ? undefined : ttls[table as "agent_events" | "event_ingest"];
		const reply =
			table === undefined
				? { output: [{ affectedrows: 1 }] }
				: {
						output: [
							{
								records: {
									schema: { column_schemas: [{ name: "Table" }, { name: "Create Table" }] },
									rows: [[table, `... WITH( append_mode = 'true'${ttl ? `, ttl = '${ttl}'` : ""} )`]],
								},
							},
						],
					};
		return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
	}) as unknown as typeof fetch;
	return { sql };
}

/** Run `applyTtl` at 180 days with the given archive gate and return its boot warnings. */
async function runApplyTtl(archive?: { flag: "off" } | { flag: "on"; ports: PeriodArchivePorts }): Promise<string[]> {
	const client = new GreptimeClient(config, { ledger: loadLedgerSettings({ SUBSTRATE_LEDGER_TTL: "180d" }) });
	const warnings: string[] = [];
	await client["applyTtl"](warnings, archive);
	return warnings;
}

const alters = (sql: string[]): string[] => sql.filter((statement) => statement.startsWith("ALTER"));

describe("TTL window gate", () => {
	test("(a) a mismatched manifest refuses the window with a named code, and nothing is altered", async () => {
		const { ports, objects } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const manifest = await readManifest(objects);
		manifest.count = 99;
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));

		const outcome = await verifyTtlWindow(ports, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("manifest_mismatch");
		expect(outcome.refusal.message).toContain(PERIOD);
	});

	test("(b) every expiring period verified: the window passes and names the expiring periods", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const outcome = await verifyTtlWindow(ports, TTL_180D, LATER);
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) throw new Error("unreachable");
		expect(outcome.value).toEqual([PERIOD]);
	});

	test("(b) a period newer than the window is not required to be archived", async () => {
		const { ports } = harness();
		const newer = { ...ports, livePeriods: async () => ["2027-06-14"] };
		const outcome = await verifyTtlWindow(newer, TTL_180D, LATER);
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) throw new Error("unreachable");
		expect(outcome.value).toEqual([]);
	});

	test("(c) one expiring period with no manifest refuses the window, and the refusal names only period ids", async () => {
		const summary = "secret event content";
		const { ports } = harness(chain(3, () => summary));
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const withUnarchived = { ...ports, livePeriods: async () => [PERIOD, "2026-12-13"] };

		const outcome = await verifyTtlWindow(withUnarchived, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("manifest_missing");
		expect(outcome.refusal.message).toContain("2026-12-13 (manifest_missing)");
		expect(outcome.refusal.message).not.toContain(PERIOD);
		expect(outcome.refusal.message).not.toContain(summary);
	});

	test("(d) a manifest that disagrees with its events refuses the window", async () => {
		const { ports, objects } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const manifest = await readManifest(objects);
		manifest.chain_head = "0".repeat(64);
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));

		const outcome = await verifyTtlWindow(ports, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("manifest_mismatch");
	});

	test("(d) a live chain head that differs from the manifest refuses the window", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const diverged = { ...ports, liveHead: async () => "f".repeat(64) };

		const outcome = await verifyTtlWindow(diverged, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("live_mismatch");
		expect(outcome.refusal.message).toContain(PERIOD);
	});

	test("(e) a live head that is unavailable refuses the window: no port, and a rejected port", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const absent = { ...ports, liveHead: undefined };
		const absentOutcome = await verifyTtlWindow(absent, TTL_180D, LATER);
		expect(absentOutcome.ok).toBe(false);
		if (absentOutcome.ok) throw new Error("unreachable");
		expect(absentOutcome.refusal.code).toBe("live_unavailable");

		const rejecting = {
			...ports,
			liveHead: async (): Promise<string | null> => {
				throw new Error("connection refused");
			},
		};
		const rejectedOutcome = await verifyTtlWindow(rejecting, TTL_180D, LATER);
		expect(rejectedOutcome.ok).toBe(false);
		if (rejectedOutcome.ok) throw new Error("unreachable");
		expect(rejectedOutcome.refusal.code).toBe("live_unavailable");
	});

	test("(e) an unavailable live-period list refuses the window", async () => {
		const { ports } = harness();
		const absent = { ...ports, livePeriods: undefined };
		const outcome = await verifyTtlWindow(absent, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("live_unavailable");
	});

	test("a missing blob refuses the window", async () => {
		const { ports, blobs } = harness();
		const exported = await exportPeriod(ports, PERIOD);
		if (!exported.ok) throw new Error(exported.refusal.message);
		expect(await blobs.remove(exported.value.sha256)).toBe(true);

		const outcome = await verifyTtlWindow(ports, TTL_180D, LATER);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("blob_missing");
	});

	test("a duration is the span it names, with the shortest month and year", () => {
		expect(ttlWindowMs("180d")).toBe(180 * 86_400_000);
		expect(ttlWindowMs("4320h")).toBe(180 * 86_400_000);
		expect(ttlWindowMs("1h 30m")).toBe(90 * 60_000);
		expect(ttlWindowMs("2w")).toBe(14 * 86_400_000);
	});
});

describe("retention ALTER through applyTtl", () => {
	test("(a) gate off: applyTtl issues exactly the ALTER it issued before the gate existed", async () => {
		const { sql } = stubRetentionTables({ agent_events: "7d", event_ingest: "180d" });
		const warnings = await runApplyTtl();
		expect(warnings).toEqual([]);
		expect(alters(sql)).toEqual([`ALTER TABLE "agent_events" SET 'ttl'='180d'`]);
	});

	test("(b) gate on, every expiring period verified: the ALTER is issued exactly once", async () => {
		const { ports } = harness(chain(3, undefined, OLD), OLD);
		expect((await exportPeriod(ports, OLD)).ok).toBe(true);
		const { sql } = stubRetentionTables({ agent_events: "7d", event_ingest: "180d" });

		const warnings = await runApplyTtl({ flag: "on", ports });
		expect(warnings).toEqual([]);
		expect(alters(sql)).toEqual([`ALTER TABLE "agent_events" SET 'ttl'='180d'`]);
	});

	test("(c) gate on, one expiring period has no manifest: no ALTER, and the warning names only period ids", async () => {
		const summary = "secret event content";
		const base1 = harness(chain(3, () => summary), OLD);
		expect((await exportPeriod(base1.ports, OLD)).ok).toBe(true);
		const ports = { ...base1.ports, livePeriods: async () => [OLD, "2020-01-02"] };
		const { sql } = stubRetentionTables({});

		const warnings = await runApplyTtl({ flag: "on", ports });
		expect(alters(sql)).toEqual([]);
		expect(warnings).toHaveLength(2);
		for (const warning of warnings) {
			expect(warning).toContain("SUBSTRATE_LEDGER_TTL=180d was not applied");
			expect(warning).toContain("2020-01-02 (manifest_missing)");
			expect(warning).not.toContain(summary);
		}
	});

	test("(d) gate on, a manifest mismatch refuses the ALTER", async () => {
		const { ports, objects } = harness(chain(3, undefined, OLD), OLD);
		expect((await exportPeriod(ports, OLD)).ok).toBe(true);
		const manifest = await readManifest(objects, OLD);
		manifest.count = 99;
		await objects.write(manifestKey(OLD), enc.encode(canonicalJson(manifest)));
		const { sql } = stubRetentionTables({ agent_events: "7d", event_ingest: "7d" });

		const warnings = await runApplyTtl({ flag: "on", ports });
		expect(alters(sql)).toEqual([]);
		expect(warnings).toHaveLength(2);
		for (const warning of warnings) expect(warning).toContain("manifest_mismatch");
	});

	test("(e) gate on, the live head is unavailable: no ALTER", async () => {
		const { ports } = harness(chain(3, undefined, OLD), OLD);
		expect((await exportPeriod(ports, OLD)).ok).toBe(true);
		const { sql } = stubRetentionTables({ agent_events: "7d", event_ingest: "7d" });

		const warnings = await runApplyTtl({ flag: "on", ports: { ...ports, liveHead: undefined } });
		expect(alters(sql)).toEqual([]);
		expect(warnings).toHaveLength(2);
		for (const warning of warnings) expect(warning).toContain("live_unavailable");
	});
});

describe("period read bounds", () => {
	test("(g) a period read truncated at the row cap is a refusal, and exportPeriod writes nothing", async () => {
		const events = chain(6);
		const readPeriod = greptimePeriodReader(pagedSource(events), { pageSize: 2, maxRows: 4 });
		await expect(readPeriod(PERIOD)).rejects.toBeInstanceOf(PeriodReadError);
		await expect(readPeriod(PERIOD)).rejects.toMatchObject({ rule: "truncated" });

		const { ports, objects } = harness();
		const outcome = await exportPeriod({ ...ports, readPeriod }, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("read_refused");
		expect(await objects.read(manifestKey(PERIOD))).toBeNull();
	});

	test("a period read within the cap returns every event in archive order and round-trips through export", async () => {
		const events = chain(6);
		const readPeriod = greptimePeriodReader(pagedSource(events), { pageSize: 2, maxRows: 6 });
		const read = await readPeriod(PERIOD);
		expect(read).toEqual(events);

		const { ports } = harness();
		const outcome = await exportPeriod({ ...ports, readPeriod }, PERIOD);
		expect(outcome.ok).toBe(true);
		const verified = await verifyPeriod(ports, PERIOD);
		expect(verified.ok).toBe(true);
	});

	test("a read whose page is rejected is an unavailable read, not an empty period", async () => {
		const failing = {
			exportWindow: async (): Promise<ExportPage> => {
				throw new Error("503");
			},
		};
		const readPeriod = greptimePeriodReader(failing, { pageSize: 2 });
		await expect(readPeriod(PERIOD)).rejects.toMatchObject({ rule: "unavailable" });
	});

	test("a period read is refused against its deadline, not a hang", async () => {
		const hanging = {
			exportWindow: (): Promise<ExportPage> => new Promise<ExportPage>(() => {}),
		};
		const readPeriod = greptimePeriodReader(hanging, { callTimeoutMs: 5 });
		await expect(readPeriod(PERIOD)).rejects.toMatchObject({ rule: "timeout" });
	});
});

describe("S3 archive object store", () => {
	/** An `S3Like` double over a Map. `failWith` makes every call reject, as an unreachable bucket would. */
	class FakeS3 implements S3Like {
		readonly objects = new Map<string, Uint8Array>();
		failWith: string | null = null;
		#fail(): void {
			if (this.failWith !== null) throw new Error(this.failWith);
		}
		async write(key: string, data: Uint8Array): Promise<number> {
			this.#fail();
			this.objects.set(key, data);
			return data.byteLength;
		}
		file(key: string): { arrayBuffer(): Promise<ArrayBuffer> } {
			return {
				arrayBuffer: async () => {
					this.#fail();
					const bytes = this.objects.get(key);
					if (bytes === undefined) throw new Error("NoSuchKey");
					return bytes.slice().buffer as ArrayBuffer;
				},
			};
		}
		async exists(key: string): Promise<boolean> {
			this.#fail();
			return this.objects.has(key);
		}
		async delete(key: string): Promise<void> {
			this.#fail();
			this.objects.delete(key);
		}
	}

	test("(f) round-trips a manifest through an S3Like fake under the prefix, and an absent key is null", async () => {
		const fake = new FakeS3();
		const store = new S3ArchiveObjectStore(fake, { prefix: "ledger/" });
		const bytes = enc.encode('{"period":"2026-12-14"}');
		await store.write(manifestKey(PERIOD), bytes);

		expect(fake.objects.has(`ledger/${manifestKey(PERIOD)}`)).toBe(true);
		expect(await store.read(manifestKey(PERIOD))).toEqual(bytes);
		expect(await store.read(manifestKey("2026-12-13"))).toBeNull();
	});

	test("(f) a bucket that errors yields a typed ArchiveStoreError, never an empty result", async () => {
		const fake = new FakeS3();
		const store = new S3ArchiveObjectStore(fake);
		await store.write(manifestKey(PERIOD), enc.encode("{}"));

		fake.failWith = "503 SlowDown";
		const readFailure = await store.read(manifestKey(PERIOD)).catch((error: unknown) => error);
		expect(readFailure).toBeInstanceOf(ArchiveStoreError);
		expect(readFailure).toMatchObject({ rule: "io" });

		const writeFailure = await store.write(manifestKey(PERIOD), enc.encode("{}")).catch((error: unknown) => error);
		expect(writeFailure).toBeInstanceOf(ArchiveStoreError);
		expect(writeFailure).toMatchObject({ rule: "io" });
	});

	test("(f) a key that is not a relative path is refused before it reaches the bucket", async () => {
		const fake = new FakeS3();
		const store = new S3ArchiveObjectStore(fake);
		const failure = await store.write("archive/../escape", enc.encode("x")).catch((error: unknown) => error);
		expect(failure).toMatchObject({ rule: "bad_key" });
		expect(fake.objects.size).toBe(0);
	});

	test("an export and verify run through the S3 store and the local blob store", async () => {
		const fake = new FakeS3();
		const { ports } = harness();
		const s3Ports = { ...ports, objects: new S3ArchiveObjectStore(fake, { prefix: "archive-test/" }) };
		expect((await exportPeriod(s3Ports, PERIOD)).ok).toBe(true);
		const verified = await verifyPeriod(s3Ports, PERIOD, { liveHead: true });
		expect(verified.ok).toBe(true);
	});
});

describe("period archive export and verify", () => {
	test("(b-restore) an untampered period verifies, with or without the live comparison", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		expect((await verifyPeriod(ports, PERIOD)).ok).toBe(true);
		expect((await verifyPeriod(ports, PERIOD, { liveHead: true })).ok).toBe(true);
	});

	test("restore does not depend on the live ledger: it succeeds with no live-head port", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const restored = await restorePeriod({ ...ports, liveHead: undefined }, PERIOD);
		expect(restored.ok).toBe(true);
	});

	test("(c) a tampered archive refuses restore: changed blob bytes", async () => {
		const { ports } = harness(chain(3));
		const exported = await exportPeriod(ports, PERIOD);
		if (!exported.ok) throw new Error(exported.refusal.message);

		// LocalBlobStore keeps a blob at <root>/<first two hex>/<digest>.
		const path = join(base, "blobs", exported.value.sha256.slice(0, 2), exported.value.sha256);
		const original = readFileSync(path, "utf8");
		writeFileSync(path, original.replace("event 1", "event X"));

		const outcome = await restorePeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("blob_corrupt");
	});

	test("(c) a tampered archive refuses restore: re-sealed with a new digest, hash check still refuses", async () => {
		const honest = chain(3);
		const { ports, objects } = harness(honest);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		// An attacker who rewrites one event and re-seals the manifest's digest gets past the digest check,
		// but the edited event no longer hashes to its stored hash.
		const forged = honest.map((event, i) => (i === 1 ? { ...event, summary: "event X" } : event));
		const forgedBytes = enc.encode(forged.map((event) => canonicalJson(event)).join("\n") + "\n");
		const digest = await ports.blobs.put(forgedBytes);
		const manifest = await readManifest(objects);
		manifest.sha256 = digest;
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));

		const outcome = await restorePeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("event_hash_mismatch");
	});

	test("(d) exporting the same period twice yields a byte-identical manifest sha256", async () => {
		const { ports, objects } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const first = await objects.read(manifestKey(PERIOD));
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const second = await objects.read(manifestKey(PERIOD));

		expect(first).not.toBeNull();
		expect(second).not.toBeNull();
		expect(sha256Digest(second as Uint8Array)).toBe(sha256Digest(first as Uint8Array));
		expect(second).toEqual(first as Uint8Array);
	});

	test("restore of an untampered period returns the exported events in archive order", async () => {
		const events = chain(4);
		const { ports } = harness(events);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const restored = await restorePeriod(ports, PERIOD);
		expect(restored.ok).toBe(true);
		if (!restored.ok) throw new Error("unreachable");
		expect(restored.value).toEqual(events);
	});

	test("an empty period is refused and writes no manifest, so no TTL can follow a failed read", async () => {
		const { ports, objects } = harness([]);
		const outcome = await exportPeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("empty_period");
		expect(await objects.read(manifestKey(PERIOD))).toBeNull();
	});

	test("a period that is not a UTC day is refused before any read", async () => {
		const { ports } = harness();
		const outcome = await exportPeriod(ports, "2026-12-14/../x");
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("invalid_period");
	});

	test("a re-sealed blob with invalid UTF-8 is event_invalid, not a throw", async () => {
		const { ports, objects } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const fake = new Uint8Array([0xff, 0xfe, 0xfd, 0x0a]);
		const digest = await ports.blobs.put(fake);
		const manifest = await readManifest(objects);
		manifest.sha256 = digest;
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));
		const outcome = await verifyPeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("event_invalid");
		const window = await verifyTtlWindow(ports, TTL_180D, LATER);
		expect(window.ok).toBe(false);
		if (window.ok) throw new Error("unreachable");
		expect(window.refusal.code).toBe("event_invalid");
	});

	test("an unexpected blob-store failure is blob_unreadable, not a throw", async () => {
		const { ports } = harness();
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const failing = {
			...ports,
			blobs: {
				put: (bytes: Uint8Array) => ports.blobs.put(bytes),
				get: async (): Promise<Uint8Array | null> => {
					throw new Error("boom");
				},
				has: (digest: string) => ports.blobs.has(digest),
				remove: (digest: string) => ports.blobs.remove(digest),
			},
		};
		const outcome = await verifyPeriod(failing, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("blob_unreadable");
	});
});

describe("computed chain verification (D7)", () => {
	/** `n` events in one session with every stored prev absent, as Greptime rows mostly are; each hashed over its body. */
	function unchained(n: number, session: string, firstSecond: number): SubstrateEvent[] {
		const events: SubstrateEvent[] = [];
		for (let i = 0; i < n; i++) {
			const body = {
				id: `evt-${session}-${i}`,
				ts: `${PERIOD}T00:00:${String(firstSecond + i * 2).padStart(2, "0")}.000Z`,
				surface: "substrate" as const,
				session_id: session,
				graph_id: "g-1",
				node_id: null,
				linear_identifier: null,
				step: null,
				repo: null,
				branch: null,
				actor: "agent" as const,
				kind: "note" as const,
				summary: `event ${session} ${i}`,
				payload: { i },
				prev: null,
			};
			events.push({ ...body, hash: eventHash(body) });
		}
		return events;
	}

	test("a period whose stored prevs are absent verifies against the computed chain", async () => {
		// Two sessions interleaved in (ts, id) order, no stored prev anywhere: the estate's real shape,
		// which the stored-prev check refused outright (D6-F1).
		const first = unchained(2, "s-1", 0);
		const second = unchained(2, "s-2", 1);
		const events = [first[0] as SubstrateEvent, second[0] as SubstrateEvent, first[1] as SubstrateEvent, second[1] as SubstrateEvent];
		const { ports } = harness(events);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		expect((await verifyPeriod(ports, PERIOD)).ok).toBe(true);
		expect((await verifyPeriod(ports, PERIOD, { liveHead: true })).ok).toBe(true);
		const restored = await restorePeriod(ports, PERIOD);
		expect(restored.ok).toBe(true);
		if (!restored.ok) throw new Error("unreachable");
		expect(restored.value).toEqual(events);
	});

	test("a stored prev that disagrees with the computed chain refuses", async () => {
		const honest = chain(3);
		// Event 1 claims a prev that is not event 0's hash; its own hash is recomputed over the lying body,
		// and event 2 is re-pointed at event 1's new hash, so the disagreement is the only defect.
		const lyingBody = { ...honest[1] as SubstrateEvent, prev: "0".repeat(64) };
		const { hash: _oldHash, ...lyingRest } = lyingBody;
		const lying = { ...lyingBody, hash: eventHash(lyingRest) };
		const tailBody = { ...honest[2] as SubstrateEvent, prev: lying.hash };
		const { hash: _tailHash, ...tailRest } = tailBody;
		const tail = { ...tailBody, hash: eventHash(tailRest) };
		const { ports } = harness([honest[0] as SubstrateEvent, lying, tail]);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const outcome = await verifyPeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("event_hash_mismatch");
		expect(outcome.refusal.message).toContain("breaks the hash chain");
		expect(outcome.refusal.message).toContain(lying.id);
	});

	test("a tampered event breaks the computed chain and refuses, though its own hash recomputes", async () => {
		const honest = chain(3);
		const { ports, objects } = harness(honest);
		// Rewrite event 1's content and recompute its hash, so the per-event hash check passes; event 2
		// still names event 1's old hash, so the computed chain no longer agrees with the stored prev.
		const tamperedBody = { ...honest[1] as SubstrateEvent, summary: "event X" };
		const { hash: _oldHash, ...tamperedRest } = tamperedBody;
		const tampered = { ...tamperedBody, hash: eventHash(tamperedRest) };
		const forged = [honest[0] as SubstrateEvent, tampered, honest[2] as SubstrateEvent];
		const digest = await ports.blobs.put(enc.encode(forged.map((event) => canonicalJson(event)).join("\n") + "\n"));
		const manifest = { period: PERIOD, count: 3, first_seq: 1, last_seq: 3, sha256: digest, chain_head: (honest[2] as SubstrateEvent).hash, created_at: CLOCK.toISOString() };
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));

		const outcome = await restorePeriod(ports, PERIOD);
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("event_hash_mismatch");
		expect(outcome.refusal.message).toContain("breaks the hash chain");
	});

	test("a rewritten null-prev event is bound only by the live anchor: the ruled limitation, and its catch", async () => {
		// The D7 trade-off, asserted rather than smoothed: with no stored prevs, a mid-period rewrite that
		// recomputes the event's hash and re-seals the manifest is indistinguishable from the honest
		// archive to verifyPeriod alone. The live full-set anchor is what binds it; restorePeriod
		// deliberately has no live ledger to ask (the module header's design), so the catch lives there.
		const first = unchained(2, "s-1", 0);
		const second = unchained(2, "s-2", 1);
		const honest = [first[0] as SubstrateEvent, second[0] as SubstrateEvent, first[1] as SubstrateEvent, second[1] as SubstrateEvent];
		const { ports, objects } = harness(honest);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		const target = first[1] as SubstrateEvent;
		const { hash: _oldHash, ...rewrittenRest } = { ...target, summary: "rewritten" };
		const rewritten = { ...target, summary: "rewritten", hash: eventHash(rewrittenRest) };
		const forged = honest.map((event) => (event.id === target.id ? rewritten : event));
		const digest = await ports.blobs.put(enc.encode(forged.map((event) => canonicalJson(event)).join("\n") + "\n"));
		const manifest = await readManifest(objects);
		manifest.sha256 = digest;
		// chain_head is left as exported: the rewritten event is not the period's last and no stored prev names it.
		await objects.write(manifestKey(PERIOD), enc.encode(canonicalJson(manifest)));

		expect((await verifyPeriod(ports, PERIOD)).ok).toBe(true);
		const anchored = await verifyPeriod(ports, PERIOD, { liveHead: true });
		expect(anchored.ok).toBe(false);
		if (anchored.ok) throw new Error("unreachable");
		expect(anchored.refusal.code).toBe("live_mismatch");
	});
});
