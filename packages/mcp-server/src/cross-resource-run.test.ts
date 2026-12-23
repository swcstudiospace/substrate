/**
 * The operator commands of phase 132 end to end over fake stores: one command in, one exit code and one report out.
 * The judgements themselves are proven beside their modules in `fabric/`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT } from "./cross-layer-reconcile-run.ts";
import { type ConsistencyArgs, type ConsistencyStores, cursorFilePorts, parseConsistencyArgs, runConsistency } from "./cross-resource-run.ts";
import { sha256Hex } from "./event.ts";
import { runBackfill } from "./fabric/backfill.ts";
import { databendBackfill, databendManifest, type EntryItem, readManifests } from "./fabric/consistency-live.ts";
import type { ManifestRead, ManifestReads, ManifestRow } from "./fabric/manifest.ts";
import type { PresenceProbe } from "./fabric/presence.ts";
import type { DatabendClient, DatabendRow } from "./planes/databend.ts";

const DAY = "2026-12-20";
const START = Date.parse(`${DAY}T00:00:00.000Z`);
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const FORGET = `fg_${"a".repeat(26)}`;

const rows = (count: number): ManifestRow[] => Array.from({ length: count }, (_, i) => ({ id: `evt_${i}`, tsMs: START + i * 1000, hash: sha256Hex(`body ${i}`) }));
const whole = (count: number): ManifestRow[] => rows(count).map((row) => ({ ...row, recomputed: row.hash }));
const read = (held: ManifestRow[]): ManifestRead => ({ state: "read", rows: held, truncated: false });
const manifests = (over: Partial<ManifestReads> = {}): ManifestReads => ({ greptime: read(whole(4)), timescale: read(whole(4)), databend: read(rows(4)), iceberg: read(rows(4)), ...over });
const holding = (plane: string, ids: readonly string[]): PresenceProbe<EntryItem> => ({ plane, carries: ["memory"], present: async (items) => ({ state: "read", present: new Set(items.map((item) => item.id).filter((id) => ids.includes(id))) }) });
const items: EntryItem[] = [{ id: "m1", cls: "memory", kind: "fact" }, { id: "m2", cls: "memory", kind: "fact" }];

const stores = (over: Partial<ConsistencyStores> = {}): ConsistencyStores => ({
	manifests: async () => manifests(),
	clocks: async () => [{ plane: "index", state: "ok", skewMs: 3 }],
	parity: async () => ({ items, probes: [holding("qdrant", ["m1", "m2"])] }),
	forget: async () => ({ items, probes: [holding("hindsight", [])] }),
	backfill: async () => "not configured",
	writer: null,
	...over,
});

async function run(argv: string[], over: Partial<ConsistencyStores> = {}) {
	const args = parseConsistencyArgs(argv, NOW);
	if (args.command === "refused") throw new Error(args.problem);
	return runConsistency(args, stores(over), () => NOW);
}

const temp: string[] = [];
const tempFile = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "xfd132-"));
	temp.push(dir);
	return join(dir, "cursor.json");
};
afterEach(() => {
	for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("arguments", () => {
	const problem = (argv: string[]): string | null => {
		const args: ConsistencyArgs = parseConsistencyArgs(argv, NOW);
		return args.command === "refused" ? args.problem : null;
	};

	test("defaults: yesterday's period, a bounded sample seeded by the day, a dry run", () => {
		expect(parseConsistencyArgs(["verify"], NOW)).toEqual({ command: "verify", period: "2026-12-21", json: false });
		expect(parseConsistencyArgs(["parity", "--json"], NOW)).toEqual({ command: "parity", sample: 50, seed: "2026-12-22", json: true });
		expect(parseConsistencyArgs(["backfill", "--plane", "databend", "--from", DAY, "--to", "2026-12-21"], NOW)).toMatchObject({ apply: false, cursorFile: null, range: { from: `${DAY}T00:00:00.000Z`, to: "2026-12-21T00:00:00.000Z" } });
		expect(parseConsistencyArgs(["backfill", "--plane", "qdrant"], NOW)).toMatchObject({ plane: "qdrant", range: null, apply: false });
	});

	test("anything else is refused before a store is opened", () => {
		const refusals = [[], ["repair"], ["verify", "--apply"], ["verify", "--period", "yesterday"], ["verify", "--period", "2026-12-22"], ["verify", "extra"], ["parity", "--sample", "0"], ["parity", "--sample", "5000"], ["forget"], ["forget", "--id", "fg_1"], ["backfill"], ["backfill", "--plane", "hindsight"], ["backfill", "--plane", "databend"], ["backfill", "--plane", "databend", "--from", DAY, "--to", DAY], ["backfill", "--plane", "qdrant", "--from", DAY], ["backfill", "--plane", "qdrant", "--batch", "x"], ["backfill", "--plane", "qdrant", "--batch", "0"], ["backfill", "--plane", "qdrant", "--batch", "1001"], ["backfill", "--plane", "qdrant", "--max-rows", "0"], ["backfill", "--plane", "qdrant", "--max-rows", "1000001"]];
		for (const argv of refusals) expect([argv, problem(argv)]).toEqual([argv, expect.any(String)]);
		expect(problem(["backfill", "--plane", "qdrant", "--apply"])).toContain("--cursor");
		expect(problem(["backfill", "--plane", "iceberg"])).toContain("phase 130");
		expect(problem(["backfill", "--plane", "clickhouse"])).toContain("Redpanda");
	});
});

describe("one command, one verdict", () => {
	test("verify: agreement is 0, a mismatch is 3 with hashes, a failed store is 1", async () => {
		expect((await run(["verify", "--period", DAY])).code).toBe(EXIT.clean);
		const short = await run(["verify", "--period", DAY], { manifests: async () => manifests({ databend: read(rows(3)) }) });
		expect(short.code).toBe(EXIT.mismatch);
		expect(short.stdout).toContain(`"code":"mismatch","count":1,"hashes":["${sha256Hex("body 3")}"]`);
		const down = await run(["verify", "--period", DAY], { manifests: async () => manifests({ iceberg: { state: "failed", reason: "unavailable" } }) });
		expect([down.code, down.stdout.includes('"plane":"iceberg","code":"failed"')]).toEqual([EXIT.failed, true]);
	});

	test("verify: a skewed plane clock is an event and is not clean (XFD-37)", async () => {
		const out = await run(["verify", "--period", DAY], { clocks: async () => [{ plane: "databend", state: "degraded-skew", skewMs: 90_000 }] });
		expect(out.code).toBe(EXIT.failed);
		expect(out.stdout).toContain("clock databend: degraded-skew skew=90000ms");
		expect(out.stdout).toContain('"check":"verify","plane":"databend","code":"skew"');
	});

	test("triple: three legs agree, or the diverging one is named (XFD-36)", async () => {
		const agreed = await run(["triple", "--period", DAY]);
		expect([agreed.code, agreed.stdout.split("\n")[0]]).toEqual([EXIT.clean, `triple ${DAY}: agree`]);
		const diverged = await run(["triple", "--period", DAY], { manifests: async () => manifests({ iceberg: read(rows(3)) }) });
		expect([diverged.code, diverged.stdout.split("\n")[0]]).toEqual([EXIT.mismatch, `triple ${DAY}: diverged iceberg[count,head]`]);
		const absent = await run(["triple", "--period", DAY, "--json"], { manifests: async () => manifests({ iceberg: { state: "off", reason: "no plane" } }) });
		expect([absent.code, JSON.parse(absent.stdout).verdict]).toEqual([EXIT.failed, "partial"]);
	});

	test("parity and forget: drift and survivors are 3, by id; no index is a usage error", async () => {
		expect((await run(["parity"])).code).toBe(EXIT.clean);
		const drift = await run(["parity"], { parity: async () => ({ items, probes: [holding("qdrant", ["m1"])] }) });
		expect([drift.code, drift.stdout.includes('"code":"drift","count":1,"ids":["m2"]')]).toEqual([EXIT.mismatch, true]);
		expect((await run(["forget", "--id", FORGET])).code).toBe(EXIT.clean);
		const kept = await run(["forget", "--id", FORGET], { forget: async () => ({ items, probes: [holding("databend", ["m1"])] }) });
		expect([kept.code, kept.stdout.includes("survivors=m1")]).toEqual([EXIT.mismatch, true]);
		expect((await run(["forget", "--id", FORGET], { forget: async () => ({ items: [], probes: [holding("databend", [])] }) })).code).toBe(EXIT.failed);
		expect((await run(["parity"], { parity: async () => null })).code).toBe(EXIT.usage);
	});

	test("events reach the ledger only through the writer, and one that is not stored is never silent", async () => {
		const seen: string[] = [];
		const skewed: Partial<ConsistencyStores> = { clocks: async () => [{ plane: "index", state: "degraded-skew", skewMs: -40_000 }] };
		await run(["verify", "--period", DAY], { ...skewed, writer: { emit: async (input) => { seen.push(input.kind); return { stored: true, event: { id: "e" } }; } } });
		expect(seen).toEqual(["warning"]);
		const lost = await run(["verify", "--period", DAY], { ...skewed, writer: { emit: () => Promise.reject(new Error("https://u:p@host")) } });
		expect(lost.stderr).toBe("[consistency] 1 of 1 events were not stored in the ledger\n");
	});
});

/** A warehouse that answers the statements this phase sends, holding what an INSERT gave it. */
class FakeWarehouse implements Pick<DatabendClient, "configured" | "query" | "snapshot"> {
	readonly configured = true;
	readonly hashes: string[] = [];
	readonly statements: string[] = [];
	events: DatabendRow[] = [];
	snapshot() {
		return { version: null, database: "wh", latencyMs: null };
	}
	async query(sql: string) {
		this.statements.push(sql);
		const ok = (found: DatabendRow[]) => ({ ok: true as const, rows: found, latencyMs: 1 });
		if (sql.startsWith("INSERT")) {
			this.hashes.push(...[...sql.matchAll(/'([0-9a-f]{64})', '[^']*'\)/g)].map((match) => match[1] ?? ""));
			return ok([]);
		}
		if (sql.includes("DISTINCT content_hash")) return ok(this.hashes.filter((hash) => sql.includes(hash)).map((content_hash) => ({ content_hash })));
		if (sql.includes("AS breaks")) return ok([{ breaks: "0" }]);
		// Keyset pages: `(to_int64(ts), event_id, coalesce(hash, '')) > (us, id, hash)`, rows held in that order.
		const after = /> \((\d+), '([^']*)', '([^']*)'\)/.exec(sql);
		const later = (row: DatabendRow) => {
			if (after === null) return true;
			const [, us = "", id = "", hash = ""] = after;
			const at = Number(row.ts_us) - Number(us);
			return at !== 0 ? at > 0 : String(row.event_id) !== id ? String(row.event_id) > id : String(row.hash ?? "") > hash;
		};
		const limit = Number(/LIMIT (\d+)/.exec(sql)?.[1] ?? Number.NaN);
		return ok(this.events.filter(later).slice(0, limit));
	}
}

const ledgerRow = (i: number) => ({ id: `evt_${i}`, ts: START + i * 1000, kind: "note", surface: "cursor", summary: `summary ${i}`, session_id: "s", actor: "agent", hash: sha256Hex(`e${i}`), prev: null });
const ledger = (count: number) => ({
	async exportWindow(query: { from: string; to: string; after?: { ts: string; id: string } | undefined; limit?: number | undefined }) {
		const from = query.after === undefined ? 0 : Array.from({ length: count }, (_, i) => i).findIndex((i) => START + i * 1000 > Date.parse(query.after?.ts ?? "")) ;
		const events = from < 0 ? [] : Array.from({ length: count }, (_, i) => ledgerRow(i)).slice(from, from + (query.limit ?? 1000));
		return { events, ingest: [], anchors: [], next: null };
	},
});

describe("the live side over a fake warehouse", () => {
	test("the Databend manifest reads past one page and counts only real chain breaks", async () => {
		const warehouse = new FakeWarehouse();
		warehouse.events = Array.from({ length: 5001 }, (_, i) => ({ event_id: `evt_${i}`, ts_us: String((START + i) * 1000), hash: sha256Hex(`e${i}`) }));
		const manifest = await databendManifest(warehouse, DAY);
		expect(manifest).toMatchObject({ state: "read", truncated: false, viewBreaks: 0 });
		expect(manifest.state === "read" ? [manifest.rows.length, manifest.rows[5000]?.tsMs] : null).toEqual([5001, START + 5000]);
		expect(warehouse.statements.at(-1)).toContain("wh_v_ledger_chain");
		const failing = await readManifests({ greptime: null, timescale: null, databend: { ...warehouse, configured: true, snapshot: () => warehouse.snapshot(), query: async () => ({ ok: false as const, reason: "auth" as const }) } }, DAY);
		expect([failing.greptime.state, failing.databend, failing.iceberg.state]).toEqual(["off", { state: "failed", reason: "unavailable" }, "off"]);
	});

	test("a Databend backfill killed before its cursor was saved resumes from the file and writes no content hash twice (XFD-39)", async () => {
		const warehouse = new FakeWarehouse();
		const path = tempFile();
		const range = { from: `${DAY}T00:00:00.000Z`, to: "2026-12-21T00:00:00.000Z" };
		const file = cursorFilePorts(path, "databend:day");
		let saves = 0;
		const killed = { ...file, saveCursor: async (cursor: string) => { saves += 1; if (saves === 2) throw new Error("killed"); await file.saveCursor(cursor); } };
		const dry = await runBackfill("databend", databendBackfill(ledger(5), warehouse, range, file), { apply: false, batch: 2 });
		expect(dry).toMatchObject({ rows: 5, fresh: 5, written: 0, complete: true });
		expect([existsSync(path), warehouse.statements.some((sql) => sql.startsWith("INSERT"))]).toEqual([false, false]);
		expect(await runBackfill("databend", databendBackfill(ledger(5), warehouse, range, killed), { apply: true, batch: 2 })).toMatchObject({ stopped: "cursor-failed", written: 4 });
		expect(await runBackfill("databend", databendBackfill(ledger(5), warehouse, range, file), { apply: true, batch: 2 })).toMatchObject({ resumed: true, written: 1, duplicates: 2, complete: true });
		expect([warehouse.hashes.length, new Set(warehouse.hashes).size]).toEqual([5, 5]);
	});

	test("a cursor file is bound to its plane and range, and a damaged one stops the run", async () => {
		const path = tempFile();
		await cursorFilePorts(path, "databend:a").saveCursor("c1");
		expect(await cursorFilePorts(path, "databend:a").loadCursor()).toBe("c1");
		expect(cursorFilePorts(path, "databend:b").loadCursor()).rejects.toThrow("another backfill");
		// Save checks scope too: a wrong-scope writer cannot overwrite this run's cursor.
		expect(cursorFilePorts(path, "databend:b").saveCursor("c2")).rejects.toThrow("another backfill");
		expect(await cursorFilePorts(path, "databend:a").loadCursor()).toBe("c1");
		writeFileSync(path, "{");
		expect((await runBackfill("databend", databendBackfill(ledger(1), new FakeWarehouse(), { from: "", to: "" }, cursorFilePorts(path, "databend:a")), { apply: true })).stopped).toBe("cursor-failed");
		expect(readFileSync(path, "utf8")).toBe("{");
		// A held lock makes a concurrent save fail instead of silently overwriting.
		writeFileSync(`${path}.lock`, "");
		expect(cursorFilePorts(path, "databend:a").saveCursor("c3")).rejects.toThrow("locked");
	});
});
