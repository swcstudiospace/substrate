#!/usr/bin/env bun
/**
 * claude-mem collector: forwards the observations and session summaries in claude-mem's database into governed
 * memory, through `POST /memory` and nothing else. The database is read in `claude-mem-db.ts`, mapping rules are
 * in `claude-mem-map.ts`, operator notes in `docs/claude-mem.md`.
 *
 *   bun packages/collectors/src/claude-mem.ts --once       one pass
 *   bun packages/collectors/src/claude-mem.ts --watch      poll every 30s
 *   ... --once --backfill     include everything claude-mem already holds
 *   ... --once --dry-run      count what would be written; writes nothing, saves nothing
 *
 * claude-mem's database is the durable queue, so this keeps no spool. Per table it remembers the highest row id
 * handled, the revisions of summaries claude-mem has edited in place, and the rows the gate has not yet accepted. A
 * first run starts after the rows already there; `--backfill` starts at the beginning.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { resolveBearer } from "../../cli/src/token.ts";
import { redact } from "../../mcp-server/src/redact.ts";
import type { MemoryWriteRequest, Surface } from "../../mcp-server/src/types.ts";
import { ClaudeMemDb, type RowHead } from "./claude-mem-db.ts";
import { backfillProjects, flagWithheld, followWrite, reconcileClaudeMem, type PlaneFor } from "./claude-mem-plane.ts";
import { httpPlane, syncIdentities } from "./plane.ts";
import { type FeedName, mapRow, parseProjectMap, parseRow, repoFor, routeFor, setApprovedPlatforms } from "./claude-mem-map.ts";

const POLL_MS = 30_000;
/** The surface whose token carries the collector's own data plane calls. */
const COLLECTOR_SURFACE: Surface = "claude-code";
const TIMEOUT_MS = 10_000;
/** Rows read, sent and saved at a time. */
const BATCH = 200;
/** Rows per table that may wait for the gate at once; past it the table stops advancing until some are accepted. */
export const MAX_WAITING = 1_000;
const DEFAULT_SUBSTRATE_URL = "http://127.0.0.1:7410";
const DEFAULT_STATE_DIR = "/var/lib/substrate";
const STATE_FILE = "claude-mem-offsets.json";
const STATE_VERSION = 2;
const FEEDS: readonly FeedName[] = ["observations", "summaries"];

export interface TableState {
	/** Highest row id handled; null until the first read sets it. */
	cursor: number | null;
	/** Revisions already handled of summaries claude-mem edited in place, by row id. Empty for observations. */
	revs: Record<string, string>;
	/** Rows at or below the cursor that are still waiting for the gate to accept them. */
	waiting: number[];
}

export interface CollectorState {
	/** Which claude-mem database the cursors belong to; null before the first read. */
	database: string | null;
	observations: TableState;
	summaries: TableState;
}

export interface Settings {
	dbPath: string;
	substrateUrl: string;
	projects: ReadonlyMap<string, string>;
	stateFile: string;
}

export interface Deps {
	fetch: (url: string, init: RequestInit) => Promise<Response>;
	/** The bearer a surface writes with, or null. */
	bearer: (surface: Surface) => string | null;
	/** Called after each batch, so progress survives the process. */
	checkpoint?: () => void;
	/** The data plane per surface; absent or null keeps the collector as it was. */
	planes?: PlaneFor;
}

export interface PassReport {
	/** Rows the gate stored, or had already stored. */
	stored: number;
	/** Rows the gate parked for a reviewer. */
	quarantined: number;
	/** Rows the gate refused for good. */
	refused: number;
	skipped: Record<string, number>;
	/** Rows a dry run would have sent. */
	planned: number;
	/** Rows waiting for the gate to accept them after this pass. */
	waiting: number;
	/** What an operator has to fix. Nothing named here has been dropped. */
	blocked: string[];
	notes: string[];
	/** Whether claude-mem's database could not be read. */
	unreadable: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isRowId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const describeError = (cause: unknown): string => redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200);

/** The collector's settings from the environment, or a sentence saying what is missing or wrong. */
export function settingsFrom(env: Record<string, string | undefined>): Settings | string {
	const projects = parseProjectMap(env["SUBSTRATE_CLAUDE_MEM_PROJECTS"]);
	if (typeof projects === "string") return `SUBSTRATE_CLAUDE_MEM_PROJECTS: ${projects}`;
	if (![...projects.keys()].some((project) => repoFor(project, projects) !== null)) {
		return "SUBSTRATE_CLAUDE_MEM_PROJECTS names no project to forward: nothing is inferred";
	}
	return {
		dbPath: env["SUBSTRATE_CLAUDE_MEM_DB"]?.trim() || join(homedir(), ".claude-mem", "claude-mem.db"),
		substrateUrl: (env["SUBSTRATE_URL"]?.trim() || DEFAULT_SUBSTRATE_URL).replace(/\/+$/, ""),
		projects,
		stateFile: env["SUBSTRATE_COLLECTOR_STATE"]?.trim() || join(env["SUBSTRATE_STATE_DIR"]?.trim() || DEFAULT_STATE_DIR, STATE_FILE),
	};
}

const emptyTable = (cursor: number | null): TableState => ({ cursor, revs: {}, waiting: [] });

const freshState = (cursor: number | null): CollectorState => ({ database: null, observations: emptyTable(cursor), summaries: emptyTable(cursor) });

function parseTable(value: unknown): TableState | null {
	if (!isRecord(value)) return null;
	const { cursor, revs, waiting } = value;
	if (cursor !== null && cursor !== 0 && !isRowId(cursor)) return null;
	if (!isRecord(revs) || !Array.isArray(waiting) || waiting.length > MAX_WAITING || !waiting.every(isRowId)) return null;
	const entries = Object.entries(revs).filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^\d{1,32}$/.test(entry[1]));
	if (entries.length !== Object.keys(revs).length) return null;
	return { cursor, revs: Object.fromEntries(entries), waiting: [...new Set(waiting)] };
}

/**
 * The saved state, or a fresh one when there is no file. A file that is there and cannot be read is an error:
 * starting over would silently drop every row since the last good pass.
 */
export function loadState(path: string): CollectorState {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (cause) {
		if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return freshState(null);
		throw cause;
	}
	const raw: unknown = JSON.parse(text);
	if (isRecord(raw) && raw["version"] === STATE_VERSION && (raw["database"] === null || typeof raw["database"] === "string")) {
		const observations = parseTable(raw["observations"]);
		const summaries = parseTable(raw["summaries"]);
		if (observations && summaries) return { database: raw["database"], observations, summaries };
	}
	throw new Error(`${path} is not a claude-mem collector state file`);
}

export function saveState(path: string, state: CollectorState): void {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, JSON.stringify({ version: STATE_VERSION, ...state }), { mode: 0o600 });
	renameSync(temp, path);
}

/**
 * The state a run starts from. A backfill is saved before the first pass (never by a dry run), so a process that
 * dies in that pass still reaches back to the beginning when it is run again.
 */
export function openState(path: string, options: { backfill: boolean; dryRun: boolean }): CollectorState {
	if (!options.backfill) return loadState(path);
	const state = freshState(0);
	if (!options.dryRun) saveState(path, state);
	return state;
}

type Verdict = { kind: "stored" | "quarantined" | "refused" } | { kind: "wait"; reason: string; denied: boolean } | { kind: "stop"; reason: string };

/** Denials that are about the row's own text: no retry or configuration change would store it. */
const PERMANENT_DENIALS: ReadonlySet<string> = new Set(["guard.injection", "text.empty", "lesson.empty"]);

/**
 * What the gate's answer means for the row. `stop` is the server's trouble, so the whole pass ends where it is.
 * `wait` is about this write (a bad token or a missing grant included), which is the operator's to fix: the row is
 * kept and tried again while later rows carry on. Dropping it would hide the problem.
 */
export function verdictFor(status: number, reason: string): Verdict {
	// `idempotency.reused`: the key covers what the row says, so it is already stored.
	if (status === 200 || (status === 409 && reason === "idempotency.reused")) return { kind: "stored" };
	if (status === 422 || (status === 409 && reason === "review.required")) return { kind: "quarantined" };
	if (status === 400 || status === 413 || (status === 403 && PERMANENT_DENIALS.has(reason))) return { kind: "refused" };
	const why = reason || `status ${status}`;
	return status === 404 || status === 429 || status >= 500 ? { kind: "stop", reason: why } : { kind: "wait", reason: why, denied: status === 401 || status === 403 };
}

async function write(settings: Settings, deps: Deps, token: string, request: MemoryWriteRequest): Promise<Verdict> {
	try {
		const response = await deps.fetch(`${settings.substrateUrl}/memory`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			body: JSON.stringify(request),
			redirect: "error",
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const body: unknown = await response.json().catch(() => null);
		const reason = isRecord(body) && typeof body["reason"] === "string" ? body["reason"] : "";
		return verdictFor(response.status, reason);
	} catch (cause) {
		return { kind: "stop", reason: cause instanceof Error ? cause.message : "substrate unreachable" };
	}
}

/** The server cannot take writes now; the pass ends and the cursors stay where they are. */
class StopPass extends Error {}

interface Run {
	database: string;
	settings: Settings;
	deps: Deps;
	db: ClaudeMemDb;
	report: PassReport;
	dryRun: boolean;
	/** Surface and repository pairs the gate has turned away in this pass; their later rows wait without a call. */
	turnedAway: Set<string>;
}

const hold = (run: Run, line: string): void => {
	if (!run.report.blocked.includes(line)) run.report.blocked.push(line);
};

function advance(table: TableState, head: RowHead): void {
	table.cursor = Math.max(table.cursor ?? 0, head.id);
	if (head.rev === "1") delete table.revs[String(head.id)];
	else table.revs[String(head.id)] = head.rev;
}

/** The row is answered for good. */
function settle(table: TableState, head: RowHead): void {
	table.waiting = table.waiting.filter((id) => id !== head.id);
	advance(table, head);
}

/** Keep the row for a later pass and move on. False when too many rows are waiting to take another. */
function keep(run: Run, feed: FeedName, table: TableState, head: RowHead): boolean {
	if (!table.waiting.includes(head.id)) {
		if (table.waiting.length >= MAX_WAITING) {
			hold(run, `${feed}: ${MAX_WAITING} rows are waiting for the gate; reading stops until some are accepted`);
			return false;
		}
		table.waiting.push(head.id);
	}
	advance(table, head);
	return true;
}

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A row read and mapped, ready to be sent or passed over. */
type Prepared = { head: RowHead } & ({ kind: "skip"; reason: string } | { kind: "write"; surface: Surface; repo: string; request: MemoryWriteRequest });

/**
 * Read and map one batch. Synchronous, so the caller holds it in one snapshot: the row routed is the row read.
 * Text is read only for rows the routing columns allow: nothing from an unmapped or excluded project, and no
 * sensitive observation, is loaded.
 */
function prepare(db: ClaudeMemDb, projects: ReadonlyMap<string, string>, feed: FeedName, heads: readonly RowHead[]): Prepared[] {
	const routed = heads.map((head) => ({
		head,
		route: routeFor({ project: textOf(head.record["project"]), mergedInto: textOf(head.record["merged_into_project"]) || null, platform: textOf(head.record["platform_source"]), type: textOf(head.record["type"]) }, projects),
	}));
	const content = db.content(
		feed,
		routed.filter(({ route }) => route.kind === "route").map(({ head }) => head.id),
	);
	return routed.map(({ head, route }): Prepared => {
		if (route.kind === "skip") return { head, kind: "skip", reason: route.reason };
		const row = parseRow(feed, { ...head.record, ...content.get(head.id) });
		if (row === null) return { head, kind: "skip", reason: "invalid-row" };
		let withheld: Set<string> | undefined;
		if (feed === "summaries") {
			withheld = new Set();
			if (row.sessionId !== null && db.hasSensitive(row.sessionId, textOf(head.record["memory_session_id"]))) withheld.add(row.sessionId);
		}
		const mapped = mapRow(row, projects, withheld);
		if (mapped.kind === "skip") return { head, kind: "skip", reason: mapped.reason };
		return { head, kind: "write", surface: mapped.surface, repo: route.repo, request: mapped.request };
	});
}

/** Send one batch of rows, lowest id first. False when the table must not advance further. */
async function forward(run: Run, feed: FeedName, table: TableState, batch: readonly Prepared[]): Promise<boolean> {
	const { settings, deps, report, dryRun } = run;
	for (const prepared of batch) {
		const { head } = prepared;
		if (prepared.kind === "skip") {
			report.skipped[prepared.reason] = (report.skipped[prepared.reason] ?? 0) + 1;
			// The flag is retried every pass until the server holds it, so the row waits like a turned-away write.
			if (!dryRun && prepared.reason === "withheld-type" && feed === "observations" && deps.planes && !(await flagWithheld(deps.planes, run.database, head))) {
				if (!keep(run, feed, table, head)) return false;
				continue;
			}
			settle(table, head);
			continue;
		}
		const { surface, repo, request } = prepared;
		const token = deps.bearer(surface);
		const missing = `no token for surface ${surface}`;
		if (dryRun) {
			report.planned += 1;
			if (token === null && !report.notes.includes(missing)) report.notes.push(missing);
			settle(table, head);
			continue;
		}
		const target = `${surface} at ${repo}`;
		if (token === null || run.turnedAway.has(target)) {
			if (token === null) hold(run, `${feed}: ${missing}`);
			if (!keep(run, feed, table, head)) return false;
			continue;
		}
		const verdict = await write(settings, deps, token, request);
		if (verdict.kind === "stop") throw new StopPass(`substrate: ${redact(verdict.reason).slice(0, 200)}`);
		if (verdict.kind === "wait") {
			hold(run, `${feed} as ${target}: ${redact(verdict.reason).slice(0, 200)}`);
			// A bad token or a missing grant turns away every row for this pair; anything else is about this row.
			if (verdict.denied) run.turnedAway.add(target);
			if (!keep(run, feed, table, head)) return false;
		} else {
			report[verdict.kind] += 1;
			settle(table, head);
			if (verdict.kind === "stored" && deps.planes) await followWrite(deps.planes, run.database, surface, repo, head, request);
		}
		// Saved after every answer, so a killed process does not send the batch again.
		deps.checkpoint?.();
	}
	deps.checkpoint?.();
	return true;
}

/** Waiting rows first, then rows edited since they were handled, then new ones. */
async function forwardTable(run: Run, feed: FeedName, table: TableState): Promise<void> {
	const { db } = run;
	if (table.cursor === null) {
		// First run: everything already there is history the operator did not ask for.
		table.cursor = db.maxId(feed);
		table.revs = feed === "summaries" ? Object.fromEntries(db.editedRevisions(table.cursor)) : {};
		run.deps.checkpoint?.();
		return;
	}
	const { projects } = run.settings;
	const read = (heads: () => RowHead[]): Prepared[] => db.snapshot(() => prepare(db, projects, feed, heads()));
	const retried = [...table.waiting].sort((a, b) => a - b);
	for (let from = 0; from < retried.length; from += BATCH) {
		const ids = retried.slice(from, from + BATCH);
		const batch = read(() => db.headsByIds(feed, ids));
		// A waiting row claude-mem has since deleted is nothing to wait for.
		const present = new Set(batch.map(({ head }) => head.id));
		table.waiting = table.waiting.filter((id) => present.has(id) || !ids.includes(id));
		if (!(await forward(run, feed, table, batch))) return;
	}
	const revisions = feed === "summaries" ? db.editedRevisions(table.cursor) : new Map<number, string>();
	for (const id of Object.keys(table.revs)) if (!revisions.has(Number(id))) delete table.revs[id];
	const edited = [...revisions].filter(([id, rev]) => (table.revs[String(id)] ?? "1") !== rev && !retried.includes(id)).map(([id]) => id);
	for (let from = 0; from < edited.length; from += BATCH) {
		if (!(await forward(run, feed, table, read(() => db.headsByIds(feed, edited.slice(from, from + BATCH)))))) return;
	}
	for (;;) {
		const after = table.cursor;
		const batch = read(() => db.headsAfter(feed, after, BATCH));
		if (batch.length === 0 || !(await forward(run, feed, table, batch))) return;
	}
}

/**
 * One pass over both tables. Updates `state` in place as rows are answered for (a dry run works on a copy). A row
 * the gate turns away waits without holding up the rows after it; a server that cannot take writes ends the pass.
 */
/** Skipped names, rows gone since they were sent, and approved backfills. */
async function planeDuties(run: Run, planes: PlaneFor): Promise<void> {
	const { db, settings, deps, database } = run;
	const skippedProjects = new Set<string>();
	const unknownPlatforms = new Map<string, number>();
	for (const feed of FEEDS) {
		for (const head of db.headsAfter(feed, Math.max(0, db.maxId(feed) - BATCH), BATCH)) {
			const project = textOf(head.record["project"]);
			const platform = textOf(head.record["platform_source"]).toLowerCase();
			const route = routeFor({ project, mergedInto: textOf(head.record["merged_into_project"]) || null, platform, type: textOf(head.record["type"]) }, settings.projects);
			if (route.kind !== "skip") continue;
			if (route.reason === "unmapped-project" && project) skippedProjects.add(project);
			if (route.reason === "unknown-platform" && platform) unknownPlatforms.set(platform, (unknownPlatforms.get(platform) ?? 0) + 1);
		}
	}
	const platforms = await reconcileClaudeMem(planes, COLLECTOR_SURFACE, db, settings.projects, { database, skippedProjects, unknownPlatforms });
	if (platforms !== null) setApprovedPlatforms(platforms);
	await backfillProjects(planes, COLLECTOR_SURFACE, db, database, async (surface, request) => {
		const token = deps.bearer(surface);
		return token !== null && (await write(settings, deps, token, request)).kind === "stored";
	});
}

export async function pass(settings: Settings, deps: Deps, state: CollectorState, options: { dryRun?: boolean } = {}): Promise<PassReport> {
	const report: PassReport = { stored: 0, quarantined: 0, refused: 0, skipped: {}, planned: 0, waiting: 0, blocked: [], notes: [], unreadable: false };
	const dryRun = options.dryRun === true;
	const working = dryRun ? structuredClone(state) : state;
	let db: ClaudeMemDb | undefined;
	try {
		db = ClaudeMemDb.open(settings.dbPath);
		const identity = db.identity();
		if (working.database !== null && working.database !== identity) {
			// A new database is treated like a first run: what it already holds is sent only by a backfill.
			working.observations = emptyTable(null);
			working.summaries = emptyTable(null);
			report.notes.push("claude-mem's database was replaced; starting after what the new one holds (--backfill sends that too)");
		}
		working.database = identity;
		const run: Run = { database: identity, settings, deps: dryRun ? { fetch: deps.fetch, bearer: deps.bearer } : deps, db, report, dryRun, turnedAway: new Set() };
		if (!dryRun && deps.planes) {
			// Before any row is read: a withheld row of an approved platform is flagged under its surface.
			const plane = deps.planes(COLLECTOR_SURFACE);
			const approved = plane === null ? null : await syncIdentities(plane, "claude-mem-platform", new Map());
			if (approved !== null) setApprovedPlatforms(approved);
		}
		for (const feed of FEEDS) await forwardTable(run, feed, working[feed]);
		if (!dryRun && deps.planes) await planeDuties(run, deps.planes);
	} catch (cause) {
		if (!(cause instanceof StopPass)) report.unreadable = true;
		// The path comes from the environment, so the whole line is redacted, not only the error's text.
		report.blocked.push(cause instanceof StopPass ? cause.message : redact(`claude-mem database ${settings.dbPath}: ${describeError(cause)}`));
	} finally {
		db?.close();
	}
	report.waiting = working.observations.waiting.length + working.summaries.waiting.length;
	return report;
}

export function summarise(report: PassReport, dryRun: boolean): string {
	const skipped = Object.entries(report.skipped)
		.map(([reason, count]) => `${reason} ${count}`)
		.join(", ");
	const head = dryRun ? `would write ${report.planned}` : `stored ${report.stored}, quarantined ${report.quarantined}, refused ${report.refused}`;
	const waiting = report.waiting > 0 ? `, ${report.waiting} waiting` : "";
	return `[claude-mem-collector] ${head}${waiting}${skipped ? `, skipped ${skipped}` : ""}`;
}

async function main(): Promise<number> {
	const args = process.argv.slice(2);
	const unknown = args.find((arg) => !["--once", "--watch", "--backfill", "--dry-run"].includes(arg));
	const watch = args.includes("--watch");
	const dryRun = args.includes("--dry-run");
	if (unknown !== undefined || (watch && (dryRun || args.includes("--once")))) {
		process.stderr.write("usage: claude-mem.ts [--once | --watch] [--backfill] [--dry-run (with --once)]\n");
		return 2;
	}
	const settings = settingsFrom(process.env);
	if (typeof settings === "string") {
		process.stderr.write(`[claude-mem-collector] ${settings}\n`);
		return 2;
	}
	let state: CollectorState;
	try {
		state = openState(settings.stateFile, { backfill: args.includes("--backfill"), dryRun });
	} catch (cause) {
		process.stderr.write(`[claude-mem-collector] ${describeError(cause)}\n`);
		return 2;
	}
	const deps: Deps = {
		fetch: (url, init) => fetch(url, init),
		bearer: (surface) => resolveBearer(surface),
		planes: (surface) => httpPlane(surface),
		checkpoint: () => saveState(settings.stateFile, state),
	};
	/** What was last printed, so a standing problem is said once rather than every poll. */
	let said = "";
	for (;;) {
		let failed = true;
		try {
			const report = await pass(settings, deps, state, { dryRun });
			// A dry run naming only a missing token still succeeds; one that could not read exits 1.
			failed = dryRun ? report.unreadable : report.blocked.length > 0;
			const moved = report.stored + report.quarantined + report.refused + report.planned;
			const standing = [...report.blocked.map((line) => `held ${line}`), ...report.notes].join("\n");
			if (!watch || moved > 0 || standing !== said) {
				process.stdout.write(`${summarise(report, dryRun)}\n`);
				for (const line of standing.split("\n").filter(Boolean)) process.stderr.write(`[claude-mem-collector] ${line}\n`);
			}
			said = standing;
		} catch (cause) {
			process.stderr.write(`[claude-mem-collector] ${describeError(cause)}\n`);
		} finally {
			// Saved after a failed pass too: rows the gate already answered for stay done.
			if (!dryRun) saveState(settings.stateFile, state);
		}
		if (!watch) return failed ? 1 : 0;
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
}

if (import.meta.main) {
	process.exitCode = await main();
}
