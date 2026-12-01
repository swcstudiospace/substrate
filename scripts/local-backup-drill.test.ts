#!/usr/bin/env bun
/**
 * The local backup drill, run green twice (Phase 96 Wave 1 U2, D-D3 lesson:
 * the drill RUNS, not just its runbook).
 *
 * A throwaway Postgres 16 cluster is started on a loopback port under /tmp
 * (trust auth, scratch data dir, stopped and removed afterwards). Each cycle
 * then runs `runLocalDrill`: seed -> archive -> seal/unseal under a TEST-ONLY
 * fixture key -> verify -> sabotage a staging copy -> prod-refusal proof ->
 * restore --scratch -> smoke test -> scratch row-loss + re-restore.
 *
 * Nothing here touches production: every URL is 127.0.0.1, the archive lands
 * in a temp dir, and the refusal test uses a fake password to prove refusal
 * messages never carry it. Measured timings go to
 * `docs/backup-drill-timings.md` (U2's file).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ARCHIVE_TABLES } from "../packages/mcp-server/src/index-archive-spec.ts";
import { refusedScratchUrl } from "../packages/mcp-server/src/index-archive.ts";
import {
	TEST_ONLY_KEY_NOTE,
	generateFixtureKey,
	renderTimingsMarkdown,
	runLocalDrill,
	sealSnapshot,
	unsealSnapshot,
	type DrillResult,
} from "./local-backup-drill.ts";

/** Bindir discovery: the repo standard is Postgres 16, so an installed 16 wins
 * over whatever `initdb` the PATH happens to resolve first; then the PATH
 * hit, then other installed majors. Sockets also live in the scratch dir so
 * the test never depends on a writable system socket directory. */
function findPgBindir(): string | null {
	const fromPath = Bun.which("initdb");
	const candidates = [
		"/usr/lib/postgresql/16/bin",
		...(fromPath === null ? [] : [dirname(fromPath)]),
		"/usr/lib/postgresql/18/bin",
		"/usr/lib/postgresql/17/bin",
		"/usr/lib/postgresql/15/bin",
		"/usr/lib/postgresql/14/bin",
	];
	for (const dir of candidates) {
		if (existsSync(join(dir, "initdb")) && existsSync(join(dir, "pg_ctl")) && existsSync(join(dir, "pg_isready"))) return dir;
	}
	return null;
}
const PG_BINDIR = findPgBindir() ?? join("/usr/lib/postgresql/16/bin");
/** False where no PostgreSQL binaries exist: the live-cluster drill skips, pure tests still run. */
const HAS_PG_BINARIES = existsSync(join(PG_BINDIR, "initdb")) && existsSync(join(PG_BINDIR, "pg_ctl"));
const PG_PORT = 55434;
const PG_ROOT = "/tmp/p96-local-drill";
const PG_DATA = join(PG_ROOT, "pgdata");
const ADMIN_URL = `postgres://postgres:drill-fake-pw@127.0.0.1:${PG_PORT}/postgres`;

async function sh(cmd: string, args: string[]): Promise<void> {
	const proc = Bun.spawn([cmd, ...args], { stdout: "pipe", stderr: "pipe" });
	const [code, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	if (code !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${code}: ${stdout}${stderr}`.slice(0, 1000));
}

/**
 * Whether the throwaway cluster can run as the `postgres` OS user here.
 * Root workstations use it (initdb refuses root); CI runners and containers
 * without that user run the cluster as the current user instead. Probed, not
 * assumed: a missing user or a denied runuser falls back to direct execution.
 */
async function canRunAsPostgres(): Promise<boolean> {
	try {
		const proc = Bun.spawn(["runuser", "-u", "postgres", "--", "true"], { stdout: "ignore", stderr: "ignore" });
		return (await proc.exited) === 0;
	} catch {
		return false;
	}
}

/** Set when this host cannot run a scratch cluster at all (root without a
 * usable `postgres` user: initdb refuses root and there is no one to drop
 * privileges to). The drill test skips loudly instead of failing. */
let pgUnavailableReason: string | null = null;
let asPostgresUser = false;
function dbOwner(cmd: string, args: string[]): [string, string[]] {
	return asPostgresUser ? ["runuser", ["-u", "postgres", "--", cmd, ...args]] : [cmd, args];
}


describe("local backup drill guards", () => {
	test("restoring into the production database is refused, without leaking the password", () => {
		const prod = "postgres://postgres:drill-fake-pw@127.0.0.1:5432/substrate";
		const refusal = refusedScratchUrl(prod, prod);
		expect(refusal).not.toBeNull();
		if (refusal === null) throw new Error("expected a refusal message");
		expect(refusal).not.toContain("drill-fake-pw");
		const unset = refusedScratchUrl("postgres://postgres:drill-fake-pw@127.0.0.1:55434/scratch", undefined);
		expect(unset).not.toBeNull();
		if (unset === null) throw new Error("expected an unset-prod message");
		expect(unset).not.toContain("drill-fake-pw");
	});

	test("the fixture key is marked TEST-ONLY and the seal round-trips", () => {
		const key = generateFixtureKey();
		expect(key.note).toBe(TEST_ONLY_KEY_NOTE);
		expect(key.material.length).toBe(32);
		const dir = mkdtempSync(join(tmpdir(), "drill-seal-"));
		try {
			writeFileSync(join(dir, "manifest.json"), '{"snapshot":"x"}\n');
			for (const spec of ARCHIVE_TABLES) writeFileSync(join(dir, `${spec.name}.ndjson`), `{"drill":1}\n`);
			const sealedCount = ARCHIVE_TABLES.length + 1;
			expect(sealSnapshot(dir, key).length).toBe(sealedCount);
			expect(unsealSnapshot(dir, key).length).toBe(sealedCount);
			expect(readFileSync(join(dir, "manifest.json"), "utf8")).toBe('{"snapshot":"x"}\n');
			expect(() => unsealSnapshot(dir, generateFixtureKey())).toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe.skipIf(!HAS_PG_BINARIES)("full drill cycle", () => {
	beforeAll(async () => {
		rmSync(PG_ROOT, { recursive: true, force: true });
		mkdirSync(PG_ROOT, { recursive: true });
		asPostgresUser = await canRunAsPostgres();
		if (typeof process.geteuid === "function" && process.geteuid() === 0 && !asPostgresUser) {
			pgUnavailableReason = "root without a usable postgres user: initdb refuses root";
			return;
		}
		if (asPostgresUser) await sh("chown", ["postgres:postgres", PG_ROOT]);
		const [initCmd, initArgs] = dbOwner(`${PG_BINDIR}/initdb`, ["-A", "trust", "-E", "UTF8", "-U", "postgres", "-D", PG_DATA]);
		await sh(initCmd, initArgs);
		const [ctlCmd, ctlArgs] = dbOwner(`${PG_BINDIR}/pg_ctl`, [
			"-D",
			PG_DATA,
			"-o",
			`-p ${PG_PORT} -k ${PG_ROOT}`,
			"-l",
			join(PG_ROOT, "log"),
			"start",
		]);
		await sh(ctlCmd, ctlArgs);
		for (let i = 0; i < 50; i++) {
			const ready = await Bun.spawn([join(PG_BINDIR, "pg_isready"), "-h", "127.0.0.1", "-p", String(PG_PORT)], { stdout: "ignore", stderr: "ignore" }).exited;
			if (ready === 0) return;
			// Genuine delay: waits on an external postgres process boot, not on code under test; fake timers cannot advance it.
			await Bun.sleep(200);
		}
		throw new Error("scratch postgres did not become ready");
	}, 60_000);

	afterAll(async () => {
		const [stopCmd, stopArgs] = dbOwner(`${PG_BINDIR}/pg_ctl`, ["-D", PG_DATA, "stop"]);
		await sh(stopCmd, stopArgs).catch(() => undefined);
		rmSync(PG_ROOT, { recursive: true, force: true });
	});

	test("archive -> sabotage -> restore --scratch -> smoke, green twice", async () => {
		if (pgUnavailableReason !== null) {
			console.warn(`[drill] skipping live cluster: ${pgUnavailableReason}`);
			return;
		}
		const outParentDir = mkdtempSync(join(tmpdir(), "drill-out-"));
		const runs: DrillResult[] = [];
		try {
			for (let i = 0; i < 2; i++) {
				const tag = `r${Date.now().toString(36)}${i}`.toLowerCase();
				const run = await runLocalDrill({ adminUrl: ADMIN_URL, outParentDir, fixtureKey: generateFixtureKey(), runTag: tag });
				expect(run.ok).toBe(true);
				expect(run.timings.length).toBeGreaterThan(0);
				expect(run.tables.length).toBe(ARCHIVE_TABLES.length);
				runs.push(run);
			// Genuine delay: snapshot dirs stamp at 1-second resolution, so back-to-back runs need the next second; fake timers cannot advance the archive clock.
			await Bun.sleep(1100);
			}
			const first = runs[0];
			const second = runs[1];
			if (first === undefined || second === undefined) throw new Error("expected two completed drill runs");
			expect(first.snapshot).not.toBe(second.snapshot);
			const doc = renderTimingsMarkdown(runs, {
				whenIso: new Date().toISOString(),
				pg: `127.0.0.1:${PG_PORT} (throwaway cluster, trust auth)`,
				archivePath: "existing `substrate index archive` path via `archiveIndex` (read-only import)",
			});
			writeFileSync(join(import.meta.dir, "../docs/backup-drill-timings.md"), doc);
		} finally {
			rmSync(outParentDir, { recursive: true, force: true });
		}
	}, 300_000);
});
