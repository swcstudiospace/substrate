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
import { FEED_PATHS, type FeedName, type FeedRow, mapRow, MAX_FUTURE_MS, parseProjectMap, parseRow, repoFor } from "./claude-mem-map.ts";

const POLL_MS = 30_000;
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
/** Pagination budgets per feed query: a worker serving fresh cursors forever must not stall or grow this process. */
const MAX_PAGES = 100;
const MAX_ROWS_PER_FEED = 10_000;
const MAX_PAGE_ITEMS = 1_000;
const MAX_FEED_MS = 60_000;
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
	const workerToken = env["SUBSTRATE_CLAUDE_MEM_TOKEN"]?.trim();
	if (!workerToken) return "SUBSTRATE_CLAUDE_MEM_TOKEN is unset: give the claude-mem worker's local API token; the worker is never called unauthenticated";
	return {
		workerUrl: url.origin,
		workerToken,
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
		// A high-water mark saved far in the future (by an older, unbounded collector) would suppress every
		// later legitimate row; pull it back to now, where the done ids still prevent reposts.
		const high = value["high"] > now + MAX_FUTURE_MS ? now : value["high"];
		feeds[key] = { high, done: Object.fromEntries(done) };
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
	if (!settings.workerToken) throw new Error("claude-mem worker token is not configured");
	const response = await deps.fetch(`${settings.workerUrl}${path}`, {
		headers: { "x-claude-mem-token": settings.workerToken },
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

/** The items of one feed query, a page at a time, newest first. */
async function* pages(settings: Settings, deps: Deps, feed: FeedName, filter: Record<string, string>): AsyncGenerator<unknown[]> {
	let cursor = "";
	const seenCursors = new Set<string>([cursor]);
	let pageCount = 0;
	let rowCount = 0;
	const started = Date.now();
	for (;;) {
		if (pageCount >= MAX_PAGES || rowCount > MAX_ROWS_PER_FEED || Date.now() - started > MAX_FEED_MS) {
			throw new Error(`claude-mem worker's ${feed} feed exceeded its page, row or time budget`);
		}
		pageCount += 1;
		const query = new URLSearchParams({ ...filter, limit: String(PAGE_SIZE), cursor });
		const body = await workerJson(settings, deps, `${FEED_PATHS[feed]}?${query}`);
		if (!isRecord(body) || !Array.isArray(body["items"])) throw new Error(`claude-mem worker's ${feed} feed is not the expected shape`);
		if (body["items"].length > MAX_PAGE_ITEMS) throw new Error(`claude-mem worker's ${feed} feed exceeded its page, row or time budget`);
		rowCount += body["items"].length;
		yield body["items"];
		if (body["hasMore"] !== true) return;
		const next = body["nextCursor"];
		// hasMore without a usable cursor would silently skip the older rows still unfetched; a repeated one loops.
		if (typeof next !== "string" || next === "" || seenCursors.has(next)) throw new Error(`claude-mem worker's ${feed} feed says hasMore without a usable nextCursor`);
		seenCursors.add(next);
		cursor = next;
	}
}

/** Rows of one project's feed newer than `floor` and not yet handled, oldest first. */
async function newRows(settings: Settings, deps: Deps, feed: FeedName, project: string, floor: number, done: Record<string, number>): Promise<FeedRow[]> {
	const rows: FeedRow[] = [];
	for await (const items of pages(settings, deps, feed, { project })) {
		let reachedFloor = false;
		for (const item of items) {
			const row = parseRow(feed, item);
			if (row === null) continue;
			if (row.at < floor) reachedFloor = true;
			else if (done[String(row.id)] !== row.at) rows.push(row);
		}
		if (reachedFloor) break;
	}
	return rows.sort((a, b) => a.at - b.at || a.id - b.id);
}

/**
 * Whether claude-mem holds a `sensitive` observation for the session, however long ago this collector handled it:
 * a summary usually arrives passes after the observations it distils.
 */
async function sessionHasSensitive(settings: Settings, deps: Deps, projects: readonly string[], sessionId: string): Promise<boolean> {
	// A session's sensitive observation may be filed under another mapped project or worktree spelling than the
	// summary's, so every candidate spelling is asked; any failure throws and holds the summary (fail closed).
	for (const project of projects) {
		for await (const items of pages(settings, deps, "observations", { project, contentSessionId: sessionId })) {
			const sensitive = items.some((item) => {
				const parsed = parseRow("observations", item);
				return parsed?.type === "sensitive" && (parsed.sessionId === sessionId || parsed.sessionId === null);
			});
			if (sensitive) return true;
		}
	}
	return false;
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
	let projects: string[];
	try {
		projects = await mappedProjects(settings, deps);
	} catch (cause) {
		fail("projects", cause);
		return report;
	}
	/** Sessions already looked up, and whether their summaries are withheld, across every project spelling. */
	const sensitiveBySession = new Map<string, boolean>();
	const now = Date.now();
	for (const project of projects) {
		for (const feed of ["observations", "summaries"] as const) {
			const key = `${feed}:${project}`;
			try {
				const held = state.feeds[key] ?? { high: 0, done: {} };
				// A far-future high-water mark (seeded state or a spoofed row) must not suppress later rows.
				if (held.high > now + MAX_FUTURE_MS) held.high = now;
				// A project first seen now (a new worktree) still starts at `since`: a later floor would drop the
				// rows it gained between two passes.
				const floor = Math.max(state.since, held.high - OVERLAP_MS);
				for (const row of await newRows(settings, deps, feed, project, floor, held.done)) {
					const withheld = new Set<string>();
					if (feed === "summaries" && row.sessionId !== null) {
						const candidates = [...new Set([project, row.project, ...(row.mergedInto !== null ? [row.mergedInto] : []), ...projects])];
						const sensitive = sensitiveBySession.get(row.sessionId) ?? (await sessionHasSensitive(settings, deps, candidates, row.sessionId));
						sensitiveBySession.set(row.sessionId, sensitive);
						if (sensitive) withheld.add(row.sessionId);
					}
					// A row the worker returned for this feed must belong to the queried project (same mapped
					// repository, worktree spellings included); another project's row is never written here.
					const mapped =
						repoFor(row.project, settings.projects) !== repoFor(project, settings.projects)
							? ({ kind: "skip", reason: "unmapped-project" } as const)
							: mapRow(row, settings.projects, withheld);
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
					held.high = Math.max(held.high, Math.min(row.at, now + MAX_FUTURE_MS));
					state.feeds[key] = held;
				}
				for (const [id, at] of Object.entries(held.done)) if (at < held.high - OVERLAP_MS) delete held.done[id];
			} catch (cause) {
				// One feed's failure holds only that feed; every later project and feed still gets its pass.
				fail(key, cause);
			}
		}
	}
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
			// A dry run naming only a missing token still succeeds; one that could not read exits 1.
			failed = dryRun ? report.blocked.some((line) => !line.includes(": no token for surface ")) : report.blocked.length > 0;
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
