#!/usr/bin/env bun
/**
 * Monthly backup drill (Wave C, owner-authorized): nightly off-box path proof.
 *
 * Pipeline: test-stack start -> seed corpus smoke set -> off-box backup path
 * (archive -> tar.gz -> seal -> unseal -> untar) -> verify-archive ->
 * sabotage a staging COPY (never the real backup) -> restore --scratch ->
 * smoke (restored counts match manifest + pinned known-answer query) ->
 * receipt JSON -> test-stack stop in `finally`.
 *
 * Reuse, not duplication:
 * - Lifecycle: the CLI below reuses `scripts/test-stack.ts` via subprocess
 *   (`start`/`stop`); `runMonthlyDrill` itself takes an `adminUrl` so the
 *   co-located test can run it against a fixture-only throwaway PG.
 * - Envelope + archive: `sealFile`/`unsealFile`/`sha256File` are imported
 *   from `./offbox-backup.ts`; `archiveIndex`/`verifyIndexArchive` /
 *   `restoreIndexArchive` / guards from `index-archive.ts` (+ `rehearsal.ts`
 *   drill guards). Nothing here re-implements them.
 * - Fixture key: `generateFixtureKey` is imported from
 *   `./local-backup-drill.ts` (TEST-ONLY, in-memory, never written to disk).
 *
 * With `SUBSTRATE_DATAPLANE` on and `SUBSTRATE_BACKUP_KEY_FILE` set, a passing
 * drill is followed by the restore proof (CF-OPERATIONS-13): the newest verified
 * off-box blob is fetched, unsealed with that key and restored into a scratch
 * database. `runMonthlyDrill` itself never reads the key.
 *
 * Smoke-set survey (before inventing fixtures): `packages/corpus/fixtures/`
 * holds only `eval/files/...` eval corpora (no fixed smoke set), and no
 * `99-SUMMARY` smoke set exists in the repo. So the fixed set below is the
 * drill's own: 4 smoke facts + 1 pinned known-answer fact, all written via
 * `IndexStore.recordDrillFact` and read back via `readMemoryText` (the same
 * seam the local drill and the rehearsal hook use).
 * Linear: `LinearClient.createIssue` is the existing issue-creation client.
 * Any drill failure tries it when a filer + teamId are provided; otherwise
 * (or when filing throws) the would-be issue text is recorded in the receipt
 * instead. Degraded, never throws, never blocks.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import {
	archiveIndex,
	normalizePgUrl,
	refusedScratchUrl,
	restoreIndexArchive,
	verifyIndexArchive,
} from "../packages/mcp-server/src/index-archive.ts";
import { ARCHIVE_TABLES } from "../packages/mcp-server/src/index-archive-spec.ts";
import { IndexStore } from "../packages/mcp-server/src/index-store.ts";
import { LinearClient } from "../packages/mcp-server/src/linear.ts";
import { redact } from "../packages/mcp-server/src/redact.ts";
import { INDEX_ARCHIVE_MOUNT, refuseIndexDrillOutDir, refuseIndexDrillSource } from "./rehearsal.ts";
import { generateFixtureKey } from "./local-backup-drill.ts";
import { blobTime, loadOwnerKey, OFFBOX_HOST, OFFBOX_PORT, OFFBOX_REMOTE_DIR, sealFile, sha256File, sshBaseArgs, sshTarget, unsealFile } from "./offbox-backup.ts";
import { linkPlane, listRecords, runRestoreProof } from "../packages/cli/src/operations-host.ts";
import { envFlag } from "../packages/mcp-server/src/env-flag.ts";

/** Owner key paths this drill must never read. Listed so a reviewer can grep. */
export const NEVER_TOUCH_OWNER_PATHS = ["~/.ssh", "/etc/substrate"] as const;

/** The backup host's copy of a blob, by batch-mode scp. */
function fetchBlob(blob: string, workDir: string): Uint8Array {
	if (Number.isNaN(blobTime(blob))) throw new Error("not one of our blob names");
	const flags = sshBaseArgs().filter((arg, at, all) => arg !== "-p" && all[at - 1] !== "-p");
	const copied = Bun.spawnSync(["scp", "-P", String(OFFBOX_PORT), ...flags, `${sshTarget()}:${OFFBOX_REMOTE_DIR}/${blob}`, join(workDir, blob)], { stdout: "pipe", stderr: "pipe" });
	if (copied.exitCode !== 0) throw new Error(`scp failed: ${copied.stderr.toString().trim().slice(0, 200)}`);
	return readFileSync(join(workDir, blob));
}

/** Unseals the fetched blob with the owner key, verifies the archive and restores it into a loopback scratch database. */
async function restoreBlob(workDir: string, blob: string, adminUrl: string, runTag: string) {
	const tarPath = unsealFile(join(workDir, blob), loadOwnerKey(process.env));
	const untar = Bun.spawnSync(["tar", "-xzf", tarPath, "-C", workDir], { stdout: "pipe", stderr: "pipe" });
	if (untar.exitCode !== 0) throw new Error(`untar failed: ${untar.stderr.toString().trim().slice(0, 200)}`);
	const snapshotDir = join(workDir, blob.replace(/\.tar\.gz\.enc$/, ""));
	const verified = verifyIndexArchive(snapshotDir);
	if (!verified.ok) throw new Error(`the archive did not verify: ${verified.mismatches.map((mismatch) => mismatch.kind).join(",")}`);
	const host = new URL(adminUrl).hostname;
	const targetHost = host === "[::1]" ? ("::1" as const) : host === "localhost" ? ("localhost" as const) : ("127.0.0.1" as const);
	if (refuseIndexDrillSource(adminUrl) !== null) throw new Error("the scratch target is not a loopback drill database");
	const targetDatabase = `drill_proof_${runTag}`;
	const admin = new SQL(adminUrl);
	try {
		await admin.unsafe(`create database "${targetDatabase}"`);
		const target = new IndexStore(withDatabase(adminUrl, targetDatabase));
		try {
			const restored = await restoreIndexArchive(target, { dir: snapshotDir });
			return { targetHost, targetDatabase, tables: restored.results.map((result) => ({ table: result.table, restoredRows: result.restoredRows })) };
		} finally {
			await target.close().catch(() => undefined);
		}
	} finally {
		await admin.unsafe(`drop database if exists "${targetDatabase}" with (force)`).catch(() => undefined);
		await admin.end().catch(() => undefined);
	}
}

/**
 * CF-OPERATIONS-13: proves the newest verified off-box generation restores. Only with the data plane on and the owner
 * key file named; null when there is nothing to prove.
 */
async function proveOffboxRestore(adminUrl: string, outParentDir: string, runTag: string): Promise<"proven" | "failed" | "not-reported" | null> {
	if (!envFlag(process.env.SUBSTRATE_DATAPLANE) || !process.env.SUBSTRATE_BACKUP_KEY_FILE) return null;
	const generations = await listRecords("CF-OPERATIONS-12", "verified");
	const newest = generations
		.flatMap(({ data: { remoteHost, blob, sha256 } }) => (remoteHost === OFFBOX_HOST && typeof blob === "string" && typeof sha256 === "string" ? [{ remoteHost: OFFBOX_HOST, blob, sha256 }] : []))
		.sort((a, b) => blobTime(b.blob) - blobTime(a.blob))[0];
	if (newest === undefined) return null;
	const workDir = mkdtempSync(join(outParentDir, "restore-proof-"));
	try {
		return await runRestoreProof(
			linkPlane(),
			{ fetch: async (blob) => fetchBlob(blob, workDir), restore: () => restoreBlob(workDir, newest.blob, adminUrl, runTag) },
			{ ...newest, month: new Date().toISOString().slice(0, 7) },
		);
	} finally {
		rmSync(workDir, { recursive: true, force: true });
	}
}

/** Fixed smoke corpus: 4 docs. Texts are pinned; ids are namespaced per run. */
export const SMOKE_FACT_TEXTS = [
	"monthly-drill smoke fact alpha: the archive sealed and verified",
	"monthly-drill smoke fact beta: sabotage of a staging copy is detected",
	"monthly-drill smoke fact gamma: restore --scratch reproduces the manifest",
	"monthly-drill smoke fact delta: the pinned query reads back exactly",
] as const;

/** The pinned known-answer query: this exact text must read back from scratch. */
export const PINNED_ANSWER = "monthly-drill pinned answer: seven sevens seals hold";

export function smokeFactId(runTag: string, index: number): string {
	return `${runTag}-smoke-${index}`;
}

export function pinnedFactId(runTag: string): string {
	return `${runTag}-pinned`;
}

/** Minimal key shape: the off-box `OwnerKey` and the local-drill `FixtureKey` both satisfy it. */
export interface DrillKey {
	readonly material: Uint8Array;
}

export interface MonthlyDrillReceipt {
	readonly backupId: string;
	readonly snapshot: string;
	readonly startedAtIso: string;
	readonly durationMs: number;
	readonly smokePass: boolean;
	readonly sabotageDetected: boolean;
	readonly tables: Array<{ table: string; rows: number }>;
	/** Present only on failure; redacted, short, never a password or key bytes. */
	readonly error?: string;
	/** Filed Linear issue, when a filer was provided and filing succeeded. */
	readonly linearIssue?: { id: string; identifier: string } | null;
	/** The issue text that would have been filed, when filing was unavailable or failed. */
	readonly wouldBeIssueText?: string;
	readonly degradedLinear: boolean;
}

export interface MonthlyDrillOptions {
	/** Loopback Postgres URL of the admin `postgres` database. */
	readonly adminUrl: string;
	/** Parent temp dir for the archive output. Never the prod mount. */
	readonly outParentDir: string;
	/** TEST-ONLY fixture key (in-memory); the owner key on the real host. */
	readonly fixtureKey: DrillKey;
	readonly runTag: string;
	/** Where to write the receipt JSON. Skipped when omitted (the receipt is still returned). */
	readonly receiptPath?: string;
	/** Linear filing; absent means degraded (would-be text in the receipt). */
	readonly linear?: { filer: Pick<LinearClient, "createIssue">; teamId: string } | null;
	readonly nowMs?: number;
}

/** File one Linear issue, or record the would-be text. Never throws. */
export async function fileDrillFailure(
	linear: MonthlyDrillOptions["linear"],
	runTag: string,
	error: string,
): Promise<Pick<MonthlyDrillReceipt, "linearIssue" | "wouldBeIssueText" | "degradedLinear">> {
	const title = `Monthly backup drill failed (run ${runTag})`;
	const body =
		`The monthly backup drill for run ${runTag} failed.\n\nError: ${error}\n\nSee the drill receipt for backup id, durationMs, smoke pass/fail and sabotage detection.`;
	const text = `${title}\n\n${body}`;
	if (!linear) return { linearIssue: null, wouldBeIssueText: text, degradedLinear: true };
	try {
		const issue = await linear.filer.createIssue({ teamId: linear.teamId, title, description: body });
		return { linearIssue: { id: issue.id, identifier: issue.identifier }, degradedLinear: false };
	} catch {
		return { linearIssue: null, wouldBeIssueText: text, degradedLinear: true };
	}
}

const SAFE_DB = /^[a-z_][a-z0-9_]{0,62}$/;

function withDatabase(url: string, database: string): string {
	const parsed = new URL(url);
	parsed.pathname = `/${database}`;
	return parsed.toString();
}


function firstNonEmptyTableFile(snapshotDir: string): string | null {
	for (const spec of ARCHIVE_TABLES) {
		const path = join(snapshotDir, `${spec.name}.ndjson`);
		if (!existsSync(path)) continue;
		const lines = readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
		if (lines.length > 0) return path;
	}
	return null;
}

function copySnapshot(snapshotDir: string, destDir: string): void {
	mkdirSync(destDir, { recursive: true });
	for (const spec of ARCHIVE_TABLES) cpSync(join(snapshotDir, `${spec.name}.ndjson`), join(destDir, `${spec.name}.ndjson`));
	cpSync(join(snapshotDir, "manifest.json"), join(destDir, "manifest.json"));
}

/**
 * One full monthly drill: seed -> off-box path (archive/tar/seal) ->
 * verify -> sabotage staging copy -> restore --scratch -> smoke -> receipt.
 * Drill failures are returned as a failing receipt (with Linear filing
 * attempted); only closing resources happens in `finally`.
 */
export async function runMonthlyDrill(options: MonthlyDrillOptions): Promise<MonthlyDrillReceipt> {
	const startedAt = options.nowMs ?? Date.now();
	const startedAtIso = new Date(startedAt).toISOString();
	const fail = async (error: string): Promise<MonthlyDrillReceipt> => {
		const filing = await fileDrillFailure(options.linear ?? null, options.runTag, error);
		const receipt: MonthlyDrillReceipt = {
			backupId: "none",
			snapshot: "none",
			startedAtIso,
			durationMs: Date.now() - startedAt,
			smokePass: false,
			sabotageDetected: false,
			tables: [],
			error,
			...filing,
		};
		if (options.receiptPath) writeFileSync(options.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
		return receipt;
	};

	const refusedSource = refuseIndexDrillSource(options.adminUrl);
	if (refusedSource !== null) return fail(redact(refusedSource).slice(0, 300));
	const sourceTarget = normalizePgUrl(options.adminUrl);
	if (sourceTarget === null || sourceTarget.host !== "loopback") {
		return fail("drill source is not a loopback postgres URL");
	}

	const srcDb = `monthly_src_${options.runTag}`.toLowerCase();
	const scratchDb = `monthly_scratch_${options.runTag}`.toLowerCase();
	if (!SAFE_DB.test(srcDb) || !SAFE_DB.test(scratchDb)) {
		return fail("drill database names are not safe identifiers");
	}
	const sourceUrl = withDatabase(options.adminUrl, srcDb);
	const scratchUrl = withDatabase(options.adminUrl, scratchDb);

	const admin = new SQL(options.adminUrl);
	let sourceStore: IndexStore | null = null;
	let outDir: string | null = null;
	try {
		outDir = mkdtempSync(join(options.outParentDir, "monthly-drill-"));
		const refusedOut = refuseIndexDrillOutDir(outDir);
		if (refusedOut !== null) throw new Error(refusedOut);
		if (outDir === INDEX_ARCHIVE_MOUNT || outDir.startsWith(`${INDEX_ARCHIVE_MOUNT}/`)) {
			throw new Error("drill archive dir resolved onto the prod mount");
		}

		await admin.unsafe(`create database "${srcDb}"`);
		sourceStore = new IndexStore(sourceUrl);
		await sourceStore.migrate();
		for (let i = 0; i < SMOKE_FACT_TEXTS.length; i++) {
			await sourceStore.recordDrillFact(smokeFactId(options.runTag, i), SMOKE_FACT_TEXTS[i] as string);
		}
		await sourceStore.recordDrillFact(pinnedFactId(options.runTag), PINNED_ANSWER);

		const workDir = mkdtempSync(join(options.outParentDir, "monthly-drill-work-"));
		let snapshot: string;
		let manifestTables: Record<string, { rows: number }>;
		try {
			const manifest = await archiveIndex(sourceStore, { outDir, allowRootfs: true, minFreeGb: 0, cwd: workDir });
			snapshot = manifest.snapshot;
			manifestTables = Object.fromEntries(Object.entries(manifest.tables).map(([name, table]) => [name, { rows: table.rows }]));
		} finally {
			rmSync(workDir, { recursive: true, force: true });
		}
		const snapshotDir = join(outDir, snapshot);

		// Off-box path: tar.gz -> seal (fixture key here, owner key on the host) -> sha -> unseal -> untar.
		const tarPath = join(outDir, `${snapshot}.tar.gz`);
		const tar = Bun.spawnSync(["tar", "-czf", tarPath, "-C", outDir, snapshot], { stdout: "pipe", stderr: "pipe" });
		if (tar.exitCode !== 0) throw new Error(`tar failed: ${tar.stderr.toString().trim().slice(0, 200)}`);
		const encPath = sealFile(tarPath, options.fixtureKey);
		const sha = sha256File(encPath);
		if (sha.length !== 64) throw new Error("sealed blob sha256 has an unexpected shape");
		const plainTar = unsealFile(encPath, options.fixtureKey);
		const untar = Bun.spawnSync(["tar", "-xzf", plainTar, "-C", outDir], { stdout: "pipe", stderr: "pipe" });
		if (untar.exitCode !== 0) throw new Error(`untar failed: ${untar.stderr.toString().trim().slice(0, 200)}`);
		if (!existsSync(snapshotDir)) throw new Error("untar did not reproduce the snapshot directory");

		const verified = verifyIndexArchive(snapshotDir);
		if (!verified.ok) {
			throw new Error(`pristine archive did not verify: ${verified.mismatches.map((m) => m.kind).join(",")}`);
		}

		// Sabotage variant: alter one row of a staging COPY and prove NOT-ok. The real backup is never touched.
		const staging = join(outDir, "staging-sabotaged");
		copySnapshot(snapshotDir, staging);
		const victim = firstNonEmptyTableFile(staging);
		if (victim === null) throw new Error("nothing to sabotage: every table file is empty");
		const lines = readFileSync(victim, "utf8").split("\n").filter((line) => line !== "");
		writeFileSync(victim, `${lines.slice(0, -1).join("\n")}\n`);
		const sabotaged = verifyIndexArchive(staging);
		if (sabotaged.ok) throw new Error("sabotaged staging copy still verifies: tamper-evidence failed");
		const sabotageDetected = !sabotaged.ok;
		rmSync(staging, { recursive: true, force: true });

		// Prod-refusal proof uses the same gate the runner uses; the scratch restore itself must be allowed.
		const sameDb = refusedScratchUrl(sourceUrl, sourceUrl);
		if (sameDb === null) throw new Error("restore into the source database was NOT refused");
		if (sameDb.includes(sourceUrl.split("@")[0] ?? "")) throw new Error("refusal message leaks credentials");
		if (refusedScratchUrl(scratchUrl, sourceUrl) !== null) throw new Error("scratch restore refused: looks like production");

		await admin.unsafe(`drop database if exists "${scratchDb}" with (force)`);
		await admin.unsafe(`create database "${scratchDb}"`);
		const target = new IndexStore(scratchUrl);
		let restoredRows: Array<{ table: string; rows: number }>;
		try {
			const restored = await restoreIndexArchive(target, { dir: snapshotDir });
			if (!restored.results.every((result) => result.ok)) throw new Error("scratch restore did not reproduce the archive");
			restoredRows = restored.results.map((result) => ({ table: result.table, rows: result.restoredRows }));
		} finally {
			await target.close().catch(() => undefined);
		}

		// Smoke: restored counts match the manifest, and the pinned query returns the pinned answer.
		for (const row of restoredRows) {
			if (manifestTables[row.table]?.rows !== row.rows) {
				throw new Error(`restored count mismatch for ${row.table}: manifest has ${manifestTables[row.table]?.rows}, restored ${row.rows}`);
			}
		}
		const check = new IndexStore(scratchUrl);
		try {
			const body = await check.readMemoryText(pinnedFactId(options.runTag));
			if (body !== PINNED_ANSWER) throw new Error("pinned known-answer query did not return the pinned answer from scratch");
			for (let i = 0; i < SMOKE_FACT_TEXTS.length; i++) {
				const fact = await check.readMemoryText(smokeFactId(options.runTag, i));
				if (fact !== SMOKE_FACT_TEXTS[i]) throw new Error(`smoke fact ${i} did not read back from scratch`);
			}
		} finally {
			await check.close().catch(() => undefined);
		}

		await admin.unsafe(`drop database if exists "${scratchDb}" with (force)`);
		await admin.unsafe(`drop database if exists "${srcDb}" with (force)`);
		rmSync(outDir, { recursive: true, force: true });
		outDir = null;

		const receipt: MonthlyDrillReceipt = {
			backupId: snapshot,
			snapshot,
			startedAtIso,
			durationMs: Date.now() - startedAt,
			smokePass: true,
			sabotageDetected,
			tables: restoredRows,
			degradedLinear: true,
		};
		if (options.receiptPath) writeFileSync(options.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
		return receipt;
	} catch (cause) {
		return fail(redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300));
	} finally {
		await sourceStore?.close().catch(() => undefined);
		await admin.end().catch(() => undefined);
	}
}

function testStackArgv(command: "start" | "stop"): string[] {
	return [process.execPath, join(import.meta.dir, "test-stack.ts"), command];
}

function parseTestPgUrl(output: string): string | null {
	const match = /export SUBSTRATE_TEST_PG_URL='([^']+)'/.exec(output);
	return match?.[1] ?? null;
}

async function main(): Promise<number> {
	const runTag = `m${Date.now().toString(36)}`.toLowerCase().replace(/[^a-z0-9]/g, "");
	const outParentDir = process.env.SUBSTRATE_DRILL_OUT_DIR ?? tmpdir();
	const receiptPath = join(outParentDir, `monthly-drill-receipt-${Date.now()}.json`);
	const start = Bun.spawnSync(testStackArgv("start"), { stdout: "pipe", stderr: "pipe" });
	if (start.exitCode !== 0) {
		process.stderr.write(`[monthly-drill] test-stack start failed: ${start.stderr.toString().slice(0, 500)}\n`);
		return 1;
	}
	const testUrl = parseTestPgUrl(start.stdout.toString());
	if (testUrl === null) {
		process.stderr.write("[monthly-drill] test-stack start printed no usable PG URL\n");
		Bun.spawnSync(testStackArgv("stop"), { stdout: "ignore", stderr: "ignore" });
		return 1;
	}
	try {
		const apiKey = process.env.LINEAR_API_KEY;
		const teamId = process.env.LINEAR_TEAM_ID;
		const linear =
			apiKey && teamId ? { filer: new LinearClient(apiKey) as Pick<LinearClient, "createIssue">, teamId } : null;
		const receipt = await runMonthlyDrill({
			adminUrl: withDatabase(testUrl, "postgres"),
			outParentDir,
			fixtureKey: generateFixtureKey(),
			runTag,
			receiptPath,
			linear,
		});
		process.stdout.write(`[monthly-drill] receipt: ${receiptPath} smokePass=${receipt.smokePass} sabotageDetected=${receipt.sabotageDetected}\n`);
		if (!receipt.smokePass) {
			process.stderr.write(`[monthly-drill] drill failed: ${(receipt.error ?? "unknown").slice(0, 300)}\n`);
			return 1;
		}
		const proof = await proveOffboxRestore(withDatabase(testUrl, "postgres"), outParentDir, runTag);
		if (proof !== null) process.stdout.write(`[monthly-drill] off-box restore proof: ${proof}\n`);
		return proof === "failed" ? 1 : 0;
	} finally {
		Bun.spawnSync(testStackArgv("stop"), { stdout: "ignore", stderr: "ignore" });
	}
}

if (import.meta.main) process.exit(await main());

