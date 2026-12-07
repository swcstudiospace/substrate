#!/usr/bin/env bun
/**
 * Local backup-drill mechanics for Phase 96 Wave 1 (U2).
 *
 * Uses ONLY the existing substrate index archive path (read-only imports from
 * `packages/mcp-server/src/index-archive.ts`): archive -> verify -> sabotage a
 * scratch copy -> restore --scratch -> smoke test. Nothing here touches
 * production: the source and the scratch databases are loopback-only, the
 * archive lands in a temp dir (never `/mnt/index-archive`), and the prod-URL
 * refusal is proven by calling the same `refusedScratchUrl` the runner uses.
 *
 * Encryption is a TEST-ONLY envelope for the drill: `generateFixtureKey`
 * makes an in-memory AES-256-GCM key tagged TEST-ONLY, `sealSnapshot` /
 * `unsealSnapshot` round-trip a staging copy through it, and the key material
 * is never written to disk and never read from an owner key path. Wave 2
 * replaces the `fixtureKey` argument with the owner-held key on the
 * destination host (see `docs/backup-drill-timings.md`); the plug-in point is
 * the `key` parameter of `sealSnapshot` / `unsealSnapshot`.
 *
 * Run by `scripts/local-backup-drill.test.ts` (full cycle, twice green).
 * No CLI: the test is the runner, so there is no stray entry point to secure.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { INDEX_ARCHIVE_MOUNT, refuseIndexDrillOutDir, refuseIndexDrillSource } from "./rehearsal.ts";

/** Marker carried with every drill key: this key must never protect real data. */
export const TEST_ONLY_KEY_NOTE =
	"TEST-ONLY fixture key for the local drill: generated in-test, kept in memory, never written to disk. Wave 2 replaces it with the owner-held key.";

/** Owner key paths this drill must never read. Listed so a reviewer can grep. */
export const NEVER_TOUCH_OWNER_PATHS = ["~/.ssh", "/etc/substrate", "$SUBSTRATE_BACKUP_KEY_FILE"] as const;

export interface FixtureKey {
	readonly material: Uint8Array;
	readonly note: typeof TEST_ONLY_KEY_NOTE;
}

/** A fresh 256-bit fixture key. In-memory only; the caller never persists it. */
export function generateFixtureKey(): FixtureKey {
	return { material: randomBytes(32), note: TEST_ONLY_KEY_NOTE };
}

/** Drill files the envelope seals: every table dump plus the manifest. */
function sealableFiles(): string[] {
	return [...ARCHIVE_TABLES.map((spec) => `${spec.name}.ndjson`), "manifest.json"];
}

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM seal of one staging copy: plaintext files become `<name>.enc` and are removed. */
export function sealSnapshot(snapshotDir: string, key: FixtureKey): string[] {
	const sealed: string[] = [];
	for (const file of sealableFiles()) {
		const plain = readFileSync(join(snapshotDir, file));
		const nonce = randomBytes(NONCE_BYTES);
		const cipher = createCipheriv("aes-256-gcm", key.material, nonce);
		const body = Buffer.concat([cipher.update(plain), cipher.final()]);
		writeFileSync(join(snapshotDir, `${file}.enc`), Buffer.concat([nonce, body, cipher.getAuthTag()]));
		rmSync(join(snapshotDir, file));
		sealed.push(`${file}.enc`);
	}
	return sealed;
}

/** Reverse of `sealSnapshot`: `.enc` files become plaintext again. Throws on a wrong key or tampered bytes. */
export function unsealSnapshot(snapshotDir: string, key: FixtureKey): string[] {
	const restored: string[] = [];
	for (const file of sealableFiles()) {
		const sealed = Buffer.from(readFileSync(join(snapshotDir, `${file}.enc`)));
		const nonce = sealed.subarray(0, NONCE_BYTES);
		const tag = sealed.subarray(sealed.length - TAG_BYTES);
		const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
		const decipher = createDecipheriv("aes-256-gcm", key.material, nonce);
		decipher.setAuthTag(tag);
		writeFileSync(join(snapshotDir, file), Buffer.concat([decipher.update(body), decipher.final()]));
		rmSync(join(snapshotDir, `${file}.enc`));
		restored.push(file);
	}
	return restored;
}


export interface DrillStepTiming {
	readonly step: string;
	readonly ms: number;
}

export interface DrillResult {
	readonly tag: string;
	readonly snapshot: string;
	readonly ok: boolean;
	readonly timings: DrillStepTiming[];
	readonly tables: Array<{ table: string; rows: number }>;
	readonly refusal: { sameDb: string; unsetProd: string };
}

export interface DrillOptions {
	/** Loopback Postgres URL of the admin `postgres` database (carries a fake password so refusal redaction is proven). */
	readonly adminUrl: string;
	/** Parent temp dir for the archive output. Never the prod mount. */
	readonly outParentDir: string;
	readonly fixtureKey: FixtureKey;
	readonly runTag: string;
}

const SAFE_DB = /^[a-z_][a-z0-9_]{0,62}$/;

function withDatabase(url: string, database: string): string {
	const parsed = new URL(url);
	parsed.pathname = `/${database}`;
	return parsed.toString();
}

function sha256File(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function timed<T>(timings: DrillStepTiming[], step: string, work: () => Promise<T>): Promise<T>;
function timed<T>(timings: DrillStepTiming[], step: string, work: () => T): T;
function timed<T>(timings: DrillStepTiming[], step: string, work: () => T | Promise<T>): T | Promise<T> {
	const start = Date.now();
	const out = work();
	if (out instanceof Promise) {
		return (out as Promise<T>).then((value) => {
			timings.push({ step, ms: Date.now() - start });
			return value;
		});
	}
	timings.push({ step, ms: Date.now() - start });
	return out as T;
}

/**
 * One full drill cycle: seed -> archive -> seal/unseal -> verify -> sabotage a
 * staging copy -> prod-refusal proof -> restore --scratch -> smoke test ->
 * scratch row-loss + re-restore. Every database named here is loopback-only;
 * anything else throws before a connection exists.
 */
export async function runLocalDrill(options: DrillOptions): Promise<DrillResult> {
	const timings: DrillStepTiming[] = [];
	const sourceRefused = refuseIndexDrillSource(options.adminUrl);
	if (sourceRefused !== null) throw new Error(sourceRefused);
	const sourceTarget = normalizePgUrl(options.adminUrl);
	if (sourceTarget === null || sourceTarget.host !== "loopback") throw new Error("drill source is not a loopback postgres URL");

	const srcDb = `drill_src_${options.runTag}`.toLowerCase();
	const scratchDb = `drill_scratch_${options.runTag}`.toLowerCase();
	if (!SAFE_DB.test(srcDb) || !SAFE_DB.test(scratchDb)) throw new Error("drill database names are not safe identifiers");
	const sourceUrl = withDatabase(options.adminUrl, srcDb);
	const scratchUrl = withDatabase(options.adminUrl, scratchDb);

	const admin = new SQL(options.adminUrl);
	let sourceStore: IndexStore | null = null;
	try {
		const outDir = timed(timings, "prepare/out-dir", () => {
			const dir = mkdtempSync(join(options.outParentDir, "local-drill-"));
			const refusedOut = refuseIndexDrillOutDir(dir);
			if (refusedOut !== null) throw new Error(refusedOut);
			if (dir === INDEX_ARCHIVE_MOUNT || dir.startsWith(`${INDEX_ARCHIVE_MOUNT}/`)) throw new Error("drill archive dir resolved onto the prod mount");
			return dir;
		});

		await timed(timings, "prepare/source-db", async () => {
			await admin.unsafe(`create database "${srcDb}"`);
		});
		sourceStore = new IndexStore(sourceUrl);
		const store: IndexStore = sourceStore;
		await timed(timings, "seed/record-drill-fact", () => store.migrate().then(() => store.recordDrillFact(options.runTag, options.runTag)));

		const manifest = await timed(timings, "archive", () => {
			const workDir = mkdtempSync(join(options.outParentDir, "local-drill-work-"));
			try {
				return archiveIndex(store, { outDir, allowRootfs: true, minFreeGb: 0, cwd: workDir });
			} finally {
				rmSync(workDir, { recursive: true, force: true });
			}
		});
		const snapshotDir = join(outDir, manifest.snapshot);

		await timed(timings, "seal/unseal-fixture-key", () => {
			const staging = join(outDir, "staging-sealed");
			mkdirSync(staging);
			for (const file of sealableFiles()) cpSync(join(snapshotDir, file), join(staging, file));
			const before = sha256File(join(staging, "manifest.json"));
			sealSnapshot(staging, options.fixtureKey);
			if (existsSync(join(staging, "manifest.json"))) throw new Error("seal left plaintext behind");
			unsealSnapshot(staging, options.fixtureKey);
			if (sha256File(join(staging, "manifest.json")) !== before) throw new Error("unseal did not reproduce the sealed bytes");
			const staged = verifyIndexArchive(staging);
			if (!staged.ok) throw new Error("sealed-then-unsealed copy did not verify");
			rmSync(staging, { recursive: true, force: true });
		});

		const verified = timed(timings, "verify", () => verifyIndexArchive(snapshotDir));
		if (!verified.ok) throw new Error(`pristine archive did not verify: ${verified.mismatches.map((m) => m.kind).join(",")}`);

		timed(timings, "sabotage/staging-copy", () => {
			const staging = join(outDir, "staging-sabotaged");
			mkdirSync(staging);
			for (const file of sealableFiles()) cpSync(join(snapshotDir, file), join(staging, file));
			const victim = join(staging, "memory_entries.ndjson");
			const lines = readFileSync(victim, "utf8").split("\n").filter((line) => line !== "");
			if (lines.length === 0) throw new Error("nothing to sabotage: memory_entries.ndjson is empty");
			writeFileSync(victim, `${lines.slice(0, -1).join("\n")}\n`);
			const sabotaged = verifyIndexArchive(staging);
			if (sabotaged.ok) throw new Error("sabotaged staging copy still verifies: tamper-evidence failed");
			rmSync(staging, { recursive: true, force: true });
		});

		const refusal = timed(timings, "guard/prod-refusal-proof", () => {
			const sameDb = refusedScratchUrl(sourceUrl, sourceUrl);
			if (sameDb === null) throw new Error("restore into the source database was NOT refused");
			const unsetProd = refusedScratchUrl(scratchUrl, undefined);
			if (unsetProd === null) throw new Error("restore with no production URL was NOT refused");
			for (const message of [sameDb, unsetProd]) {
				if (message.includes("drill-fake-pw")) throw new Error("refusal message leaks the password");
			}
			return { sameDb, unsetProd };
		});

		const restoreOnce = async (label: string) => {
			await admin.unsafe(`drop database if exists "${scratchDb}" with (force)`);
			await admin.unsafe(`create database "${scratchDb}"`);
			const target = new IndexStore(scratchUrl);
			try {
				return await timed(timings, label, () => restoreIndexArchive(target, { dir: snapshotDir }));
			} finally {
				await target.close().catch(() => undefined);
			}
		};

		const restored = await restoreOnce("restore/scratch");
		if (!restored.results.every((result) => result.ok)) throw new Error("scratch restore did not reproduce the archive");

		await timed(timings, "smoke/counts-and-known-query", async () => {
			const check = new IndexStore(scratchUrl);
			try {
				const body = await check.readMemoryText(options.runTag);
				if (body !== options.runTag) throw new Error("known drill row did not read back from scratch");
			} finally {
				await check.close().catch(() => undefined);
			}
		});

		await timed(timings, "sabotage/scratch-row-loss-and-recovery", async () => {
			const scratchTarget = normalizePgUrl(scratchUrl);
			if (scratchTarget === null || scratchTarget.host !== "loopback") throw new Error("scratch sabotage refused: not loopback");
			if (refusedScratchUrl(scratchUrl, sourceUrl) !== null) throw new Error("scratch sabotage refused: looks like production");
			const memoryEntriesTable = ARCHIVE_TABLES.find((spec) => spec.name === "memory_entries")?.name;
			if (memoryEntriesTable === undefined) throw new Error("memory_entries is not an archived table");
			const raw = new SQL(scratchUrl);
			try {
				await raw.unsafe(`delete from ${memoryEntriesTable} where id = $1`, [options.runTag]);
			} finally {
				await raw.end().catch(() => undefined);
			}
			const loser = new IndexStore(scratchUrl);
			try {
				if ((await loser.readMemoryText(options.runTag)) !== null) throw new Error("scratch sabotage did not delete the drill row");
			} finally {
				await loser.close().catch(() => undefined);
			}
			const recovered = await restoreOnce("restore/scratch-after-loss");
			if (!recovered.results.every((result) => result.ok)) throw new Error("re-restore after row loss did not reproduce the archive");
			const proof = new IndexStore(scratchUrl);
			try {
				if ((await proof.readMemoryText(options.runTag)) !== options.runTag) throw new Error("drill row did not come back after re-restore");
			} finally {
				await proof.close().catch(() => undefined);
			}
		});

		await admin.unsafe(`drop database if exists "${scratchDb}" with (force)`);
		await admin.unsafe(`drop database if exists "${srcDb}" with (force)`);
		rmSync(outDir, { recursive: true, force: true });

		return {
			tag: options.runTag,
			snapshot: manifest.snapshot,
			ok: true,
			timings,
			tables: restored.results.map((result) => ({ table: result.table, rows: result.restoredRows })),
			refusal,
		};
	} finally {
		await sourceStore?.close().catch(() => undefined);
		await admin.end().catch(() => undefined);
	}
}

/** Render `docs/backup-drill-timings.md` from measured runs. Numbers are measured, never invented. */
export function renderTimingsMarkdown(runs: DrillResult[], meta: { whenIso: string; pg: string; archivePath: string }): string {
	const stepOrder = runs[0]?.timings.map((timing) => timing.step) ?? [];
	const total = (run: DrillResult): number => run.timings.reduce((sum, timing) => sum + timing.ms, 0);
	const lines: string[] = [
		"# Backup drill timings (local, scratch only)",
		"",
		`Measured ${meta.whenIso} on loopback Postgres (${meta.pg}). Archive path: ${meta.archivePath}.`,
		"Source and scratch databases were throwaway names on the scratch server; the prod mount",
		"`/mnt/index-archive` was never read or written. Full cycle ran green twice (D-D3: the drill RUNS).",
		"",
		"## Per-step timings (ms)",
		"",
		`| step | run 1 | run 2 |`,
		"| --- | --- | --- |",
	];
	for (const step of stepOrder) {
		const cells = runs.map((run) => String(run.timings.find((timing) => timing.step === step)?.ms ?? "?"));
		lines.push(`| ${step} | ${cells.join(" | ")} |`);
	}
	lines.push(`| total | ${runs.map((run) => String(total(run))).join(" | ")} |`);
	lines.push(
		"",
		"## Restored row counts (run 2)",
		"",
		"| table | rows |",
		"| --- | --- |",
		...(runs[1]?.tables ?? runs[0]?.tables ?? []).map((row) => `| ${row.table} | ${row.rows} |`),
		"",
		"## Proofs",
		"",
		"- Prod-URL refusal fires before any connection: restoring into the source database is refused",
		`  (\`${runs[0]?.refusal.sameDb}\`), and restoring with no production URL set is refused`,
		`  (\`${runs[0]?.refusal.unsetProd}\`). Refusal messages carry host:port/database only, never the password.`,
		"- Sabotage evidence: a staging copy with one `memory_entries` row deleted fails `verify-archive`",
		"  (rowcount/hash mismatch); the pristine snapshot still verifies. A drill row deleted from the",
		"  scratch database reads back null until a second restore brings it back.",
		"- Smoke test: every restored table count equals its manifest count and the known drill row",
		"  (`readMemoryText(tag) === tag`) reads back.",
		"",
		"## Encryption (TEST-ONLY fixture key)",
		"",
		"- The drill seals a staging copy with AES-256-GCM under `generateFixtureKey()` (in-memory,",
		"  never written to disk, never read from an owner key path). Seal leaves no plaintext behind;",
		"  unseal reproduces byte-identical files and the copy verifies.",
		"- Wave 2 plug-in: pass the owner-held key as the `key` parameter of `sealSnapshot` /",
		"  `unsealSnapshot` on the destination host. The owner names the env/file the key comes from;",
		"  this repo never holds it. Never-touch paths: `~/.ssh`, `/etc/substrate`, `$SUBSTRATE_BACKUP_KEY_FILE`.",
		"",
		`Snapshots in these runs: ${runs.map((run) => run.snapshot).join(", ")}.`,
		"",
	);
	return `${lines.join("\n")}`;
}
