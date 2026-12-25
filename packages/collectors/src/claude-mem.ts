#!/usr/bin/env bun
/**
 * claude-mem collector: forwards a local claude-mem worker's observations and session summaries into governed
 * memory, through `POST /memory` and nothing else. Mapping rules are in `claude-mem-map.ts`; operator notes in
 * `docs/claude-mem.md`.
 *
 *   bun packages/collectors/src/claude-mem.ts --once       one pass
 *   bun packages/collectors/src/claude-mem.ts --watch      poll every 30s
 *   ... --once --backfill     include everything claude-mem already holds
 *   ... --once --dry-run      count what would be written; writes nothing, saves nothing
 *
 * claude-mem's database is the durable queue, so this keeps no spool: a row is marked done only when the gate has
 * answered for it, and a failed write is retried on a later pass. A first run starts at now, like the grok
 * collector; `--backfill` overrides that.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveBearer } from "../../cli/src/token.ts";
import { redact } from "../../mcp-server/src/redact.ts";
import type { MemoryWriteRequest, Surface } from "../../mcp-server/src/types.ts";
import { FEED_PATHS, type FeedName, type FeedRow, mapRow, parseProjectMap, parseRow, repoFor } from "./claude-mem-map.ts";

const POLL_MS = 30_000;
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
/**
 * How far behind the newest row already handled a pass still looks. claude-mem can commit a row a little after a
 * newer one, so the newest time alone would skip it. Rows inside the window are remembered by id.
 */
export const OVERLAP_MS = 10 * 60_000;
const DEFAULT_SUBSTRATE_URL = "http://127.0.0.1:7410";
const DEFAULT_STATE_DIR = "/var/lib/substrate";
const STATE_FILE = "claude-mem-offsets.json";
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface FeedState {
	/** Time of the newest row handled. */
	high: number;
	/** Ids handled inside the overlap window, with their times. */
	done: Record<string, number>;
	/**
	 * Earliest time this feed forwards from, set when the feed is first seen: the collector's starting floor for
	 * feeds present then, or the time a later-appearing feed first appears. Absent in state files predating it;
	 * pass() fills it from `since` for feeds that already existed.
	 */
	floor?: number;
}

export interface CollectorState {
	/** Rows older than this are history the operator did not ask for. */
	since: number;
	feeds: Record<string, FeedState>;
}

export interface Settings {
	workerUrl: string;
	workerToken: string | null;
	substrateUrl: string;
	projects: ReadonlyMap<string, string>;
	stateFile: string;
}

export interface Deps {
	fetch: (url: string, init: RequestInit) => Promise<Response>;
	/** The bearer a surface writes with, or null. */
	bearer: (surface: Surface) => string | null;
}

export interface PassReport {
	/** Rows the gate stored, or had already stored. */
	stored: number;
	/** Rows the gate parked for a reviewer. */
	quarantined: number;
	/** Rows the gate or the server refused for good. */
	refused: number;
	skipped: Record<string, number>;
	/** Rows a dry run would have sent. */
	planned: number;
	/** Why a feed stopped early. Its rows are retried on the next pass. */
	blocked: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The collector's settings from the environment, or a sentence saying what is missing or wrong. */
export function settingsFrom(env: Record<string, string | undefined>): Settings | string {
	const projects = parseProjectMap(env["SUBSTRATE_CLAUDE_MEM_PROJECTS"]);
	if (typeof projects === "string") return `SUBSTRATE_CLAUDE_MEM_PROJECTS: ${projects}`;
	if (![...projects.keys()].some((project) => repoFor(project, projects) !== null)) {
		return "SUBSTRATE_CLAUDE_MEM_PROJECTS names no project to forward: nothing is inferred";
	}
	const raw = env["SUBSTRATE_CLAUDE_MEM_URL"]?.trim();
	if (!raw) return "SUBSTRATE_CLAUDE_MEM_URL is unset: give the claude-mem worker's address (`npx claude-mem status` prints its port)";
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return "SUBSTRATE_CLAUDE_MEM_URL is not a URL";
	}
	// The worker serves a person's whole session history to anyone on loopback, and its token is for loopback only.
	if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) return "SUBSTRATE_CLAUDE_MEM_URL must be an http loopback address";
	return {
		workerUrl: url.origin,
		workerToken: env["SUBSTRATE_CLAUDE_MEM_TOKEN"]?.trim() || null,
		substrateUrl: (env["SUBSTRATE_URL"]?.trim() || DEFAULT_SUBSTRATE_URL).replace(/\/+$/, ""),
		projects,
		stateFile: env["SUBSTRATE_COLLECTOR_STATE"]?.trim() || join(env["SUBSTRATE_STATE_DIR"]?.trim() || DEFAULT_STATE_DIR, STATE_FILE),
	};
}

/**
 * The saved state, or a fresh one when there is no file. A file that is there and cannot be read is an error:
 * starting over at now would silently drop every row since the last good pass.
 */
export function loadState(path: string, now: number): CollectorState {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (cause) {
		if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return { since: now, feeds: {} };
		throw cause;
	}
	const raw: unknown = JSON.parse(text);
	if (!isRecord(raw) || typeof raw["since"] !== "number" || !isRecord(raw["feeds"])) throw new Error(`${path} is not a claude-mem collector state file`);
	const feeds: Record<string, FeedState> = {};
	for (const [key, value] of Object.entries(raw["feeds"])) {
		if (!isRecord(value) || typeof value["high"] !== "number" || !isRecord(value["done"])) throw new Error(`${path} has a malformed feed entry`);
		const done = Object.entries(value["done"]).filter((entry): entry is [string, number] => typeof entry[1] === "number");
		const floor = value["floor"];
		feeds[key] = { high: value["high"], done: Object.fromEntries(done), ...(typeof floor === "number" && Number.isFinite(floor) ? { floor } : {}) };
	}
	return { since: raw["since"], feeds };
}

/**
 * The state a run starts from. It is saved before the first pass (never by a dry run), so a process that dies in
 * that pass keeps what it was asked for: a first run's starting time, or a backfill's reach back to the beginning.
 */
export function openState(path: string, now: number, options: { backfill: boolean; dryRun: boolean }): CollectorState {
	const state = options.backfill ? { since: 0, feeds: {} } : loadState(path, now);
	if (!options.dryRun) saveState(path, state);
	return state;
}

export function saveState(path: string, state: CollectorState): void {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
	renameSync(temp, path);
}

async function workerJson(settings: Settings, deps: Deps, path: string): Promise<unknown> {
	const response = await deps.fetch(`${settings.workerUrl}${path}`, {
		headers: settings.workerToken ? { "x-claude-mem-token": settings.workerToken } : {},
		redirect: "error",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`claude-mem worker answered ${response.status} to ${path.split("?")[0]}`);
	return await response.json();
}

/** The claude-mem projects the operator mapped, as the worker spells them. Nothing else is ever read. */
async function mappedProjects(settings: Settings, deps: Deps): Promise<string[]> {
	const body = await workerJson(settings, deps, "/api/projects");
	if (!isRecord(body) || !Array.isArray(body["projects"])) throw new Error("claude-mem worker's project list is not the expected shape");
	return body["projects"].filter((name): name is string => typeof name === "string" && repoFor(name, settings.projects) !== null).sort();
}

/** Rows of one project's feed newer than `floor` and not yet handled, oldest first. */
async function newRows(settings: Settings, deps: Deps, feed: FeedName, project: string, floor: number, done: Record<string, number>): Promise<FeedRow[]> {
	const rows: FeedRow[] = [];
	let cursor = "";
	for (;;) {
		const query = new URLSearchParams({ project, limit: String(PAGE_SIZE), cursor });
		const body = await workerJson(settings, deps, `${FEED_PATHS[feed]}?${query}`);
		if (!isRecord(body) || !Array.isArray(body["items"])) throw new Error(`claude-mem worker's ${feed} feed is not the expected shape`);
		let reachedFloor = false;
		for (const item of body["items"]) {
			const row = parseRow(feed, item);
			if (row === null) continue;
			if (row.at < floor) reachedFloor = true;
			else if (done[String(row.id)] === undefined) rows.push(row);
		}
		if (reachedFloor || body["hasMore"] !== true) break;
		const next = body["nextCursor"];
		// hasMore without a usable cursor would silently skip the older rows still unfetched.
		if (typeof next !== "string" || next === cursor) throw new Error(`claude-mem worker's ${feed} feed says hasMore without a usable nextCursor`);
		cursor = next;
	}
	return rows.sort((a, b) => a.at - b.at || a.id - b.id);
}

type Verdict = { kind: "stored" | "quarantined" | "refused" } | { kind: "retry"; reason: string };

/** Denials that are about the row's own text: no retry or configuration change would store it. */
const PERMANENT_DENIALS: ReadonlySet<string> = new Set(["guard.injection", "text.empty", "lesson.empty"]);

/**
 * What the gate's answer means for the row. `retry` covers everything that may succeed later, a bad token or a
 * missing grant included: those are the operator's to fix, and dropping rows would hide them.
 */
export function verdictFor(status: number, reason: string): Verdict {
	if (status === 200) return { kind: "stored" };
	if (status === 422 || (status === 409 && reason === "review.required")) return { kind: "quarantined" };
	// `idempotency.reused` settles too: the key covers all the text sent, so the row is already stored, under another writer.
	if (status === 409) return reason === "write.in-flight" ? { kind: "retry", reason } : { kind: "refused" };
	if (status === 400 || status === 413 || (status === 403 && PERMANENT_DENIALS.has(reason))) return { kind: "refused" };
	return { kind: "retry", reason: reason || `status ${status}` };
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
		return { kind: "retry", reason: cause instanceof Error ? cause.message : "substrate unreachable" };
	}
}

/**
 * One pass over every mapped project's feeds. Updates `state` in place as rows are answered for; a feed stops at
 * the first row that must be retried, so nothing after it is marked done. Other feeds carry on.
 */
export async function pass(settings: Settings, deps: Deps, state: CollectorState, options: { dryRun?: boolean } = {}): Promise<PassReport> {
	const report: PassReport = { stored: 0, quarantined: 0, refused: 0, skipped: {}, planned: 0, blocked: [] };
	const skip = (reason: string): void => {
		report.skipped[reason] = (report.skipped[reason] ?? 0) + 1;
	};
	const fail = (where: string, cause: unknown): void => {
		report.blocked.push(`${where}: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`);
	};
	// Feeds already in state were present at the collector's starting floor; a feed first seen by a later pass
	// starts from then (see FeedState.floor), so it does not inherit that floor's full history without --backfill.
	const hadFeeds = Object.keys(state.feeds).length > 0;
	let projects: string[];
	try {
		projects = await mappedProjects(settings, deps);
	} catch (cause) {
		fail("projects", cause);
		return report;
	}
	let sawFeed = false;
	for (const project of projects) {
		for (const feed of ["observations", "summaries"] as const) {
			sawFeed = true;
			const key = `${feed}:${project}`;
			try {
				let held = state.feeds[key];
				if (held === undefined) {
					held = { high: 0, done: {}, floor: hadFeeds ? Math.max(state.since, Date.now()) : state.since };
					if (!options.dryRun) state.feeds[key] = held;
				} else if (held.floor === undefined) {
					held.floor = state.since;
				}
				const floor = Math.max(held.floor, held.high - OVERLAP_MS);
				for (const row of await newRows(settings, deps, feed, project, floor, held.done)) {
					const mapped = mapRow(row, settings.projects);
					if (mapped.kind === "skip") {
						skip(mapped.reason);
					} else {
						const token = deps.bearer(mapped.surface);
						const missing = `${key}: no token for surface ${mapped.surface}`;
						if (options.dryRun) {
							report.planned += 1;
							if (token === null && !report.blocked.includes(missing)) report.blocked.push(missing);
							continue;
						}
						if (token === null) {
							// The row stays unhandled and holds the feed: skipping it would lose it once newer rows arrive.
							report.blocked.push(missing);
							break;
						}
						const verdict = await write(settings, deps, token, mapped.request);
						if (verdict.kind === "retry") {
							report.blocked.push(`${key} as ${mapped.surface}: ${redact(verdict.reason).slice(0, 200)}`);
							break;
						}
						report[verdict.kind] += 1;
					}
					if (options.dryRun) continue;
					held.done[String(row.id)] = row.at;
					held.high = Math.max(held.high, row.at);
					state.feeds[key] = held;
				}
				for (const [id, at] of Object.entries(held.done)) if (at < held.high - OVERLAP_MS) delete held.done[id];
			} catch (cause) {
				// One feed's failure holds only that feed; every later project and feed still gets its pass.
				fail(key, cause);
			}
		}
	}
	// A completed backfill (or first) pass consumes the zero floor; feeds present then keep floor 0 in their own
	// entries, and feeds appearing later start from now instead of reaching back to the beginning.
	if (!options.dryRun && sawFeed && state.since === 0) state.since = Date.now();
	return report;
}

export function summarise(report: PassReport, dryRun: boolean): string {
	const skipped = Object.entries(report.skipped)
		.map(([reason, count]) => `${reason} ${count}`)
		.join(", ");
	const head = dryRun ? `would write ${report.planned}` : `stored ${report.stored}, quarantined ${report.quarantined}, refused ${report.refused}`;
	const held = report.blocked.length > 0 ? `, ${dryRun ? "would hold" : "held"} ${report.blocked.length} feed(s)` : "";
	return `[claude-mem-collector] ${head}${held}${skipped ? `, skipped ${skipped}` : ""}`;
}

async function main(): Promise<number> {
	const args = process.argv.slice(2);
	const unknown = args.find((arg) => !["--once", "--watch", "--backfill", "--dry-run"].includes(arg));
	const watch = args.includes("--watch");
	const dryRun = args.includes("--dry-run");
	if (unknown !== undefined || (watch && dryRun)) {
		process.stderr.write("usage: claude-mem.ts [--once | --watch] [--backfill] [--dry-run (with --once)]\n");
		return 2;
	}
	const settings = settingsFrom(process.env);
	if (typeof settings === "string") {
		process.stderr.write(`[claude-mem-collector] ${settings}\n`);
		return 2;
	}
	const deps: Deps = {
		fetch: (url, init) => fetch(url, init),
		bearer: (surface) => resolveBearer(surface),
	};
	const state = openState(settings.stateFile, Date.now(), { backfill: args.includes("--backfill"), dryRun });
	for (;;) {
		let failed = true;
		try {
			const report = await pass(settings, deps, state, { dryRun });
			// A dry run holds nothing: it names what a real run would hold and still succeeds.
			failed = !dryRun && report.blocked.length > 0;
			const moved = report.stored + report.quarantined + report.refused + report.planned;
			if (!watch || moved > 0 || report.blocked.length > 0) process.stdout.write(`${summarise(report, dryRun)}\n`);
			for (const line of report.blocked) process.stderr.write(`[claude-mem-collector] held ${line}\n`);
		} catch (cause) {
			process.stderr.write(`[claude-mem-collector] ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}\n`);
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
