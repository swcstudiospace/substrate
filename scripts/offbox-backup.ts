#!/usr/bin/env bun
/**
 * Nightly encrypted off-box backup (Phase 96 Wave 2).
 *
 * Pushes the substrate index archive to the owner-named backup host over
 * batch-mode SSH and prunes it to a 7-daily + 4-weekly retention,
 * delete-older-first. Uses ONLY the existing archive path (read-only imports
 * from `packages/mcp-server/src/index-archive.ts`): archive -> tar.gz ->
 * seal -> scp -> remote sha256 check -> remote prune. Restore is the reverse
 * (fetch -> unseal -> untar -> `verify-archive` -> `restore --scratch`);
 * the per-store steps live in `docs/runbooks/backup-restore.md`.
 *
 * Destination (owner HITL 2026-11-30): `root@187.77.130.10:22` (SSH
 * batch-mode only, host key pinned via known_hosts — never
 * `StrictHostKeyChecking=no`), remote dir `/srv/backups/substrate`
 * (chosen by Wave 2; the owner corrects it if wrong). Reachability was
 * proven 2026-11-30 with `BatchMode=yes` (`PROBE_OK`, host `vps`).
 *
 * Key custody: the AES-256-GCM key is owner-held. The job reads it once at
 * runtime from the file named by `$SUBSTRATE_BACKUP_KEY_FILE` (exactly 32
 * raw bytes; owner generates with `head -c 32 /dev/urandom`). The key never
 * appears in logs, errors, units, or this repo — failures name the env var
 * or path only. This file never reads `~/.ssh` or any other owner path.
 *
 * Schedule: the units below are STAGED text only (exported constants, copied
 * into the runbook). Nothing here installs or enables them: the owner
 * copies them to `/etc/systemd/system` and runs the explicit
 * `systemctl enable --now` step from the runbook. Until then nothing runs.
 *
 * CLI: `bun scripts/offbox-backup.ts run` (the timer entry point),
 * `bun scripts/offbox-backup.ts print-units` (emit staged units).
 * Anything else refuses. All SSH uses BatchMode + no-password flags.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archiveIndex, snapshotName, verifyIndexArchive } from "../packages/mcp-server/src/index-archive.ts";
import { IndexStore } from "../packages/mcp-server/src/index-store.ts";
import { linkPlane, type Plane } from "../packages/cli/src/operations-host.ts";
import { envFlag } from "../packages/mcp-server/src/env-flag.ts";

/** Backup destination. Owner-named; the owner corrects the path if wrong. */
export const OFFBOX_USER = "root";
export const OFFBOX_HOST = "187.77.130.10";
export const OFFBOX_PORT = 22;
export const OFFBOX_REMOTE_DIR = "/srv/backups/substrate";

/** Env var naming the file that holds the 32-byte owner key. Key by name only. */
export const BACKUP_KEY_FILE_ENV = "SUBSTRATE_BACKUP_KEY_FILE";

/** Owner key paths this job must never read. Listed so a reviewer can grep. */
export const NEVER_TOUCH_OWNER_PATHS = ["~/.ssh", "/etc/substrate"] as const;

export interface OwnerKey {
	readonly material: Uint8Array;
}

/**
 * Load the owner key: the file named by `$SUBSTRATE_BACKUP_KEY_FILE` must
 * hold exactly 32 raw bytes. Errors name the env var/path, never key bytes.
 */
export function loadOwnerKey(env: Record<string, string | undefined>): OwnerKey {
	const path = env[BACKUP_KEY_FILE_ENV];
	if (path === undefined || path === "") throw new Error(`${BACKUP_KEY_FILE_ENV} is not set: refusing to back up without the owner-held key`);
	let bytes: Buffer;
	try {
		bytes = readFileSync(path);
	} catch {
		throw new Error(`${BACKUP_KEY_FILE_ENV} names an unreadable file: refusing to back up`);
	}
	if (bytes.length !== 32) throw new Error(`${BACKUP_KEY_FILE_ENV} file is not a 32-byte key: refusing to back up`);
	return { material: new Uint8Array(bytes) };
}

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * AES-256-GCM seal of one file: `<name>.enc` (`nonce|body|tag`), plaintext
 * removed. Envelope byte-layout matches `scripts/local-backup-drill.ts`
 * `sealSnapshot` so a drill envelope and a nightly blob are interchangeable.
 */
export function sealFile(plainPath: string, key: OwnerKey): string {
	const plain = readFileSync(plainPath);
	const nonce = randomBytes(NONCE_BYTES);
	const cipher = createCipheriv("aes-256-gcm", key.material, nonce);
	const body = Buffer.concat([cipher.update(plain), cipher.final()]);
	const encPath = `${plainPath}.enc`;
	writeFileSync(encPath, Buffer.concat([nonce, body, cipher.getAuthTag()]), { mode: 0o600 });
	rmSync(plainPath);
	return encPath;
}

/** Reverse of `sealFile`. Throws on a wrong key or tampered bytes. */
export function unsealFile(encPath: string, key: OwnerKey): string {
	if (!encPath.endsWith(".enc")) throw new Error("unseal refused: not a .enc path");
	const sealed = Buffer.from(readFileSync(encPath));
	const nonce = sealed.subarray(0, NONCE_BYTES);
	const tag = sealed.subarray(sealed.length - TAG_BYTES);
	const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
	const decipher = createDecipheriv("aes-256-gcm", key.material, nonce);
	decipher.setAuthTag(tag);
	const plainPath = encPath.slice(0, -".enc".length);
	writeFileSync(plainPath, Buffer.concat([decipher.update(body), decipher.final()]), { mode: 0o600 });
	rmSync(encPath);
	return plainPath;
}

export function sha256File(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Off-box blob name for a snapshot: `index-20261130T031602Z.tar.gz.enc`. */
export function blobName(snapshot: string): string {
	const base = snapshot.startsWith("index-") ? snapshot : `index-${snapshot}`;
	return `${base}.tar.gz.enc`;
}

/** The instant a blob name records (UTC ms), or NaN when it is not ours. */
export function blobTime(name: string): number {
	const match = /^index-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.tar\.gz\.enc$/.exec(name);
	if (match === null) return NaN;
	return Date.parse(
		`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`,
	);
}

function isoWeek(date: Date): string {
	const anchor = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	const day = (anchor.getUTCDay() + 6) % 7;
	anchor.setUTCDate(anchor.getUTCDate() - day + 3);
	const firstThursday = new Date(Date.UTC(anchor.getUTCFullYear(), 0, 4));
	const fday = (firstThursday.getUTCDay() + 6) % 7;
	firstThursday.setUTCDate(firstThursday.getUTCDate() - fday + 3);
	const week = 1 + Math.round((anchor.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
	return `${anchor.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export interface RetentionPlan {
	/** Blobs to keep (subset of input). */
	readonly keep: string[];
	/** Blobs to delete, oldest first — the deleter removes in this order. */
	readonly deleteOldestFirst: string[];
}

/**
 * 7-daily + 4-weekly retention over our blob names; foreign names are kept
 * (never deleted — not ours to judge). Daily: newest blob per UTC day for
 * the last 7 days. Weekly: newest blob per ISO week for up to 4 older
 * weeks. Everything else is deleted, oldest first.
 */
export function planRetention(names: string[], nowMs: number): RetentionPlan {
	const ours = names.filter((name) => !Number.isNaN(blobTime(name)));
	const foreign = names.filter((name) => Number.isNaN(blobTime(name)));
	const byTime = [...ours].sort((a, b) => blobTime(a) - blobTime(b));
	const dayMs = 24 * 3600 * 1000;
	const nowDay = new Date(nowMs);
	nowDay.setUTCHours(0, 0, 0, 0);

	// Dedupe to newest-per-UTC-day FIRST, over all history: same-day
	// losers are never candidates for either window. byTime ascends, so
	// the newest blob per day wins the bucket.
	const newestPerDayAll = new Map<string, string>();
	for (const name of byTime) {
		const day = new Date(blobTime(name));
		day.setUTCHours(0, 0, 0, 0);
		newestPerDayAll.set(day.toISOString(), name);
	}
	const dayWinners = [...newestPerDayAll.values()].sort((a, b) => blobTime(a) - blobTime(b));

	const newestPerDay = new Map<string, string>();
	for (const name of dayWinners) {
		const day = new Date(blobTime(name));
		day.setUTCHours(0, 0, 0, 0);
		const ageDays = Math.round((nowDay.getTime() - day.getTime()) / dayMs);
		if (ageDays >= 0 && ageDays < 7) newestPerDay.set(day.toISOString(), name);
	}
	const keep = new Set<string>([...newestPerDay.values(), ...foreign]);

	const weeksSeen = new Set<string>();
	for (const name of dayWinners.slice().reverse()) {
		if (weeksSeen.size >= 4) break;
		if (keep.has(name)) continue;
		const week = isoWeek(new Date(blobTime(name)));
		if (weeksSeen.has(week)) continue;
		weeksSeen.add(week);
		keep.add(name);
	}

	return {
		keep: names.filter((name) => keep.has(name)),
		deleteOldestFirst: byTime.filter((name) => !keep.has(name)),
	};
}

/** Fixed SSH flags: batch-mode, short timeout, known-hosts pinned, no passwords. */
export function sshBaseArgs(): string[] {
	return [
		"-o",
		"BatchMode=yes",
		"-o",
		"ConnectTimeout=10",
		"-o",
		"ConnectionAttempts=1",
		"-o",
		"PasswordAuthentication=no",
		"-o",
		"KbdInteractiveAuthentication=no",
		"-o",
		"StrictHostKeyChecking=yes",
		"-p",
		String(OFFBOX_PORT),
	];
}

export function sshTarget(): string {
	return `${OFFBOX_USER}@${OFFBOX_HOST}`;
}

/** `scp` argv putting a local blob into the remote backup dir. */
export function scpPutArgs(localPath: string): string[] {
	return ["-P", String(OFFBOX_PORT), ...sshBaseArgs().filter((a) => !a.startsWith("-p") && a !== String(OFFBOX_PORT)), localPath, `${sshTarget()}:${OFFBOX_REMOTE_DIR}/`];
}

export interface NightlyOptions {
	readonly source: IndexStore;
	readonly workParentDir: string;
	readonly key: OwnerKey;
	/** Spawn hook so tests never touch the network. Defaults to Bun.spawnSync. */
	readonly spawn?: (argv: string[]) => { exitCode: number; stdout: string; stderr: string };
	readonly nowMs?: number;
}

export interface NightlyResult {
	readonly snapshot: string;
	readonly blob: string;
	readonly sha256: string;
	readonly pruned: string[];
	readonly sizeBytes: number;
	readonly tables: { table: string; rows: number }[];
}

function defaultSpawn(argv: string[]): { exitCode: number; stdout: string; stderr: string } {
	const out = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe" });
	return {
		exitCode: out.exitCode ?? -1,
		stdout: out.stdout.toString(),
		stderr: out.stderr.toString(),
	};
}

function remoteRun(spawn: (argv: string[]) => { exitCode: number; stdout: string; stderr: string }, remoteCmd: string): string {
	const res = spawn(["ssh", ...sshBaseArgs(), sshTarget(), remoteCmd]);
	if (res.exitCode !== 0) throw new Error(`remote command failed: ${remoteCmd} :: ${res.stderr.trim().slice(0, 200)}`);
	return res.stdout;
}

/**
 * One nightly run: archive -> tar.gz -> seal (owner key) -> scp ->
 * remote sha256 check -> remote prune (delete-older-first) -> local cleanup.
 * Throws (and keeps the local work dir for forensics) on any mismatch.
 */
export async function runNightly(options: NightlyOptions): Promise<NightlyResult> {
	const spawn = options.spawn ?? defaultSpawn;
	const nowMs = options.nowMs ?? Date.now();
	const workDir = mkdtempSync(join(options.workParentDir, "offbox-"));
	const manifest = await archiveIndex(options.source, { outDir: workDir, allowRootfs: true, minFreeGb: 0, cwd: workDir });
	verifyIndexArchive(join(workDir, manifest.snapshot));
	const tarPath = join(workDir, `${manifest.snapshot}.tar.gz`);
	const tar = spawn(["tar", "-czf", tarPath, "-C", workDir, manifest.snapshot]);
	if (tar.exitCode !== 0) throw new Error(`tar failed: ${tar.stderr.trim().slice(0, 200)}`);
	const encPath = sealFile(tarPath, options.key);
	const sha = sha256File(encPath);
	const sizeBytes = statSync(encPath).size;
	const tables = Object.entries(manifest.tables).map(([table, { rows }]) => ({ table, rows }));
	const blob = blobName(manifest.snapshot);

	remoteRun(spawn, `mkdir -p '${OFFBOX_REMOTE_DIR}' && chmod 700 '${OFFBOX_REMOTE_DIR}'`);
	const put = spawn(["scp", ...scpPutArgs(encPath)]);
	if (put.exitCode !== 0) throw new Error(`scp failed: ${put.stderr.trim().slice(0, 200)}`);
	const remoteSha = remoteRun(spawn, `sha256sum '${OFFBOX_REMOTE_DIR}/${blob}'`).split(/\s+/)[0];
	if (remoteSha !== sha) throw new Error("remote sha256 mismatch after scp: refusing to treat the blob as backed up");

	const listing = remoteRun(spawn, `ls -1 '${OFFBOX_REMOTE_DIR}'`).split("\n").map((s) => s.trim()).filter((s) => s !== "");
	const plan = planRetention(listing, nowMs);
	for (const victim of plan.deleteOldestFirst) {
		remoteRun(spawn, `rm -f '${OFFBOX_REMOTE_DIR}/${victim}'`);
	}
	rmSync(workDir, { recursive: true, force: true });
	return { snapshot: manifest.snapshot, blob, sha256: sha, pruned: plan.deleteOldestFirst, sizeBytes, tables };
}

/** CF-OPERATIONS-12: the new generation, then what the backup host now holds, by digest. Only with the data plane on. */
export async function reportGeneration(result: NightlyResult, env: Record<string, string | undefined> = process.env, spawn: NonNullable<NightlyOptions["spawn"]> = defaultSpawn, plane: Plane = linkPlane(env)): Promise<void> {
	if (!envFlag(env.SUBSTRATE_DATAPLANE)) return;
	const { blob, sha256, sizeBytes, tables, pruned } = result;
	await plane.act("CF-OPERATIONS-12", "create", null, { remoteHost: OFFBOX_HOST, blob, sha256, sizeBytes, tables, snapshotTakenAt: new Date(blobTime(blob)).toISOString() });
	const entries = remoteRun(spawn, `cd '${OFFBOX_REMOTE_DIR}' && sha256sum -- *`)
		.split("\n")
		.flatMap((line) => {
			const [digest, name] = line.trim().split(/\s+/);
			return digest === undefined || name === undefined || Number.isNaN(blobTime(name)) ? [] : [{ blob: name, sha256: digest }];
		});
	await plane.report("operations.backup.listing", { remoteHost: OFFBOX_HOST, entries: entries.slice(-500), pruned: pruned.slice(-500) });
}

/** Staged systemd service (text only — the owner installs it; see runbook). */
export const OFFBOX_SERVICE_TEXT = `[Unit]
Description=Agent Substrate nightly encrypted off-box backup (index archive sealed with the owner key, scp to ${OFFBOX_HOST})
Documentation=https://github.com/swcstudiospace/agent-substrate
After=network-online.target substrate-index-archive.service
Wants=network-online.target
ConditionPathExists=/opt/agent-substrate/current/scripts/offbox-backup.ts

[Service]
Type=oneshot
Slice=substrate.slice
MemoryMax=512M
UMask=0077
TimeoutStartSec=1800
# Owner-installed drop-in (substrate-offbox-backup.service.d/10-environment.conf)
# provides SUBSTRATE_BACKUP_KEY_FILE (the 32-byte owner key file) and
# SUBSTRATE_PG_URL. This unit is installed DISABLED; the owner enables it
# explicitly per docs/runbooks/backup-restore.md after the key and the
# remote dir exist. Nothing in this repo enables it.
WorkingDirectory=/opt/agent-substrate/current
ExecStart=/root/.local/share/reflex/bun/bin/bun scripts/offbox-backup.ts run
StateDirectory=substrate
StateDirectoryMode=0700
StandardOutput=journal
StandardError=journal
SyslogIdentifier=substrate-offbox-backup
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=false
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
`;

/** Staged systemd timer (text only — installed disabled; owner enables). */
export const OFFBOX_TIMER_TEXT = `[Unit]
Description=Nightly encrypted off-box backup (substrate-offbox-backup.service)
Documentation=https://github.com/swcstudiospace/agent-substrate

[Timer]
# Once a day at 04:15 UTC: after the 03:45 index archive and the 03:30 ledger
# archive, so the off-box copy always ships a finished local snapshot.
OnCalendar=*-*-* 04:15:00 UTC
Persistent=true
Unit=substrate-offbox-backup.service

[Install]
WantedBy=timers.target
`;

if (import.meta.main) {
	const [verb] = process.argv.slice(2);
	if (verb === "print-units") {
		writeFileSync("/dev/stdout", `### substrate-offbox-backup.service\n${OFFBOX_SERVICE_TEXT}\n### substrate-offbox-backup.timer\n${OFFBOX_TIMER_TEXT}`);
	} else if (verb === "run") {
		const pgUrl = process.env.SUBSTRATE_PG_URL;
		if (pgUrl === undefined || pgUrl === "") {
			console.error("SUBSTRATE_PG_URL is not set: refusing to back up an unknown source");
			process.exit(2);
		}
		const key = loadOwnerKey(process.env);
		const store = new IndexStore(pgUrl);
		try {
			const result = await runNightly({ source: store, workParentDir: "/var/lib/substrate", key });
			console.log(`backed up ${result.blob} sha256=${result.sha256} pruned=${result.pruned.length}`);
			// The backup stands whether or not it could be reported.
			await reportGeneration(result).catch((cause: unknown) => console.error(`the backup was not reported: ${cause instanceof Error ? cause.message : String(cause)}`));
		} finally {
			await store.close().catch(() => undefined);
		}
	} else {
		console.error("usage: offbox-backup.ts run|print-units");
		process.exit(2);
	}
}

export { snapshotName };
