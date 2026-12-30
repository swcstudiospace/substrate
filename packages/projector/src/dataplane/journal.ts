/**
 * What a session's hooks remember between calls, one append-only JSON-lines file per surface and session: the calls
 * issued (their order is `call_seq`), those the server acknowledged, the session's trace carrier and the session it
 * replaced. Harnesses that run each hook as its own process share it through the file, so every write is one append.
 */
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Env } from "./client.ts";

export type JournalEntry =
	| { k: "call"; c: string; d: string }
	| { k: "ack"; c: string }
	| { k: "trace"; p: string; inherited: boolean }
	| { k: "prev"; s: string };

export interface JournalState {
	/** Call id to args digest and position from 1, in issue order. */
	calls: Map<string, { digest: string; seq: number }>;
	acked: Set<string>;
	trace: { traceparent: string; inherited: boolean } | null;
	previousSessionId: string | null;
}

/** Sessions whose parsed journal stays in memory, so a long-lived harness reads only what was appended. */
const MAX_CACHED = 64;
const cache = new Map<string, { state: JournalState; offset: number }>();

export function stateDir(env: Env): string {
	const base = env.XDG_STATE_HOME?.trim() || join(env.HOME?.trim() || homedir(), ".local", "state");
	return join(base, "substrate", "dataplane");
}

const name = (...parts: string[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

export const journalPath = (env: Env, surface: string, sessionId: string): string => join(stateDir(env), `${name(surface, sessionId)}.jsonl`);

export function appendJournal(path: string, entry: JournalEntry): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

/** A line this file's writers appended; anything else (a torn or foreign line) is skipped. */
function isEntry(value: unknown): value is JournalEntry {
	if (typeof value !== "object" || value === null || !("k" in value)) return false;
	if (value.k === "call") return "c" in value && typeof value.c === "string" && "d" in value && typeof value.d === "string";
	if (value.k === "ack") return "c" in value && typeof value.c === "string";
	if (value.k === "trace") return "p" in value && typeof value.p === "string" && "inherited" in value && typeof value.inherited === "boolean";
	return value.k === "prev" && "s" in value && typeof value.s === "string";
}

function apply(state: JournalState, line: string): void {
	let entry: unknown;
	try {
		entry = JSON.parse(line);
	} catch {
		return;
	}
	if (!isEntry(entry)) return;
	if (entry.k === "call") {
		if (!state.calls.has(entry.c)) state.calls.set(entry.c, { digest: entry.d, seq: state.calls.size + 1 });
	} else if (entry.k === "ack") state.acked.add(entry.c);
	else if (entry.k === "trace") state.trace ??= { traceparent: entry.p, inherited: entry.inherited };
	else if (entry.k === "prev") state.previousSessionId = entry.s;
}

export function loadJournal(path: string): JournalState {
	let held = cache.get(path);
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return { calls: new Map(), acked: new Set(), trace: null, previousSessionId: null };
	}
	try {
		const { size } = fstatSync(fd);
		if (held === undefined || size < held.offset) {
			held = { state: { calls: new Map(), acked: new Set(), trace: null, previousSessionId: null }, offset: 0 };
			if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value ?? "");
			cache.set(path, held);
		}
		if (size > held.offset) {
			const buffer = Buffer.alloc(size - held.offset);
			const read = readSync(fd, buffer, 0, buffer.length, held.offset);
			// Only whole lines: a line another process is still appending is read next time.
			const end = buffer.lastIndexOf(10, read - 1) + 1;
			for (const line of buffer.toString("utf8", 0, end).split("\n")) if (line !== "") apply(held.state, line);
			held.offset += end;
		}
		return held.state;
	} finally {
		closeSync(fd);
	}
}

/** The session a cleared one in `cwd` is remembered under, until the next session there takes it. */
const clearedPath = (env: Env, surface: string, cwd: string): string => join(stateDir(env), `cleared-${name(surface, cwd)}`);

export function rememberCleared(env: Env, surface: string, cwd: string, sessionId: string): void {
	const path = clearedPath(env, surface, cwd);
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	writeFileSync(path, sessionId, { mode: 0o600 });
}

export function takeCleared(env: Env, surface: string, cwd: string): string | null {
	const path = clearedPath(env, surface, cwd);
	try {
		const sessionId = readFileSync(path, "utf8");
		unlinkSync(path);
		return sessionId || null;
	} catch {
		return null;
	}
}
