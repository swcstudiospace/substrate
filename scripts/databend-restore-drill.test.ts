import { describe, expect, test } from "bun:test";
import {
	backupDirFor,
	buildCountSql,
	compareCounts,
	countCell,
	countFromRows,
	main,
	parseDrillArgs,
	parseWireRows,
	pickNewestBackup,
	runDrill,
	DRILL_CONTAINER,
	DRILL_VOLUME,
	PINNED_IMAGE,
	type ExecFn,
	type ExecResult,
	type FetchFn,
} from "./databend-restore-drill.ts";

const LIVE_ENV = { DATABEND_URL: "http://127.0.0.1:18000", DATABEND_USER: "root", DATABEND_PASSWORD: "live-secret-value" };

function recordOf(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** A fake docker: records every argv; inspect answers absent unless told otherwise. */
function fakeExec(recorded: string[][], opts: { exists?: boolean; failOn?: string } = {}): ExecFn {
	return async (args): Promise<ExecResult> => {
		recorded.push([...args]);
		const joined = args.join(" ");
		if (args[0] === "container" || (args[0] === "volume" && args[1] === "inspect")) {
			return { status: opts.exists ? 0 : 1, stdout: "", stderr: "" };
		}
		if (opts.failOn && joined.includes(opts.failOn)) return { status: 1, stdout: "", stderr: "boom" };
		return { status: 0, stdout: "", stderr: "" };
	};
}

/** A fake Databend wire: SELECT 1 answers, counts answer per host from the given maps (string cells, like BIGINT on the wire). */
function fakeFetch(drillCounts: Record<string, string>, liveCounts: Record<string, string>): FetchFn {
	return async (input: string, init?: RequestInit) => {
		const sql = String(recordOf(JSON.parse(typeof init?.body === "string" ? init.body : "{}")).sql ?? "");
		const counts = input.startsWith("http://127.0.0.1:18099") ? drillCounts : liveCounts;
		let cell: string = "1";
		const match = /\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(sql.trim());
		if (sql.includes("count(*)") && match) {
			const table = match[1] ?? "";
			if (!(table in counts)) return new Response(JSON.stringify({ error: { message: "unknown table" } }), { status: 400 });
			cell = counts[table] ?? "0";
		}
		return new Response(JSON.stringify({ state: "Succeeded", schema: [{ name: "c" }], data: [[cell]] }), { status: 200 });
	};
}

const noSleep = { sleep: async () => undefined, now: () => 0 };

describe("pickNewestBackup", () => {
	test("picks the newest archive by mtime, ignoring other files", () => {
		expect(
			pickNewestBackup([
				{ name: "databend-20261201T000000.tar.gz", mtimeMs: 10 },
				{ name: "notes.txt", mtimeMs: 999 },
				{ name: "databend-20261213T031700.tar.gz", mtimeMs: 50 },
				{ name: "databend-20261210T031700.tar.gz", mtimeMs: 40 },
			]),
		).toBe("databend-20261213T031700.tar.gz");
	});

	test("a tie breaks on the greater name, and no archive names nothing", () => {
		expect(
			pickNewestBackup([
				{ name: "databend-a.tar.gz", mtimeMs: 5 },
				{ name: "databend-b.tar.gz", mtimeMs: 5 },
			]),
		).toBe("databend-b.tar.gz");
		expect(pickNewestBackup([])).toBeNull();
		expect(pickNewestBackup([{ name: "../databend-x.tar.gz", mtimeMs: 1 }])).toBeNull();
	});
});

describe("count parsing", () => {
	test("countCell accepts numbers and numeric strings, rejects junk and negatives", () => {
		expect(countCell(7)).toBe(7);
		expect(countCell("42")).toBe(42);
		expect(countCell(" 12 ")).toBe(12);
		expect(countCell("")).toBeNull();
		expect(countCell(-1)).toBeNull();
		expect(countCell(1.5)).toBeNull();
		expect(countCell(null)).toBeNull();
	});

	test("parseWireRows and countFromRows read only Succeeded schema+data answers", () => {
		const rows = parseWireRows({ state: "Succeeded", schema: [{ name: "c" }], data: [["9"]] });
		expect(countFromRows(rows)).toBe(9);
		expect(parseWireRows({ state: "Failed", schema: [], data: [] })).toBeNull();
		expect(parseWireRows({ state: "Succeeded", error: { message: "x" }, schema: [], data: [] })).toBeNull();
		expect(countFromRows(null)).toBeNull();
		expect(countFromRows([])).toBeNull();
	});

	test("buildCountSql validates both identifiers", () => {
		expect(buildCountSql("substrate_warehouse", "wh_memory")).toBe("SELECT count(*) AS c FROM substrate_warehouse.wh_memory");
		expect(() => buildCountSql("db; DROP", "wh_memory")).toThrow();
		expect(() => buildCountSql("substrate_warehouse", "wh_memory; DROP")).toThrow();
	});
});

describe("compareCounts", () => {
	test("matches only over tables present in both, and needs at least one", () => {
		expect(compareCounts({ wh_memory: 3, wh_docs: 1 }, { wh_memory: 3, wh_events: 9 }).match).toBe(true);
		expect(compareCounts({ wh_memory: 3 }, { wh_memory: 4 }).match).toBe(false);
		expect(compareCounts({}, { wh_memory: 4 }).match).toBe(false);
		expect(compareCounts({ wh_memory: 3 }, { wh_memory: 3 }).compared).toEqual(["wh_memory"]);
	});
});

describe("parseDrillArgs and backupDirFor", () => {
	test("reads the switches and refuses anything else", () => {
		expect(parseDrillArgs([])).toEqual({ force: false, keep: false, backupDir: null });
		expect(parseDrillArgs(["--force", "--keep", "--backup-dir=/tmp/b"])).toEqual({ force: true, keep: true, backupDir: "/tmp/b" });
		expect(parseDrillArgs(["--backup-dir", "/tmp/b"])).toEqual({ force: false, keep: false, backupDir: "/tmp/b" });
		expect("error" in parseDrillArgs(["--nope"])).toBe(true);
		expect("error" in parseDrillArgs(["--backup-dir"])).toBe(true);
	});

	test("the flag beats the env var by name, which beats the default", () => {
		expect(backupDirFor({ force: false, keep: false, backupDir: "/flag" }, { SUBSTRATE_DATABEND_BACKUP_DIR: "/env" })).toBe("/flag");
		expect(backupDirFor({ force: false, keep: false, backupDir: null }, { SUBSTRATE_DATABEND_BACKUP_DIR: "/env" })).toBe("/env");
		expect(backupDirFor({ force: false, keep: false, backupDir: null }, {})).toBe("/var/lib/substrate/databend-backup");
	});
});

describe("runDrill", () => {
	const entries = [
		{ name: "databend-20261210T031700.tar.gz", mtimeMs: 10 },
		{ name: "databend-20261213T031700.tar.gz", mtimeMs: 20 },
	];
	const counts = { wh_memory: "3", wh_docs: "1" };

	test("restores the newest archive into a scratch and matches live counts, then tears down", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: false, keep: false, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded), fetchFn: fakeFetch(counts, counts), listBackups: async () => entries, ...noSleep },
		);
		expect(report).toEqual({
			backup: "databend-20261213T031700.tar.gz",
			drillCounts: { wh_memory: 3, wh_docs: 1 },
			liveCounts: { wh_memory: 3, wh_docs: 1 },
			match: true,
		});
		const joined = recorded.map((args) => args.join(" "));
		// The extract runs the pinned image's own tar through --entrypoint sh, and the
		// scratch starts on loopback 18099 with the throwaway volume at the data path.
		expect(joined.some((line) => line.includes("--entrypoint sh") && line.includes(`tar xzf /backup/databend-20261213T031700.tar.gz -C /data`) && line.includes(PINNED_IMAGE))).toBe(true);
		expect(joined.some((line) => line.startsWith("run -d") && line.includes(`--name ${DRILL_CONTAINER}`) && line.includes("127.0.0.1:18099:8000") && line.includes(`${DRILL_VOLUME}:/var/lib/databend`))).toBe(true);
		expect(joined).toContain(`rm -f ${DRILL_CONTAINER}`);
		expect(joined).toContain(`volume rm ${DRILL_VOLUME}`);
		// The live password never rides an argv and never lands in the report.
		expect(joined.join(" ")).not.toContain("live-secret-value");
		expect(JSON.stringify(report)).not.toContain("live-secret-value");
	});

	test("a count disagreement is a non-match, and --keep tears down nothing", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: false, keep: true, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded), fetchFn: fakeFetch(counts, { wh_memory: "4", wh_docs: "1" }), listBackups: async () => entries, ...noSleep },
		);
		expect(report.match).toBe(false);
		expect(report.liveCounts).toEqual({ wh_memory: 4, wh_docs: 1 });
		const joined = recorded.map((args) => args.join(" "));
		expect(joined).not.toContain(`rm -f ${DRILL_CONTAINER}`);
		expect(joined).not.toContain(`volume rm ${DRILL_VOLUME}`);
	});

	test("a pre-existing drill container or volume refuses, and nothing is touched", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: false, keep: false, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded, { exists: true }), fetchFn: fakeFetch(counts, counts), listBackups: async () => entries, ...noSleep },
		);
		expect(report.match).toBe(false);
		expect(report.error).toBe("drill-container-exists");
		const joined = recorded.map((args) => args.join(" "));
		expect(joined.some((line) => line.startsWith("volume create"))).toBe(false);
		expect(joined).not.toContain(`rm -f ${DRILL_CONTAINER}`);
	});

	test("--force clears a pre-existing drill container and volume first", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: true, keep: false, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded, { exists: true }), fetchFn: fakeFetch(counts, counts), listBackups: async () => entries, ...noSleep },
		);
		expect(report.match).toBe(true);
		const joined = recorded.map((args) => args.join(" "));
		expect(joined).toContain(`rm -f ${DRILL_CONTAINER}`);
		expect(joined).toContain(`volume rm ${DRILL_VOLUME}`);
		expect(joined.findIndex((line) => line.startsWith("volume create"))).toBeGreaterThan(joined.findIndex((line) => line === `volume rm ${DRILL_VOLUME}`));
	});

	test("no backup archive reports a closed failure without calling docker", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: false, keep: false, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded), fetchFn: fakeFetch(counts, counts), listBackups: async () => [], ...noSleep },
		);
		expect(report).toMatchObject({ backup: null, match: false, error: "no-backup-archive" });
		expect(recorded).toEqual([]);
	});

	test("an extract failure still tears down the volume it created", async () => {
		const recorded: string[][] = [];
		const report = await runDrill(
			{ force: false, keep: false, backupDir: "/backups" },
			LIVE_ENV,
			{ execFn: fakeExec(recorded, { failOn: "tar xzf" }), fetchFn: fakeFetch(counts, counts), listBackups: async () => entries, ...noSleep },
		);
		expect(report.match).toBe(false);
		expect(report.error).toContain("extract-failed");
		expect(recorded.map((args) => args.join(" "))).toContain(`volume rm ${DRILL_VOLUME}`);
	});
});

describe("main", () => {
	test("prints one JSON object and exits 0 only on a match", async () => {
		const recorded: string[][] = [];
		const counts = { wh_memory: "3", wh_docs: "1" };
		const entries = [
			{ name: "databend-20261210T031700.tar.gz", mtimeMs: 10 },
			{ name: "databend-20261213T031700.tar.gz", mtimeMs: 20 },
		];
		let stdout = "";
		const ok = await main(
			["--backup-dir", "/backups"],
			LIVE_ENV,
			{ execFn: fakeExec(recorded), fetchFn: fakeFetch(counts, counts), listBackups: async () => entries, stdout: (text) => { stdout += text; }, ...noSleep },
		);
		expect(ok).toBe(0);
		expect(JSON.parse(stdout)).toMatchObject({ backup: "databend-20261213T031700.tar.gz", match: true });
		expect(stdout).not.toContain("live-secret-value");

		let stderr = "";
		const usage = await main(["--bogus"], LIVE_ENV, { stderr: (text) => { stderr += text; } });
		expect(usage).toBe(2);
		expect(stderr).toContain("unknown argument");
	});
});
