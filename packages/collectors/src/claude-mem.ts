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
/** Largest worker response body read into memory; a bigger page is refused before it is parsed. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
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
	/** Probe the worker unauthenticated first and refuse to send it the token unless it refuses the probe. */
	verifyWorker?: boolean;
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
	// Plain http on loopback cannot authenticate the worker to the collector: whoever binds the port receives
	// the token. Require the operator to acknowledge that residual risk, and probe-verify the worker per pass.
	if (env["SUBSTRATE_CLAUDE_MEM_LOOPBACK_TOKEN_OK"]?.trim() !== "1") {
		return "SUBSTRATE_CLAUDE_MEM_LOOPBACK_TOKEN_OK is not 1: the worker token is sent over plain http to an unauthenticated loopback port, so any local process bound there receives it; set it to 1 only to accept that risk";
	}
	return {
		workerUrl: url.origin,
		workerToken,
		verifyWorker: true,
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
		const high = value["high"] > now ? now : value["high"];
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

/** Read a response body under a byte budget, so a spoofed worker cannot commit unbounded memory before any cap. */
async function boundedJson(response: Response): Promise<unknown> {
	const declared = Number(response.headers.get("content-length") ?? "");
	if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new Error("claude-mem worker response exceeded its byte budget");
	if (!response.body) throw new Error("claude-mem worker response has no body");
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > MAX_RESPONSE_BYTES) {
			await reader.cancel().catch(() => undefined);
			throw new Error("claude-mem worker response exceeded its byte budget");
		}
		chunks.push(value);
	}
	const text = Buffer.concat(chunks, total).toString("utf8");
	return JSON.parse(text) as unknown;
}

async function workerJson(settings: Settings, deps: Deps, path: string): Promise<unknown> {
	if (!settings.workerToken) throw new Error("claude-mem worker token is not configured");
	const response = await deps.fetch(`${settings.workerUrl}${path}`, {
		headers: { "x-claude-mem-token": settings.workerToken },
		redirect: "error",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`claude-mem worker answered ${response.status} to ${path.split("?")[0]}`);
	return await boundedJson(response);
}

/**
 * The token authenticates this collector to the worker, not the worker to it. Before the token is ever sent,
 * probe unauthenticated: the real token-enabled worker refuses (401/403), while a stand-in bound to the port
 * that serves anyone freely is refused here instead of receiving the credential. This cannot prove identity
 * against a stand-in that mimics the refusal; it removes the harvest-from-an-open-port case.
 */
async function verifyWorker(settings: Settings, deps: Deps): Promise<void> {
	if (!settings.verifyWorker) return;
	const response = await deps.fetch(`${settings.workerUrl}/api/projects`, {
		redirect: "error",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (response.status !== 401 && response.status !== 403) {
		throw new Error(`claude-mem worker answered ${response.status} unauthenticated; refusing to send it the worker token`);
	}
}

/** The claude-mem projects the operator mapped, as the worker spells them. Nothing else is ever read. */
async function mappedProjects(settings: Settings, deps: Deps): Promise<string[]> {
	const body = await workerJson(settings, deps, "/api/projects");
	if (!isRecord(body) || !Array.isArray(body["projects"])) throw new Error("claude-mem worker's project list is not the expected shape");
	return body["projects"].filter((name): name is string => typeof name === "string" && repoFor(name, settings.projects) !== null).sort();
}

interface FeedPage {
	items: unknown[];
	hasMore: boolean;
	nextCursor: unknown;
}

/** One validated feed page. The byte budget in `workerJson` bounds the body before this shape check runs. */
async function fetchPage(settings: Settings, deps: Deps, feed: FeedName, filter: Record<string, string>, cursor: string): Promise<FeedPage> {
	const query = new URLSearchParams({ ...filter, limit: String(PAGE_SIZE), cursor });
	const body = await workerJson(settings, deps, `${FEED_PATHS[feed]}?${query}`);
	if (!isRecord(body) || !Array.isArray(body["items"])) throw new Error(`claude-mem worker's ${feed} feed is not the expected shape`);
	if (body["items"].length > MAX_PAGE_ITEMS) throw new Error(`claude-mem worker's ${feed} feed exceeded its page, row or time budget`);
	return { items: body["items"], hasMore: body["hasMore"] === true, nextCursor: body["nextCursor"] };
}

/** The next cursor, or a throw: hasMore without a usable cursor would silently skip unfetched rows; a repeated one loops. */
function nextCursor(feed: FeedName, page: FeedPage, seen: ReadonlySet<string>): string {
	const next = page.nextCursor;
	if (typeof next !== "string" || next === "" || seen.has(next)) throw new Error(`claude-mem worker's ${feed} feed says hasMore without a usable nextCursor`);
	return next;
}

/** The items of one feed query, a page at a time, newest first. Budget overrun throws (fail closed; used for lookups). */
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
		const page = await fetchPage(settings, deps, feed, filter, cursor);
		rowCount += page.items.length;
		yield page.items;
		if (!page.hasMore) return;
		cursor = nextCursor(feed, page, seenCursors);
		seenCursors.add(cursor);
	}
}

/**
 * Rows of one project's feed newer than `floor` and not yet handled, oldest first. The budget counts only
 * not-yet-handled rows (pages holding at least one, and the rows collected): already-done pages are scanned
 * past without spending it, so a backlog larger than one budget is forwarded chunk by chunk across passes
 * instead of starving on the identical newest-first fetch. `truncated` says more may remain; the caller then
 * keeps its floor put so the next pass rescans past the done rows to the rest.
 */
async function newRows(settings: Settings, deps: Deps, feed: FeedName, project: string, floor: number, done: Record<string, number>): Promise<{ rows: FeedRow[]; truncated: boolean }> {
	const byKey = new Map<string, FeedRow>();
	let cursor = "";
	const seenCursors = new Set<string>([cursor]);
	let candidatePages = 0;
	let truncated = false;
	const started = Date.now();
	for (;;) {
		if (Date.now() - started > MAX_FEED_MS) {
			truncated = true;
			break;
		}
		const page = await fetchPage(settings, deps, feed, { project }, cursor);
		let reachedFloor = false;
		let pageHasCandidate = false;
		for (const item of page.items) {
			const row = parseRow(feed, item);
			if (row === null) continue;
			if (row.at < floor) reachedFloor = true;
			else if (done[String(row.id)] !== row.at) {
				pageHasCandidate = true;
				byKey.set(`${row.id}:${row.at}`, row);
			}
		}
		if (pageHasCandidate) candidatePages += 1;
		if (reachedFloor || !page.hasMore) break;
		if (byKey.size >= MAX_ROWS_PER_FEED || candidatePages >= MAX_PAGES) {
			truncated = true;
			break;
		}
		cursor = nextCursor(feed, page, seenCursors);
		seenCursors.add(cursor);
	}
	return { rows: [...byKey.values()].sort((a, b) => a.at - b.at || a.id - b.id), truncated };
}

/**
 * Whether claude-mem holds a `sensitive` observation for the session, however long ago this collector handled it:
 * a summary usually arrives passes after the observations it distils.
 */
/**
 * Fail closed on the raw item: a `sensitive` row `parseRow` rejects (bad id, epoch or project) still counts
 * whenever its session matches or is absent, so an unparseable sensitive observation cannot slip a summary past.
 */
function rawSensitive(item: unknown, sessionId: string): boolean {
	if (!isRecord(item) || typeof item["type"] !== "string" || item["type"].trim().toLowerCase() !== "sensitive") return false;
	const rawSession = typeof item["content_session_id"] === "string" ? item["content_session_id"].trim() : "";
	return rawSession === "" || rawSession === sessionId;
}

async function sessionHasSensitive(settings: Settings, deps: Deps, projects: readonly string[], sessionId: string): Promise<boolean> {
	// Only mapped spellings are asked (plus one session-only query, which reaches a spelling no mapped project
	// names); row-supplied project names are never used as queries. Any failure throws and holds the summary.
	const filters: Array<Record<string, string>> = [{ contentSessionId: sessionId }, ...projects.map((project) => ({ project, contentSessionId: sessionId }))];
	for (const filter of filters) {
		for await (const items of pages(settings, deps, "observations", filter)) {
			const sensitive = items.some((item) => {
				if (rawSensitive(item, sessionId)) return true;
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
		await verifyWorker(settings, deps);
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
				if (held.high > now) held.high = now;
				// A project first seen now (a new worktree) still starts at `since`: a later floor would drop the
				// rows it gained between two passes.
				const floor = Math.max(state.since, held.high - OVERLAP_MS);
				const fetched = await newRows(settings, deps, feed, project, floor, held.done);
				for (const row of fetched.rows) {
					// Cheap skip checks first: a row that will not be written (wrong repository, unmapped,
					// unknown platform, empty, instruction-like) never triggers a sensitive-session lookup.
					const preliminary =
						repoFor(row.project, settings.projects) !== repoFor(project, settings.projects)
							? ({ kind: "skip", reason: "unmapped-project" } as const)
							: mapRow(row, settings.projects);
					let mapped = preliminary;
					if (preliminary.kind === "write" && feed === "summaries") {
						const withheld = new Set<string>();
						if (row.sessionId === null) {
							// No session linkage means no sensitive check is possible: withhold (fail closed).
							withheld.add("");
						} else {
							const sensitive = sensitiveBySession.get(row.sessionId) ?? (await sessionHasSensitive(settings, deps, projects, row.sessionId));
							sensitiveBySession.set(row.sessionId, sensitive);
							if (sensitive) withheld.add(row.sessionId);
						}
						mapped = mapRow(row, settings.projects, withheld);
					}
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
					// Clamp to now, never a future row time: same-host skew must not poison the floor. When the
					// fetch was truncated, keep the high-water put so older unhandled rows stay above the floor
					// and the next pass scans past these done rows to them.
					if (!fetched.truncated) held.high = Math.max(held.high, Math.min(row.at, now));
					state.feeds[key] = held;
				}
				if (fetched.truncated) report.blocked.push(`${key}: pagination budget reached; handled rows are done and the rest resumes on the next pass`);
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
