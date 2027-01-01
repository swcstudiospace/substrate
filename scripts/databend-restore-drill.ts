#!/usr/bin/env bun
/**
 * Databend restore drill (W3): prove the newest nightly warehouse backup actually
 * restores. Finds the newest `databend-*.tar.gz` under the backup directory
 * (`SUBSTRATE_DATABEND_BACKUP_DIR`, default `/var/lib/substrate/databend-backup` — the
 * directory substrate-databend-backup.service writes), extracts it into a throwaway
 * docker volume with the pinned Databend image itself (`tar` is confirmed present in
 * that image; `--entrypoint sh` is required because the image entrypoint starts the
 * server and ignores plain `sh -c` arguments — the substrate-databend-backup.service
 * lesson), starts a scratch container `databend-drill` on loopback
 * `127.0.0.1:18099->8000` with root and an empty password on the scratch only, then
 * counts rows per `wh_*` table on the scratch and on the live warehouse
 * (`DATABEND_URL`, read by name; its password is never passed to the scratch, never
 * printed and never placed in an argv). Prints one JSON object
 * `{backup, drillCounts, liveCounts, match}`: `match` is true exactly when every
 * table present in both counts equal rows (and at least one table was compared).
 * The drill container and volume are removed afterwards unless `--keep`; a
 * pre-existing `databend-drill` container or `databend-drill-data` volume refuses
 * the run unless `--force` (a refused run tears down nothing it did not create).
 * Every docker and HTTP call is bounded. Evidence, not a migration path: the
 * warehouse is derived, so rebuild from the authoritative stores stays the
 * recovery of record and this drill only proves the tarball is restorable.
 *
 * Usage: bun scripts/databend-restore-drill.ts [--force] [--keep] [--backup-dir <path>]
 */
import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { followDatabendPages } from "../packages/mcp-server/src/planes/databend.ts";
import { redact } from "../packages/mcp-server/src/redact.ts";
import { databendConfigFromEnv, type DatabendConfig } from "./databend-sync.ts";

/** The pinned warehouse image, the same digest substrate-prod-databend.service runs. */
export const PINNED_IMAGE = "datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8";
/** Default backup directory; `SUBSTRATE_DATABEND_BACKUP_DIR` overrides it by name. */
export const DEFAULT_BACKUP_DIR = "/var/lib/substrate/databend-backup";
export const DRILL_CONTAINER = "databend-drill";
export const DRILL_VOLUME = "databend-drill-data";
/** Loopback host port the scratch HTTP query API answers on (container 8000). */
export const DRILL_PORT = 18099;
export const DRILL_BASE_URL = `http://127.0.0.1:${DRILL_PORT}`;
/** Bounded ceiling for one docker call; the tarball extract gets its own larger bound. */
export const DOCKER_TIMEOUT_MS = 120_000;
export const EXTRACT_TIMEOUT_MS = 600_000;
/** Bounded ceiling for the scratch readiness poll, start to first answered query. */
export const READY_TIMEOUT_MS = 180_000;
export const READY_POLL_MS = 2_000;

/**
 * The warehouse tables the drill counts, in the DDL order buildSchemaSql declares
 * (the full table set, including wh_anda_settlements and wh_hindsight_bank_stats,
 * which the plane's coverage list does not carry, and wh_cache_snapshot). A table a
 * backup predates simply does not answer on the scratch and drops out of the compare.
 */
export const WAREHOUSE_TABLES = [
	"wh_events",
	"wh_memory",
	"wh_graph_nodes",
	"wh_resources",
	"wh_docs",
	"wh_anchors",
	"wh_sync_runs",
	"wh_graph_edges",
	"wh_graph_steps",
	"wh_phase_state",
	"wh_anda_decisions",
	"wh_anda_recall_runs",
	"wh_anda_formation",
	"wh_anda_settlements",
	"wh_hindsight_bank_stats",
	"wh_cache_snapshot",
] as const;

/** The backup archive naming the backup unit writes: `databend-<stamp>.tar.gz`, no path separators. */
const BACKUP_NAME = /^databend-[A-Za-z0-9._-]+\.tar\.gz$/;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** One backup-directory entry the picker ranks: a basename and its mtime. */
export interface BackupEntry {
	name: string;
	mtimeMs: number;
}

/**
 * The newest backup archive among `entries`, or null when none matches the naming
 * the backup unit writes. Newest by mtime; a tie breaks on the greater name so the
 * pick is deterministic from the listing alone. Pure.
 */
export function pickNewestBackup(entries: readonly BackupEntry[]): string | null {
	let best: BackupEntry | null = null;
	for (const entry of entries) {
		if (!BACKUP_NAME.test(entry.name)) continue;
		if (best === null || entry.mtimeMs > best.mtimeMs || (entry.mtimeMs === best.mtimeMs && entry.name > best.name)) best = entry;
	}
	return best?.name ?? null;
}

/** A count cell as a non-negative integer, or null: Databend answers BIGINT as a number or a numeric string. Pure. */
export function countCell(cell: unknown): number | null {
	const value = typeof cell === "number" ? cell : typeof cell === "string" && cell.trim() !== "" ? Number(cell) : null;
	return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

/**
 * A Databend wire body as rows keyed by schema column name, or null when the reply
 * is not a Succeeded query answer with schema and data arrays. Mirrors the sync
 * script's wire reading. Pure.
 */
export function parseWireRows(body: unknown): Array<Record<string, unknown>> | null {
	const record = recordOf(body);
	if (record === null || record.state !== "Succeeded") return null;
	if (record.error !== null && record.error !== undefined) return null;
	const schema = Array.isArray(record.schema) ? record.schema : null;
	const data = Array.isArray(record.data) ? record.data : null;
	if (schema === null || data === null) return null;
	const columns = schema.map((column) => recordOf(column)?.name).filter((name): name is string => typeof name === "string");
	return data.map((cells) => {
		const row: Record<string, unknown> = {};
		const values: ReadonlyArray<unknown> = Array.isArray(cells) ? cells : [];
		columns.forEach((name, index) => {
			row[name] = values[index];
		});
		return row;
	});
}

/** The row count in a `SELECT count(*) AS c` answer's rows, or null when no usable count answered. Pure. */
export function countFromRows(rows: ReadonlyArray<Record<string, unknown>> | null): number | null {
	if (rows === null || rows.length === 0) return null;
	return countCell(rows[0]?.c);
}

/** The per-table row-count statement; both names must be bare identifiers, so nothing reaches SQL unvalidated. Pure. */
export function buildCountSql(database: string, table: string): string {
	if (!IDENTIFIER.test(database)) throw new Error(`invalid warehouse database identifier: ${JSON.stringify(database)}`);
	if (!IDENTIFIER.test(table)) throw new Error(`invalid warehouse table identifier: ${JSON.stringify(table)}`);
	return `SELECT count(*) AS c FROM ${database}.${table}`;
}

/**
 * Compare drill and live counts over the tables present in both. `match` needs at
 * least one compared table and no disagreements: a drill that compared nothing
 * proved nothing. Pure.
 */
export function compareCounts(
	drillCounts: Readonly<Record<string, number>>,
	liveCounts: Readonly<Record<string, number>>,
): { compared: string[]; mismatches: string[]; match: boolean } {
	const compared: string[] = [];
	const mismatches: string[] = [];
	for (const table of WAREHOUSE_TABLES) {
		if (!(table in drillCounts) || !(table in liveCounts)) continue;
		compared.push(table);
		if (drillCounts[table] !== liveCounts[table]) mismatches.push(table);
	}
	return { compared, mismatches, match: compared.length > 0 && mismatches.length === 0 };
}

/** The drill's switches. */
export interface DrillOptions {
	force: boolean;
	keep: boolean;
	backupDir: string | null;
}

/** `--force`, `--keep`, `--backup-dir <path>` (or `=`), all other arguments are a usage error. Pure. */
export function parseDrillArgs(argv: readonly string[]): DrillOptions | { error: string } {
	const options: DrillOptions = { force: false, keep: false, backupDir: null };
	for (let i = 0; i !== argv.length; i++) {
		const arg = argv[i] as string;
		if (arg === "--force") options.force = true;
		else if (arg === "--keep") options.keep = true;
		else if (arg === "--backup-dir" || arg.startsWith("--backup-dir=")) {
			const value = arg === "--backup-dir" ? argv[++i] : arg.slice("--backup-dir=".length);
			if (value === undefined || value === "" || value.startsWith("--")) return { error: "--backup-dir needs a path; usage: databend-restore-drill [--force] [--keep] [--backup-dir <path>]" };
			options.backupDir = value;
		} else return { error: `unknown argument ${arg}; usage: databend-restore-drill [--force] [--keep] [--backup-dir <path>]` };
	}
	return options;
}

/** The backup directory for one run: the flag wins, then the env var by name, then the default. Pure. */
export function backupDirFor(options: DrillOptions, env: Record<string, string | undefined>): string {
	const fromEnv = env.SUBSTRATE_DATABEND_BACKUP_DIR?.trim();
	return options.backupDir ?? (fromEnv ? fromEnv : DEFAULT_BACKUP_DIR);
}

/** One docker invocation's settled outcome. */
export interface ExecResult {
	status: number | null;
	stdout: string;
	stderr: string;
}

/** The exec shape the drill needs: argv in, settled outcome out, bounded. Injectable for tests. */
export type ExecFn = (args: readonly string[], timeoutMs: number) => Promise<ExecResult>;

/** The fetch shape a Databend query needs. Injectable for tests. */
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Everything one drill run injects: docker, HTTP, the backup listing and the clock. */
export interface DrillDeps {
	execFn?: ExecFn;
	fetchFn?: FetchFn;
	listBackups?: (dir: string) => Promise<BackupEntry[]>;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
	readyTimeoutMs?: number;
}

/** The one JSON object a drill run prints. `error` names the closed failure stage when the drill could not complete. */
export interface DrillReport {
	backup: string | null;
	drillCounts: Record<string, number>;
	liveCounts: Record<string, number>;
	match: boolean;
	error?: string;
}

const defaultExec: ExecFn = async (args, timeoutMs) => {
	const result = spawnSync("docker", [...args], { encoding: "utf8", timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 });
	return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

async function defaultListBackups(dir: string): Promise<BackupEntry[]> {
	return readdirSync(dir)
		.map((name) => ({ name, mtimeMs: statSync(join(dir, name)).mtimeMs }))
		.filter((entry) => BACKUP_NAME.test(entry.name));
}

/** One bounded Databend query's rows, or null on any failure. Error detail never leaves this function. */
async function queryCount(fetchFn: FetchFn, config: DatabendConfig, sql: string): Promise<number | null> {
	const authorization = `Basic ${Buffer.from(`${config.user}:${config.password}`).toString("base64")}`;
	const signal = AbortSignal.timeout(config.timeoutMs);
	let parsed: unknown;
	try {
		const response = await fetchFn(`${config.url}/v1/query/`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization },
			body: JSON.stringify({ sql }),
			signal,
		});
		if (!response.ok) return null;
		parsed = await followDatabendPages(JSON.parse(await response.text()), async (path) => {
			const page = await fetchFn(`${config.url}${path}`, { headers: { authorization }, signal });
			if (!page.ok) throw new Error(`databend page http ${page.status}`);
			return page.json();
		});
	} catch {
		return null;
	}
	return countFromRows(parseWireRows(parsed));
}

/** Per-table counts against one warehouse: a table that does not answer is absent from the map, never invented. */
async function countTables(fetchFn: FetchFn, config: DatabendConfig): Promise<Record<string, number>> {
	const counts: Record<string, number> = {};
	for (const table of WAREHOUSE_TABLES) {
		const count = await queryCount(fetchFn, config, buildCountSql(config.database, table));
		if (count !== null) counts[table] = count;
	}
	return counts;
}

/** Poll the scratch until `SELECT 1` answers or the readiness bound passes. */
async function waitReady(fetchFn: FetchFn, config: DatabendConfig, deps: DrillDeps): Promise<boolean> {
	const now = deps.now ?? (() => Date.now());
	const sleep = deps.sleep ?? ((ms: number) => { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, ms); return promise; });
	const deadline = now() + (deps.readyTimeoutMs ?? READY_TIMEOUT_MS);
	for (;;) {
		if ((await queryCount(fetchFn, config, "SELECT 1 AS c")) !== null) return true;
		if (now() >= deadline) return false;
		await sleep(READY_POLL_MS);
	}
}

/**
 * Run one restore drill to its report. Never throws: every failure stage lands in
 * the report's closed `error` phrase with `match: false`, and anything this run
 * created is torn down unless `--keep` (a refused pre-existing container/volume is
 * never touched).
 */
export async function runDrill(options: DrillOptions, env: Record<string, string | undefined> = process.env, deps: DrillDeps = {}): Promise<DrillReport> {
	const exec = deps.execFn ?? defaultExec;
	const fetchFn: FetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
	const listBackups = deps.listBackups ?? defaultListBackups;
	const empty: DrillReport = { backup: null, drillCounts: {}, liveCounts: {}, match: false };
	let created = false;
	const teardown = async (): Promise<void> => {
		if (options.keep || !created) return;
		await exec(["rm", "-f", DRILL_CONTAINER], DOCKER_TIMEOUT_MS).catch(() => undefined);
		await exec(["volume", "rm", DRILL_VOLUME], DOCKER_TIMEOUT_MS).catch(() => undefined);
	};
	try {
		const backupDir = backupDirFor(options, env);
		let backup: string | null;
		try {
			backup = pickNewestBackup(await listBackups(backupDir));
		} catch {
			return { ...empty, error: "backup-dir-unreadable" };
		}
		if (backup === null) return { ...empty, error: "no-backup-archive" };
		empty.backup = backup;

		const live = databendConfigFromEnv(env);
		if (live === null) return { ...empty, error: "live-not-configured" };

		const containerUp = await exec(["container", "inspect", DRILL_CONTAINER], DOCKER_TIMEOUT_MS);
		const volumeUp = await exec(["volume", "inspect", DRILL_VOLUME], DOCKER_TIMEOUT_MS);
		if (containerUp.status === 0 || volumeUp.status === 0) {
			if (!options.force) return { ...empty, error: containerUp.status === 0 ? "drill-container-exists" : "drill-volume-exists" };
			if (containerUp.status === 0) await exec(["rm", "-f", DRILL_CONTAINER], DOCKER_TIMEOUT_MS);
			if (volumeUp.status === 0) await exec(["volume", "rm", DRILL_VOLUME], DOCKER_TIMEOUT_MS);
		}

		const volume = await exec(["volume", "create", DRILL_VOLUME], DOCKER_TIMEOUT_MS);
		if (volume.status !== 0) return { ...empty, error: `docker-volume-create-failed:${redact(volume.stderr).slice(0, 200)}` };
		created = true;

		// The databend image's own tar extracts the archive into the drill volume
		// root; --entrypoint sh is what makes the image run the shell at all.
		const extract = await exec(
			["run", "--rm", "--entrypoint", "sh", "-v", `${DRILL_VOLUME}:/data`, "-v", `${backupDir}:/backup:ro`, PINNED_IMAGE, "-c", `tar xzf /backup/${backup} -C /data`],
			EXTRACT_TIMEOUT_MS,
		);
		if (extract.status !== 0) return { ...empty, error: `extract-failed:${redact(extract.stderr).slice(0, 200)}` };

		const start = await exec(
			["run", "-d", "--name", DRILL_CONTAINER, "-p", `127.0.0.1:${DRILL_PORT}:8000`, "-v", `${DRILL_VOLUME}:/var/lib/databend`, PINNED_IMAGE],
			DOCKER_TIMEOUT_MS,
		);
		if (start.status !== 0) return { ...empty, error: `drill-start-failed:${redact(start.stderr).slice(0, 200)}` };

		const scratch: DatabendConfig = { url: DRILL_BASE_URL, user: "root", password: "", database: live.database, timeoutMs: live.timeoutMs };
		if (!(await waitReady(fetchFn, scratch, deps))) return { ...empty, error: "drill-not-ready" };

		const drillCounts = await countTables(fetchFn, scratch);
		const liveCounts = await countTables(fetchFn, live);
		return { backup, drillCounts, liveCounts, match: compareCounts(drillCounts, liveCounts).match };
	} catch (cause) {
		return { ...empty, error: `drill-failed:${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}` };
	} finally {
		await teardown();
	}
}

/** Run the drill and print its one JSON object. Returns 0 exactly on a match; 1 on a completed non-match or failure; 2 on usage error. */
export async function main(
	argv: readonly string[],
	env: Record<string, string | undefined> = process.env,
	deps: DrillDeps & { stdout?: (text: string) => void; stderr?: (text: string) => void } = {},
): Promise<number> {
	const err = deps.stderr ?? ((text: string) => process.stderr.write(text));
	const parsed = parseDrillArgs(argv);
	if ("error" in parsed) {
		err(`${parsed.error}\n`);
		return 2;
	}
	const report = await runDrill(parsed, env, deps);
	(deps.stdout ?? ((chunk: string) => process.stdout.write(chunk)))(`${JSON.stringify(report)}\n`);
	return report.match ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
