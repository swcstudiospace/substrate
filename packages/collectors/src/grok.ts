#!/usr/bin/env bun
/**
 * Grok Build collector.
 *
 * Tails `~/.grok/sessions/<urlencoded-cwd>/<session-uuid>/events.jsonl` and
 * forwards the meaningful events to the substrate.
 *
 *   bun packages/collectors/src/grok.ts --once      one pass (systemd timer)
 *   bun packages/collectors/src/grok.ts --watch     poll every 5s
 *   bun packages/collectors/src/grok.ts --once --backfill   include history
 *
 * A file seen for the first time starts at EOF. There are 89 sessions and
 * ~65,000 historical events on this host; replaying them would say nothing
 * about what is happening now and would bury every brief. `--backfill`
 * overrides that when the history is actually wanted.
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord } from "../../cli/src/guards.ts";
import { decodeSessionCwd, isKnownGrokType, mapGrokEvent, type GrokEvent } from "./grok-map.ts";
import { COUNTERS_KEY, countOutcome, drainEventSpool, emptyCounters, postEvent, prepareEvent, type EmitCounters } from "./emit.ts";
import { collectorHost, FormatDrift, httpPlane, mirrorCheckpoint, postKeyed, restoreCheckpoint, serveRescans, SourceLease, type Plane, type RescanRange, type Resent } from "./plane.ts";
import { branchFor, repoSlug } from "./git-context.ts";

const POLL_MS = 5000;
/** This many failed posts in a row is an outage: the pass stops instead of trying every line and log. */
const OUTAGE_FAILURES = 3;
/** One line per status and server error, not one per event. A busy session must not flood the unit log. */
export const REFUSAL_LOG_INTERVAL_MS = 60_000;

function sessionsDir(): string {
	return process.env.GROK_SESSIONS_DIR ?? `${process.env.HOME ?? "/root"}/.grok/sessions`;
}

function stateFile(): string {
	return process.env.SUBSTRATE_COLLECTOR_STATE ?? "/var/lib/substrate/grok-offsets.json";
}

type Offsets = Record<string, number | EmitCounters>;

function loadOffsets(): Offsets {
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(stateFile(), "utf8")) as unknown;
	} catch {
		return {};
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
	const offsets: Offsets = {};
	for (const [key, value] of Object.entries(raw)) {
		// The live flat path-to-offset map keeps working: only finite numbers
		// survive as offsets, and the counters live under their reserved key.
		if (key === COUNTERS_KEY) {
			if (typeof value === "object" && value !== null) offsets[key] = value as EmitCounters;
			continue;
		}
		if (typeof value === "number" && Number.isFinite(value)) offsets[key] = value;
	}
	return offsets;
}

/** The cumulative outcome counters in a state file, created on first use. */
function countersOf(offsets: Offsets): EmitCounters {
	const found = offsets[COUNTERS_KEY];
	const counters = typeof found === "object" && found !== null ? (found as EmitCounters) : emptyCounters();
	for (const key of ["stored", "refused", "failed"] as const) {
		if (typeof counters[key] !== "number" || !Number.isFinite(counters[key])) counters[key] = 0;
	}
	offsets[COUNTERS_KEY] = counters;
	return counters;
}

function saveOffsets(offsets: Offsets): void {
	try {
		mkdirSync(dirname(stateFile()), { recursive: true });
		writeFileSync(stateFile(), JSON.stringify(offsets));
	} catch (cause) {
		process.stderr.write(`[grok-collector] cannot persist offsets: ${String(cause)}\n`);
	}
}

interface SessionLog {
	path: string;
	sessionId: string;
	cwd: string | null;
}

function findSessionLogs(): SessionLog[] {
	const logs: SessionLog[] = [];
	let cwdDirs: string[];
	try {
		cwdDirs = readdirSync(sessionsDir());
	} catch {
		return logs;
	}
	for (const cwdDir of cwdDirs) {
		let sessionDirs: string[];
		try {
			sessionDirs = readdirSync(join(sessionsDir(), cwdDir));
		} catch {
			continue;
		}
		for (const sessionId of sessionDirs) {
			const path = join(sessionsDir(), cwdDir, sessionId, "events.jsonl");
			if (existsSync(path)) logs.push({ path, sessionId, cwd: decodeSessionCwd(cwdDir) });
		}
	}
	return logs;
}

const refusalLoggedAt = new Map<string, number>();
/** A burst of distinct reasons cannot grow the map without bound. */
const REFUSAL_CACHE_LIMIT = 32;

/** Forget the rate limit. Tests call this; the collector does not. */
export function resetEmitRefusalLog(): void {
	refusalLoggedAt.clear();
}

/**
 * The part of a server error that stays put when the rejected value changes.
 *
 * `invalid ts: 1` and `invalid ts: 2` are one reason. Keying the rate limit on
 * the whole message would log every one of them and keep a map entry for each.
 */
function refusalReason(error: string): string {
	const colon = error.indexOf(":");
	return (colon === -1 ? error : error.slice(0, colon)).trim();
}

/**
 * One stderr line for a refused emit: status and the server's error, never the
 * event we posted. Repeat refusals of the same status and reason are swallowed
 * until the interval passes, so a rejected backlog cannot fill the log.
 *
 * Returns whether a line was written.
 */
export function logEmitRefusal(
	status: number,
	error: string | undefined,
	now = Date.now(),
	write: (line: string) => void = (line) => {
		process.stderr.write(line);
	},
): boolean {
	for (const [key, at] of refusalLoggedAt) {
		if (now - at >= REFUSAL_LOG_INTERVAL_MS) refusalLoggedAt.delete(key);
	}
	const safe = (error ?? "").replace(/[\r\n]/g, " ").slice(0, 200);
	const key = `${status}\n${refusalReason(safe)}`;
	const previous = refusalLoggedAt.get(key);
	if (previous !== undefined && now - previous < REFUSAL_LOG_INTERVAL_MS) return false;
	if (refusalLoggedAt.size >= REFUSAL_CACHE_LIMIT) {
		let oldestKey: string | null = null;
		let oldestAt = Infinity;
		for (const [cached, at] of refusalLoggedAt) {
			if (at < oldestAt) {
				oldestKey = cached;
				oldestAt = at;
			}
		}
		if (oldestKey !== null) refusalLoggedAt.delete(oldestKey);
	}
	refusalLoggedAt.set(key, now);
	write(`[grok-collector] substrate refused emit: status=${status}${safe ? ` error=${safe}` : ""}\n`);
	return true;
}

/**
 * The idempotency key for one source line: file, session, the offset the line
 * starts at and the line's own bytes. A re-read of the same line yields the same
 * key, and a truncated-and-rewritten log (Grok rotates by truncating) cannot
 * reuse an offset for different content, because the content is part of it.
 */
export function grokEventKey(path: string, sessionId: string, offset: number, line: string): string {
	return `gk1:${createHash("sha256").update(JSON.stringify([path, sessionId, offset, line])).digest("hex")}`;
}

/** The types of the GrokEvent fields mapGrokEvent reads; a field of another type is treated as absent. */
const GROK_FIELD_TYPES: Record<string, "string" | "number"> = {
	ts: "string",
	type: "string",
	tool_name: "string",
	outcome: "string",
	duration_ms: "number",
	tool_call_id: "string",
	decision: "string",
	wait_ms: "number",
	session_id: "string",
	turn_number: "number",
	model_id: "string",
	server_name: "string",
	error_message: "string",
};

/** One events.jsonl line as an event, or null when it is not a JSON object. */
function parseGrokEvent(line: string, drift?: FormatDrift): GrokEvent | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		drift?.note("-", "unparsable", []);
		return null;
	}
	if (!isRecord(parsed)) {
		drift?.note("-", "unparsable", []);
		return null;
	}
	const type = typeof parsed["type"] === "string" ? parsed["type"] : "-";
	if (drift && Object.entries(parsed).some(([key, value]) => Object.hasOwn(GROK_FIELD_TYPES, key) && value !== null && typeof value !== GROK_FIELD_TYPES[key])) drift.note(type, "field-type", Object.keys(parsed));
	else if (drift && type !== "-" && !isKnownGrokType(type)) drift.note(type, "unknown-type", Object.keys(parsed));
	return Object.fromEntries(
		Object.entries(parsed).filter(([key, value]) => !Object.hasOwn(GROK_FIELD_TYPES, key) || typeof value === GROK_FIELD_TYPES[key]),
	);
}

/** The bytes of `path` between two byte offsets (fewer if the file shrank meanwhile). */
function readRange(path: string, from: number, to: number): Buffer {
	const fd = openSync(path, "r");
	try {
		const bytes = Buffer.allocUnsafe(to - from);
		let filled = 0;
		while (filled < bytes.length) {
			const got = readSync(fd, bytes, filled, bytes.length - filled, from + filled);
			if (got === 0) break;
			filled += got;
		}
		return bytes.subarray(0, filled);
	} finally {
		closeSync(fd);
	}
}

export async function pass(offsets: Offsets, backfill: boolean, drift?: FormatDrift): Promise<{ read: number; emitted: number }> {
	let read = 0;
	let emitted = 0;
	const counters = countersOf(offsets);
	let failures = 0;

	for (const log of findSessionLogs()) {
		let size: number;
		try {
			size = statSync(log.path).size;
		} catch {
			continue;
		}

		const atPath = offsets[log.path];
		const known = typeof atPath === "number" ? atPath : undefined;
		if (known === undefined) {
			// First sight: start at the end unless history was asked for.
			offsets[log.path] = backfill ? 0 : size;
			if (!backfill) continue;
		}
		let from = known ?? 0;
		// Grok rotates a log by truncating it; a shrunken file means start over.
		if (from > size) from = 0;
		if (from === size) continue;
		// During an outage the remaining logs are only registered above, not read.
		if (failures >= OUTAGE_FAILURES) continue;

		let bytes: Buffer;
		try {
			bytes = readRange(log.path, from, size);
		} catch {
			continue;
		}

		const cwd = log.cwd;
		const context = {
			sessionId: log.sessionId,
			repo: cwd ? repoSlug(cwd) : undefined,
			branch: cwd ? branchFor(cwd) : undefined,
		};

		// A trailing partial line is left for the next pass rather than dropped.
		let start = 0;
		while (failures < OUTAGE_FAILURES) {
			const newline = bytes.indexOf("\n", start);
			if (newline === -1) break;
			const lineStart = start;
			const at = from + lineStart;
			const line = bytes.toString("utf8", lineStart, newline);
			start = newline + 1;
			if (!line.trim()) continue;
			read++;
			const parsed = parseGrokEvent(line, drift);
			if (!parsed) continue;
			const rule = drift?.ruleFor(parsed.type ?? "-", Object.keys(parsed));
			if (rule?.action === "drop") continue;
			const mapped = mapGrokEvent(parsed, context);
			if (!mapped) continue;
			const event = rule?.kind === undefined ? mapped : { ...mapped, kind: rule.kind as typeof mapped.kind };
			// The shared emit never throws and records refusals itself; the
			// collector only counts the outcome and keeps its rate-limited
			// journal summary. Offsets advance either way: fail-open (D19-06),
			// except for a line that never reached the server.
			const outcome = await postEvent(event, {
				timeoutMs: 3000,
				collector: "grok",
				source: "grok",
				idempotencyKey: grokEventKey(log.path, log.sessionId, at, line),
			});
			countOutcome(counters, outcome);
			if (outcome.kind === "failed") {
				failures++;
				logEmitRefusal(outcome.status ?? 0, outcome.error ?? "unreachable");
				// Only a line the server never saw is sent again: a spooled one is replayed from the spool,
				// and after a reply (buffered, dead-lettered) or a timeout a second post would duplicate it.
				// Nothing after it is posted, so the next pass repeats no delivered line.
				if (!outcome.spooled && !outcome.maybeReceived && outcome.status === undefined && outcome.error === "unreachable") {
					start = lineStart;
					break;
				}
				continue;
			}
			failures = 0;
			if (outcome.kind === "stored") emitted++;
			else logEmitRefusal(outcome.status, outcome.error);
		}

		offsets[log.path] = from + start;
	}

	saveOffsets(offsets);
	return { read, emitted };
}

/** Replay parked events once, when the spool is on; says so on stdout only when something moved. */
async function replaySpool(): Promise<void> {
	const result = await drainEventSpool({ budgetMs: 10_000 });
	if (result.status === "off") return;
	const delivered = result.status === "ran" ? result.delivered : 0;
	const failed = result.status === "ran" ? result.readFailed || result.writeFailed : result.failure !== undefined;
	if (delivered > 0 || result.dropped > 0 || failed) {
		const left = result.status === "ran" ? `, left ${result.remaining}` : `, held ${result.reason}${result.remaining === null ? "" : `, left ${result.remaining}`}`;
		const note = failed ? " (spool read or write failed; see stderr)" : "";
		process.stdout.write(`[grok-collector] spool replayed ${delivered}, dropped ${result.dropped}${left}${note}\n`);
	}
}

/** Re-sends the lines of a log between two offsets under their original keys; the offsets stay where they are. */
export async function resendRange(range: RescanRange): Promise<Resent> {
	const log = findSessionLogs().find((candidate) => candidate.path === range.sourceId);
	if (log === undefined) return "missing";
	if (statSync(log.path).size < range.toOffset) return "truncated";
	const bytes = readRange(log.path, range.fromOffset, range.toOffset);
	const context = { sessionId: log.sessionId, repo: log.cwd ? repoSlug(log.cwd) : undefined, branch: log.cwd ? branchFor(log.cwd) : undefined };
	const keys: string[] = [];
	let linesRead = 0;
	let refused = 0;
	for (let start = 0, newline = bytes.indexOf("\n"); newline !== -1; start = newline + 1, newline = bytes.indexOf("\n", start)) {
		const line = bytes.toString("utf8", start, newline);
		const parsed = line.trim() ? parseGrokEvent(line) : null;
		if (line.trim()) linesRead += 1;
		const event = parsed ? mapGrokEvent(parsed, context) : null;
		if (!event) continue;
		const prepared = prepareEvent(event, { collector: "grok", idempotencyKey: grokEventKey(log.path, log.sessionId, range.fromOffset + start, line) });
		if (await postKeyed(event.surface, prepared.body)) keys.push(prepared.key);
		else refused += 1;
	}
	return { linesRead, keys, refused };
}

/** The data plane duties around one pass; null runs the pass as it always did. */
export interface PlaneDuties {
	readonly plane: Plane;
	readonly lease: SourceLease;
	readonly drift: FormatDrift;
}

export function planeDuties(): PlaneDuties | null {
	const plane = httpPlane("grok-build");
	return plane === null ? null : { plane, lease: new SourceLease(plane, collectorHost(), "grok", sessionsDir()), drift: new FormatDrift("grok") };
}

/** One pass under the source lease; null when another instance holds the source. */
export async function guardedPass(offsets: Offsets, backfill: boolean, duties: PlaneDuties | null, now: number = Date.now()): Promise<{ read: number; emitted: number } | null> {
	if (duties === null) return pass(offsets, backfill);
	const { plane, lease, drift } = duties;
	const state = await lease.tick(now);
	if (state === "refused") return null;
	if (state === "unleased") {
		process.stderr.write("[grok-collector] no data plane answer; this pass runs unleased\n");
		return pass(offsets, backfill, drift);
	}
	// No file position known means the state file is gone or new: resume from the mirror rather than the end.
	if (Object.keys(offsets).every((key) => key === COUNTERS_KEY)) {
		const mirrored = await restoreCheckpoint(plane, lease, now);
		for (const [path, position] of Object.entries(mirrored ?? {})) offsets[path] = Number(position);
	}
	await drift.flush(plane, now);
	const round = await pass(offsets, backfill, drift);
	await mirrorCheckpoint(plane, lease, Object.fromEntries(Object.entries(offsets).flatMap(([path, at]) => (typeof at === "number" ? [[path, String(at)]] : []))), now);
	await serveRescans(plane, lease, resendRange, now);
	await drift.flush(plane, now);
	return round;
}

/** One `--watch` iteration. A failed pass is journalled; it never ends the loop. */
export async function watchRound(offsets: Offsets, duties: PlaneDuties | null = null): Promise<void> {
	try {
		const round = await guardedPass(offsets, false, duties);
		if (round === null) return;
		if (round.emitted > 0) process.stdout.write(`[grok-collector] emitted ${round.emitted}\n`);
		await replaySpool();
	} catch (cause) {
		process.stderr.write(`[grok-collector] pass failed: ${String(cause)}\n`);
	}
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const backfill = args.includes("--backfill");
	const watch = args.includes("--watch");

	const offsets = loadOffsets();
	const duties = planeDuties();
	const first = await guardedPass(offsets, backfill, duties);
	if (first === null) {
		process.stderr.write("[grok-collector] another instance holds the source lease; nothing emitted\n");
		return;
	}
	process.stdout.write(`[grok-collector] read ${first.read} lines, emitted ${first.emitted}\n`);
	await replaySpool();

	if (watch) {
		process.stdout.write(`[grok-collector] watching ${sessionsDir()} every ${POLL_MS}ms\n`);
		for (;;) {
			await new Promise((resolve) => setTimeout(resolve, POLL_MS));
			await watchRound(offsets, duties);
		}
	}
	await duties?.lease.release();
}

if (import.meta.main) {
	await main();
}
