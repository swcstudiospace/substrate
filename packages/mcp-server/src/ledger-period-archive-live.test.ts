import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type S3Like, S3BlobStore } from "./blob-store-s3.ts";
import { LocalBlobStore } from "./blob-store.ts";
import type { GreptimeConfig } from "./config.ts";
import { loadLedgerSettings } from "./ledger-settings.ts";
import { eventHash } from "./event.ts";
import { type ExportPage, type ExportWindowQuery, GreptimeClient } from "./greptime.ts";
import { greptimePeriodReader } from "./ledger-period-archive-greptime.ts";
import { parseLedgerArgs } from "./ledger-archive.ts";
import { archiveGateWiring, type LiveLedgerSource, liveHead, livePeriods, periodPorts, runPeriodCommand } from "./ledger-period-archive-live.ts";
import { type BunS3ArchiveStores, S3ArchiveObjectStore } from "./ledger-period-archive-s3.ts";
import {
	type ArchiveGateWiring,
	type ArchiveObjectStore,
	chainHeadOf,
	exportPeriod,
	manifestKey,
	type PeriodArchivePorts,
	PeriodReadError,
	ttlWindowMs,
	verifyTtlWindow,
} from "./ledger-period-archive.ts";
import type { SubstrateEvent } from "./types.ts";

const DAY_MS = 86_400_000;
/** Days the real clock has long passed, so a 180-day TTL applied through `applyTtl` expires them. */
const PERIOD = "2020-01-01";
const NEXT = "2020-01-02";
const CLOCK = new Date("2020-01-03T03:30:00.000Z");
const TTL_180D = ttlWindowMs("180d");
const config: GreptimeConfig = { url: "http://greptime.test", user: "u", password: "p", db: "substrate" };
const alterSql = [`ALTER TABLE "agent_events" SET 'ttl'='180d'`, `ALTER TABLE "event_ingest" SET 'ttl'='180d'`];

let base: string;
const originalFetch = globalThis.fetch;

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "period-archive-live-"));
});

afterEach(() => {
	rmSync(base, { recursive: true, force: true });
	globalThis.fetch = originalFetch;
});

/** A hash-linked chain of `n` events on `period`, each hashed with the ledger's own `eventHash`. */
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

/** The `exportWindow` row shape for one event: `ts` as epoch millis and `payload` as JSON text, as Greptime stores it. */
function toRow(event: SubstrateEvent): Record<string, unknown> {
	return { ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) };
}

/** Events in `(ts, id)` order, the order the ledger returns them in. */
function byTsThenId(a: SubstrateEvent, b: SubstrateEvent): number {
	if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
	if (a.id !== b.id) return a.id < b.id ? -1 : 1;
	return 0;
}

/**
 * A ledger double. `exportWindow` pages `[from, to)` by `(ts, id)` keyset; `distinctLiveDays` lists the distinct days of
 * the same rows in the range, honouring the row limit.
 */
function fakeLedger(events: SubstrateEvent[]): { source: LiveLedgerSource } {
	const sorted = [...events].sort(byTsThenId);
	const source: LiveLedgerSource = {
		async exportWindow(query: ExportWindowQuery): Promise<ExportPage> {
			const from = Date.parse(query.from);
			const to = Date.parse(query.to);
			const after = query.after === undefined ? null : { ms: Date.parse(query.after.ts), id: query.after.id };
			const inWindow = sorted.filter((event) => {
				const ms = Date.parse(event.ts);
				if (ms < from || ms >= to) return false;
				if (after === null) return true;
				return ms > after.ms || (ms === after.ms && event.id > after.id);
			});
			const page = inWindow.slice(0, query.limit);
			const last = page.at(-1);
			const next = inWindow.length > page.length && last !== undefined ? { ts: last.ts, id: last.id } : null;
			return { events: page.map(toRow), ingest: [], anchors: [], next };
		},
		async distinctLiveDays(fromMs: number, toMs: number, limit: number) {
			const days = [...new Set(sorted.map((event) => Date.parse(event.ts)).filter((ms) => ms >= fromMs && ms < toMs).map((ms) => Math.floor(ms / DAY_MS) * DAY_MS))].sort(
				(a, b) => a - b,
			);
			// Alternate the two shapes a ledger returns for a timestamp: epoch millis and ISO text.
			return days.slice(0, limit).map((ms, index) => ({ day: index % 2 === 0 ? ms : new Date(ms).toISOString() }));
		},
	};
	return { source };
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

/** An in-memory `S3Like` bucket: the port the archive's S3 adapters take, with no real client behind it. */
class MemoryBucket implements S3Like {
	readonly map = new Map<string, Uint8Array>();
	async write(key: string, data: Uint8Array): Promise<number> {
		this.map.set(key, data.slice());
		return data.byteLength;
	}
	file(key: string): { arrayBuffer(): Promise<ArrayBuffer> } {
		return {
			arrayBuffer: async () => {
				const bytes = this.map.get(key);
				if (bytes === undefined) throw new Error(`no object ${key}`);
				return bytes.slice().buffer as ArrayBuffer;
			},
		};
	}
	async exists(key: string): Promise<boolean> {
		return this.map.has(key);
	}
	async delete(key: string): Promise<void> {
		this.map.delete(key);
	}
}

/** Archive ports over a ledger double: the bounded reader, the live adapters and local stores under `dir`. */
function portsFor(source: LiveLedgerSource, dir: string, options: { maxRows?: number; maxDays?: number } = {}): PeriodArchivePorts {
	const readPeriod = greptimePeriodReader(source, { maxRows: options.maxRows });
	return {
		readPeriod,
		blobs: new LocalBlobStore(join(dir, "blobs")),
		objects: new MemoryObjects(),
		now: () => CLOCK,
		liveHead: (period) => liveHead(readPeriod, period),
		livePeriods: () => livePeriods(source, { fromMs: 0, toMs: Date.now() }, { maxDays: options.maxDays }),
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

/** Run `applyTtl` at 180 days with the given archive wiring; `undefined` is the client as built with no option. */
async function runApplyTtl(archive?: ArchiveGateWiring): Promise<string[]> {
	const client = new GreptimeClient(config, { ledger: loadLedgerSettings({ SUBSTRATE_LEDGER_TTL: "180d" }) });
	const warnings: string[] = [];
	await client["applyTtl"](warnings, archive);
	return warnings;
}

const alters = (sql: string[]): string[] => sql.filter((statement) => statement.startsWith("ALTER"));

/** The error a promise rejects with, which must be a `PeriodReadError`. */
async function rejection(work: Promise<unknown>): Promise<PeriodReadError> {
	try {
		await work;
	} catch (error) {
		if (error instanceof PeriodReadError) return error;
		throw error;
	}
	throw new Error("expected the read to be refused");
}

const liveRange = () => ({ fromMs: 0, toMs: Date.now() });

describe("live adapters agree with the export", () => {
	test("(a) livePeriods returns the distinct UTC days with live rows, and liveHead returns the chain head exportPeriod writes", async () => {
		const events = [...chain(3), ...chain(2, (i) => `next ${i}`, NEXT)];
		const ledger = fakeLedger(events);
		const ports = portsFor(ledger.source, base);

		const exported = await exportPeriod(ports, PERIOD);
		if (!exported.ok) throw new Error(exported.refusal.message);
		expect(exported.value.chain_head).toBe(events[2]?.hash ?? "");
		expect(await liveHead(ports.readPeriod, PERIOD)).toBe(exported.value.chain_head);
		expect(await liveHead(ports.readPeriod, "2020-01-05")).toBeNull();

		expect(await livePeriods(ledger.source, { fromMs: Date.parse(PERIOD), toMs: Date.parse(NEXT) + DAY_MS })).toEqual([PERIOD, NEXT]);
		expect(await livePeriods(ledger.source, { fromMs: Date.parse(NEXT), toMs: Date.parse(NEXT) + DAY_MS })).toEqual([NEXT]);
	});

	test("(a) the live head and the manifest head come from the one helper, so they agree on any order of input", () => {
		const events = chain(4);
		const shuffled = [events[2], events[0], events[3], events[1]].filter((e): e is SubstrateEvent => e !== undefined);
		expect(chainHeadOf(shuffled)).toBe(events[3]?.hash ?? null);
		expect(chainHeadOf([])).toBeNull();
	});

	test("(a) the ledger client's day statement is a bounded distinct-day select over the requested range", async () => {
		const sent: string[] = [];
		globalThis.fetch = (async (_url: string, init: RequestInit) => {
			sent.push(new URLSearchParams(String(init.body)).get("sql") ?? "");
			const reply = { output: [{ records: { schema: { column_schemas: [{ name: "day" }] }, rows: [[Date.parse(PERIOD)]] } }] };
			return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
		}) as unknown as typeof fetch;
		const rows = await new GreptimeClient(config).distinctLiveDays(Date.parse(PERIOD), Date.parse(NEXT), 6, 10_000);
		expect(sent).toHaveLength(1);
		const statement = sent[0] ?? "";
		expect(statement).toContain("DISTINCT date_trunc('day', \"ts\")");
		expect(statement).toContain(`"ts" >= '${new Date(Date.parse(PERIOD)).toISOString()}'`);
		expect(statement).toContain("LIMIT 6");
		expect(rows.map((row) => row.day)).toEqual([Date.parse(PERIOD)]);
	});
});

describe("truncation fails the gate closed", () => {
	test("(b) a day cap that is exceeded is a typed truncated error", async () => {
		const ledger = fakeLedger([...chain(3), ...chain(2, undefined, NEXT)]);
		const error = await rejection(livePeriods(ledger.source, liveRange(), { maxDays: 1 }));
		expect(error).toBeInstanceOf(PeriodReadError);
		expect(error.rule).toBe("truncated");
	});

	test("(b) a row cap that a live day exceeds is a typed truncated error from liveHead", async () => {
		const ledger = fakeLedger(chain(3));
		const error = await rejection(liveHead(greptimePeriodReader(ledger.source, { maxRows: 2 }), PERIOD));
		expect(error.rule).toBe("truncated");
	});

	test("(b) a truncated live listing refuses the TTL window: nothing is applied", async () => {
		const ledger = fakeLedger([...chain(3), ...chain(2, undefined, NEXT)]);
		const outcome = await verifyTtlWindow(portsFor(ledger.source, base, { maxDays: 1 }), TTL_180D, new Date());
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("live_unavailable");
		expect(outcome.refusal.message).toContain("more than 1 days");
	});

	test("(b) a ledger that fails the listing is a refusal, never an empty list", async () => {
		const failing: LiveLedgerSource = {
			exportWindow: async () => {
				throw new Error("unreachable");
			},
			distinctLiveDays: async () => {
				throw new Error("connection refused");
			},
		};
		const error = await rejection(livePeriods(failing, liveRange()));
		expect(error.rule).toBe("unavailable");
		const outcome = await verifyTtlWindow(portsFor(failing, base), TTL_180D, new Date());
		expect(outcome.ok).toBe(false);
	});
});

describe("gate on with the adapters present", () => {
	test("(c) the TTL is applied only when every expiring day verifies against its manifest and live head", async () => {
		const ledger = fakeLedger([...chain(3), ...chain(2, (i) => `next ${i}`, NEXT)]);
		const ports = portsFor(ledger.source, base);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);

		// NEXT is live but has no manifest: the window refuses, and no ALTER is sent for either table.
		const refused = stubRetentionTables({});
		const refusedWarnings = await runApplyTtl({ flag: "on", ports });
		expect(alters(refused.sql)).toEqual([]);
		expect(refusedWarnings).toHaveLength(2);
		expect(refusedWarnings.every((warning) => warning.includes(`${NEXT} (manifest_missing)`))).toBe(true);

		// Once NEXT verifies too, every expiring day is covered and both retention tables are altered.
		expect((await exportPeriod(ports, NEXT)).ok).toBe(true);
		const allowed = stubRetentionTables({});
		expect(await runApplyTtl({ flag: "on", ports })).toEqual([]);
		expect(alters(allowed.sql)).toEqual(alterSql);
	});

	test("(c) a manifest whose chain head the live ledger no longer holds refuses the TTL", async () => {
		const ledger = fakeLedger(chain(3));
		const ports = portsFor(ledger.source, base);
		expect((await exportPeriod(ports, PERIOD)).ok).toBe(true);
		const drifted = fakeLedger(chain(3, (i) => (i === 2 ? "edited" : `event ${i}`)));
		const driftedRead = greptimePeriodReader(drifted.source);
		const outcome = await verifyTtlWindow({ ...ports, liveHead: (period) => liveHead(driftedRead, period) }, TTL_180D, new Date());
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.code).toBe("live_mismatch");
	});

	test("(c) gate on with no archive bucket refuses the TTL and names only the variable", async () => {
		const wiring = archiveGateWiring({ gate: true, bucket: null, prefix: "ledger-archive/" }, { source: () => null });
		expect(wiring.flag).toBe("on");
		expect("ports" in wiring).toBe(false);
		const stub = stubRetentionTables({});
		const warnings = await runApplyTtl(wiring);
		expect(alters(stub.sql)).toEqual([]);
		expect(warnings).toHaveLength(2);
		expect(warnings.every((warning) => warning.includes("SUBSTRATE_LEDGER_ARCHIVE_BUCKET"))).toBe(true);
	});
});

describe("runner grammar", () => {
	test("export-period and verify-period take one UTC day and an optional --json", () => {
		expect(parseLedgerArgs(["export-period", PERIOD])).toEqual({ command: "export-period", day: PERIOD, json: false });
		expect(parseLedgerArgs(["verify-period", PERIOD, "--json"])).toEqual({ command: "verify-period", day: PERIOD, json: true });
	});

	test("export-period and verify-period refuse a missing, malformed or extra day, and an unknown flag", () => {
		for (const argv of [["export-period"], ["verify-period"], ["export-period", "2020-1-1"], ["verify-period", "2020-13-01"], ["export-period", PERIOD, NEXT], ["verify-period", PERIOD, "--until", NEXT]]) {
			expect(() => parseLedgerArgs(argv)).toThrow();
		}
	});

	test("the existing subcommands parse as before", () => {
		expect(parseLedgerArgs(["coverage"])).toEqual({ command: "coverage", json: false });
		expect(parseLedgerArgs(["archive", "--until", PERIOD, "--json"])).toMatchObject({ command: "archive", until: PERIOD, json: true });
		expect(parseLedgerArgs(["verify-archive", "/d", "--day", PERIOD])).toEqual({ command: "verify-archive", dir: "/d", day: PERIOD, json: false });
	});
});

/** Ports for one period run over in-memory stores only: the bounded reader over `source`, an in-memory bucket behind both archive stores. */
function memoryPorts(source: LiveLedgerSource): PeriodArchivePorts {
	const bucket = new MemoryBucket();
	return {
		readPeriod: greptimePeriodReader(source),
		blobs: new S3BlobStore(bucket),
		objects: new S3ArchiveObjectStore(bucket),
		now: () => CLOCK,
	};
}

describe("export-period and verify-period through the in-memory ports", () => {
	test("export-period writes the day and prints its chain head; verify-period re-verifies it", async () => {
		const events = chain(3);
		const ports = memoryPorts(fakeLedger(events).source);
		const exported = await runPeriodCommand({ command: "export-period", day: PERIOD, json: false }, ports);
		expect(exported.code).toBe(0);
		expect(exported.stdout).toContain(`archived ${PERIOD}: 3 events, chain_head ${events[2]?.hash ?? ""}`);

		const verified = await runPeriodCommand({ command: "verify-period", day: PERIOD, json: false }, ports);
		expect(verified.code).toBe(0);
		expect(verified.stdout).toContain(`verified ${PERIOD}: 3 events`);
	});

	test("--json prints the manifest as one JSON object for each command", async () => {
		const events = chain(2);
		const ports = memoryPorts(fakeLedger(events).source);
		const exported = await runPeriodCommand({ command: "export-period", day: PERIOD, json: true }, ports);
		expect(JSON.parse(exported.stdout)).toMatchObject({ period: PERIOD, count: 2, chain_head: events[1]?.hash });
		const verified = await runPeriodCommand({ command: "verify-period", day: PERIOD, json: true }, ports);
		expect(JSON.parse(verified.stdout)).toMatchObject({ ok: true, period: PERIOD, count: 2 });
	});

	test("verify-period still verifies after the ledger no longer holds the day: no live comparison runs in the command", async () => {
		const ports = memoryPorts(fakeLedger(chain(3)).source);
		expect((await runPeriodCommand({ command: "export-period", day: PERIOD, json: false }, ports)).code).toBe(0);
		const afterExpiry = await runPeriodCommand({ command: "verify-period", day: PERIOD, json: false }, { ...ports, readPeriod: async () => [] });
		expect(afterExpiry.code).toBe(0);
	});

	test("export-period on a day with no events is a refusal that writes nothing", async () => {
		const ports = memoryPorts(fakeLedger(chain(2)).source);
		const report = await runPeriodCommand({ command: "export-period", day: "2020-02-02", json: false }, ports);
		expect(report.code).toBe(2);
		expect(report.stderr).toContain("empty_period");
		expect(report.stdout).toBe("");
	});

	test("verify-period on a day never archived is a refusal naming manifest_missing", async () => {
		const ports = memoryPorts(fakeLedger(chain(2)).source);
		const report = await runPeriodCommand({ command: "verify-period", day: PERIOD, json: false }, ports);
		expect(report.code).toBe(2);
		expect(report.stderr).toContain("manifest_missing");
	});
});

describe("periodPorts bucket requirement", () => {
	test("an unset bucket refuses, and the refusal names only SUBSTRATE_LEDGER_ARCHIVE_BUCKET", () => {
		const outcome = periodPorts({ bucket: null, prefix: "ledger-archive/" }, { source: () => null });
		expect(outcome.ok).toBe(false);
		if (outcome.ok) throw new Error("unreachable");
		expect(outcome.refusal.match(/\b[A-Z][A-Z0-9_]+\b/g)).toEqual(["SUBSTRATE_LEDGER_ARCHIVE_BUCKET"]);
	});

	test("a set bucket resolves ports over the injected stores, and an export through them runs", async () => {
		const built: string[] = [];
		const outcome = periodPorts(
			{ bucket: "bucket-a", prefix: "ledger-archive/" },
			{
				source: () => fakeLedger(chain(2)).source,
				stores: (options): BunS3ArchiveStores => {
					built.push(options.bucket);
					const bucket = new MemoryBucket();
					const prefix = options.prefix ?? "";
					return { objects: new S3ArchiveObjectStore(bucket, { prefix }), blobs: new S3BlobStore(bucket, { prefix: `${prefix}blobs/` }) };
				},
			},
		);
		expect(built).toEqual(["bucket-a"]);
		if (!outcome.ok) throw new Error("expected ports");
		const report = await runPeriodCommand({ command: "export-period", day: PERIOD, json: false }, outcome.ports);
		expect(report.code).toBe(0);
	});
});

describe("gate wiring", () => {
	test("(d) gate off: the client holds no gate dependencies, no store is built, and the TTL SQL matches an unwired client", async () => {
		let built = 0;
		const deps = {
			source: () => null,
			stores: (): BunS3ArchiveStores => {
				built++;
				throw new Error("no store may be built with the gate off");
			},
		};
		for (const settings of [
			{ gate: false, bucket: "bucket-a", prefix: "p/" },
			{ gate: false, bucket: null, prefix: "ledger-archive/" },
		]) {
			const wiring = archiveGateWiring(settings, deps);
			expect(wiring).toEqual({ flag: "off" });
			expect("ports" in wiring).toBe(false);
		}
		expect(built).toBe(0);

		const unwired = stubRetentionTables({});
		const unwiredWarnings = await runApplyTtl();
		const off = stubRetentionTables({});
		const offWarnings = await runApplyTtl({ flag: "off" });
		expect(off.sql).toEqual(unwired.sql);
		expect(offWarnings).toEqual(unwiredWarnings);
		expect(alters(off.sql)).toEqual(alterSql);
	});

	test("(d) gate on with a bucket builds the stores once, from the bucket and prefix, and wires the live ports", async () => {
		const ledger = fakeLedger([...chain(3), ...chain(2, (i) => `next ${i}`, NEXT)]);
		const bucket = new MemoryBucket();
		const built: Array<{ bucket: string; prefix?: string }> = [];
		const wiring = archiveGateWiring(
			{ gate: true, bucket: "bucket-a", prefix: "ledger-archive/" },
			{
				source: () => ledger.source,
				stores: (options): BunS3ArchiveStores => {
					built.push(options);
					const prefix = options.prefix ?? "";
					return {
						objects: new S3ArchiveObjectStore(bucket, { prefix }),
						blobs: new S3BlobStore(bucket, { prefix: `${prefix}blobs/` }),
					};
				},
			},
		);
		expect(built).toEqual([{ bucket: "bucket-a", prefix: "ledger-archive/" }]);
		if (!("ports" in wiring)) throw new Error("expected live ports");

		expect((await exportPeriod(wiring.ports, PERIOD)).ok).toBe(true);
		expect((await exportPeriod(wiring.ports, NEXT)).ok).toBe(true);
		const stub = stubRetentionTables({});
		expect(await runApplyTtl(wiring)).toEqual([]);
		expect(alters(stub.sql)).toEqual(alterSql);
		expect([...bucket.map.keys()].every((key) => key.startsWith("ledger-archive/"))).toBe(true);
		expect(bucket.map.has(`ledger-archive/${manifestKey(PERIOD)}`)).toBe(true);
	});

	test("(d) gate on, live reads that fail: the wiring refuses the TTL rather than applying it", async () => {
		const failing: LiveLedgerSource = {
			exportWindow: async () => {
				throw new Error("down");
			},
			distinctLiveDays: async () => {
				throw new Error("down");
			},
		};
		const wiring = archiveGateWiring(
			{ gate: true, bucket: "bucket-a", prefix: "ledger-archive/" },
			{ source: () => failing, stores: () => ({ objects: new S3ArchiveObjectStore(new MemoryBucket()), blobs: new S3BlobStore(new MemoryBucket()) }) },
		);
		if (!("ports" in wiring)) throw new Error("expected live ports");
		const stub = stubRetentionTables({});
		const warnings = await runApplyTtl(wiring);
		expect(alters(stub.sql)).toEqual([]);
		expect(warnings.every((warning) => warning.includes("was not applied"))).toBe(true);
	});
});
