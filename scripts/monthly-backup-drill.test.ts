#!/usr/bin/env bun
/**
 * Monthly backup drill tests (Wave C).
 *
 * Fixture-only: the full cycle runs against a throwaway PG cluster (same
 * initdb/pg_ctl pattern as `local-backup-drill.test.ts`, own port and root so
 * the two suites never share a cluster), and the failure/Linear paths run
 * with no database at all. Proves sabotage-detected + receipt shape, the
 * degraded Linear path (would-be text, never throws), and that no receipt
 * carries key material or passwords.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARCHIVE_TABLES } from "../packages/mcp-server/src/index-archive-spec.ts";
import { generateFixtureKey } from "./local-backup-drill.ts";
import {
	PINNED_ANSWER,
	SMOKE_FACT_TEXTS,
	fileDrillFailure,
	runMonthlyDrill,
} from "./monthly-backup-drill.ts";

/** Same bindir discovery as the local drill: installed 16 wins, then PATH. */
function findPgBindir(): string | null {
	for (const candidate of ["/usr/lib/postgresql/16/bin", "/usr/lib/postgresql/15/bin", "/usr/lib/postgresql/14/bin"]) {
		if (existsSync(join(candidate, "initdb"))) return candidate;
	}
	const found = Bun.spawnSync(["sh", "-c", "command -v initdb"], { stdout: "pipe", stderr: "ignore" });
	const path = found.stdout.toString().trim();
	if (path.length > 0) return path.slice(0, path.lastIndexOf("/")) || null;
	return null;
}
const PG_BINDIR = findPgBindir() ?? join("/usr/lib/postgresql/16/bin");
const HAS_PG_BINARIES = existsSync(join(PG_BINDIR, "initdb")) && existsSync(join(PG_BINDIR, "pg_ctl"));
const PG_PORT = 55435;
const PG_ROOT = "/tmp/p96-monthly-drill";
const PG_DATA = join(PG_ROOT, "pgdata");
const ADMIN_URL = `postgres://postgres:drill-fake-pw@127.0.0.1:${PG_PORT}/postgres`;

async function sh(cmd: string, args: string[]): Promise<void> {
	const proc = Bun.spawn([cmd, ...args], { stdout: "ignore", stderr: "pipe" });
	const code = await proc.exited;
	if (code !== 0) throw new Error(`${cmd} exited ${code}: ${(await new Response(proc.stderr).text()).trim().slice(0, 300)}`);
}

async function canRunAsPostgres(): Promise<boolean> {
	const proc = Bun.spawn(["runuser", "-u", "postgres", "--", "true"], { stdout: "ignore", stderr: "ignore" });
	return (await proc.exited) === 0;
}

let pgUnavailableReason: string | null = null;
let asPostgresUser = false;
function dbOwner(cmd: string, args: string[]): [string, string[]] {
	return asPostgresUser ? ["runuser", ["-u", "postgres", "--", cmd, ...args]] : [cmd, args];
}

describe("monthly drill failure filing", () => {
	test("degraded without a filer, and when filing throws", async () => {
		const degraded = await fileDrillFailure(null, "run1", "boom");
		expect(degraded.degradedLinear).toBe(true);
		expect(degraded.linearIssue).toBeNull();
		expect(degraded.wouldBeIssueText).toContain("run1");

		const throwing = {
			createIssue: async (): Promise<{ id: string; identifier: string }> => {
				throw new Error("linear down");
			},
		};
		const fallenBack = await fileDrillFailure({ filer: throwing, teamId: "T" }, "run2", "boom");
		expect(fallenBack.degradedLinear).toBe(true);
		expect(fallenBack.linearIssue).toBeNull();
		expect(fallenBack.wouldBeIssueText).toContain("run2");
	});

	test("stub filer success records the issue", async () => {
		const stub = {
			createIssue: async (input: { teamId: string; title: string; description?: string }) => {
				expect(input.teamId).toBe("T1");
				return { id: "uuid-1", identifier: "LIN-1" };
			},
		};
		const filed = await fileDrillFailure({ filer: stub, teamId: "T1" }, "run3", "boom");
		expect(filed.degradedLinear).toBe(false);
		expect(filed.linearIssue).toEqual({ id: "uuid-1", identifier: "LIN-1" });
		expect(filed.wouldBeIssueText).toBeUndefined();
	});
});

describe("monthly drill failure receipt (no database)", () => {
	test("bad run tag degrades to a receipt, never throws", async () => {
		const outParentDir = mkdtempSync(join(tmpdir(), "monthly-drill-fail-"));
		try {
			const receiptPath = join(outParentDir, "receipt.json");
			const receipt = await runMonthlyDrill({
				adminUrl: ADMIN_URL,
				outParentDir,
				fixtureKey: generateFixtureKey(),
				runTag: "BAD TAG!!",
				receiptPath,
			});
			expect(receipt.smokePass).toBe(false);
			expect(receipt.sabotageDetected).toBe(false);
			expect(receipt.error).toContain("safe identifiers");
			expect(receipt.degradedLinear).toBe(true);
			expect(receipt.wouldBeIssueText).toContain("BAD TAG!!");
			const onDisk = JSON.parse(readFileSync(receiptPath, "utf8")) as typeof receipt;
			expect(onDisk.smokePass).toBe(false);
			expect(JSON.stringify(onDisk)).not.toContain("drill-fake-pw");
		} finally {
			rmSync(outParentDir, { recursive: true, force: true });
		}
	});
});

describe.skipIf(!HAS_PG_BINARIES)("full monthly drill cycle", () => {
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
			const ready = await Bun.spawn([join(PG_BINDIR, "pg_isready"), "-h", "127.0.0.1", "-p", String(PG_PORT)], {
				stdout: "ignore",
				stderr: "ignore",
			}).exited;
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

	test("off-box path -> sabotage detected -> restore --scratch -> smoke -> receipt", async () => {
		if (pgUnavailableReason !== null) {
			console.warn(`[monthly-drill] skipping live cluster: ${pgUnavailableReason}`);
			return;
		}
		expect(SMOKE_FACT_TEXTS.length).toBeGreaterThanOrEqual(3);
		expect(SMOKE_FACT_TEXTS.length).toBeLessThanOrEqual(5);
		expect(PINNED_ANSWER.length).toBeGreaterThan(0);
		const outParentDir = mkdtempSync(join(tmpdir(), "monthly-drill-out-"));
		try {
			const tag = `m${Date.now().toString(36)}`.toLowerCase();
			const receiptPath = join(outParentDir, "receipt.json");
			const receipt = await runMonthlyDrill({
				adminUrl: ADMIN_URL,
				outParentDir,
				fixtureKey: generateFixtureKey(),
				runTag: tag,
				receiptPath,
			});
			expect(receipt.smokePass).toBe(true);
			expect(receipt.sabotageDetected).toBe(true);
			expect(receipt.error).toBeUndefined();
			expect(receipt.backupId).toMatch(/^index-\d{8}T\d{6}Z$/);
			expect(receipt.snapshot).toBe(receipt.backupId);
			expect(receipt.durationMs).toBeGreaterThanOrEqual(0);
			expect(receipt.tables.length).toBe(ARCHIVE_TABLES.length);
			const totalRows = receipt.tables.reduce((sum, table) => sum + table.rows, 0);
			expect(totalRows).toBeGreaterThanOrEqual(SMOKE_FACT_TEXTS.length + 1);
			const raw = readFileSync(receiptPath, "utf8");
			expect(JSON.parse(raw)).toEqual(receipt);
			// No key material, no passwords, no owner paths in any receipt.
			expect(raw).not.toContain("drill-fake-pw");
			expect(raw).not.toContain("material");
			expect(raw).not.toContain("/etc/substrate");
		} finally {
			rmSync(outParentDir, { recursive: true, force: true });
		}
	}, 300_000);
});
