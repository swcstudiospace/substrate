/**
 * Phase 102 F3 — Greptime event-driven doc refresh.
 *
 * File/change events in Greptime `agent_events` trigger debounced, coalesced
 * re-ingest of the affected docs. The poll loop reads forward-only from a
 * durable file-backed cursor (survives restarts), bursts for one doc collapse
 * to a single re-ingest inside a per-doc window, and a doc that spends its
 * attempts is held in a durable file beside the cursor ({@link HeldDocStore})
 * until a later change or an explicit retry refreshes it — nothing is silently
 * dropped.
 *
 * Single-writer rule: the actual re-ingest goes through the F1 ingest writer
 * (`executeIngest` in `packages/cli/src/corpus/ingest.ts`) and nothing else.
 * This module never touches LightRAG directly: production wires F1's
 * `executeIngest` (adapted to one doc) in as the injected `IngestFn`, and
 * tests inject a recording fake. Reads are fail-open: a Greptime failure
 * resolves to `held`, the cursor does not advance, and no ingest is attempted.
 *
 * F5 handoff: every finished doc yields a {@link RefreshOutcome}
 * (`docKey`, `outcome`, `cursor`, `attempts`) for F5 steering to consume.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { outboxBackoffMs } from "../outbox-file.ts";
import { redact } from "../redact.ts";

/** Greptime `agent_events` kinds that name a file/doc change. Everything else is ignored. */
export const FILE_CHANGE_KINDS = ["file.edit", "file-change"] as const;

/** Per-doc debounce window: bursts for one doc collapse to one re-ingest. */
export const DEFAULT_DEBOUNCE_WINDOW_MS = 60_000;
/** Bounded ingest attempts per doc before it is held. */
export const DEFAULT_REFRESH_MAX_ATTEMPTS = 5;
/** Retry pacing, mirroring the phase-76 event buffer discipline (`event-buffer.ts`). */
export const REFRESH_BACKOFF = { base: 2_000, cap: 300_000 } as const;
/** The longest failure reason kept on a held doc: enough to read, never a dump. */
const REASON_MAX = 300;

/** One affected doc at one Greptime position. */
export interface DocRefreshEvent {
	docKey: string;
	cursor: number;
}

/** What F5 steering consumes per finished doc. */
export interface RefreshOutcome {
	docKey: string;
	outcome: "refreshed" | "dead-lettered";
	cursor: number;
	attempts: number;
}

/** Injectable Greptime read. `since` is the durable cursor; implementations return rows after it. */
export type GreptimeQuery = (sql: string, params: { since: number }) => Promise<Array<Record<string, unknown>>>;

export interface PollResult {
	/** Doc events mapped from file/change rows, in cursor order. Empty when held. */
	events: DocRefreshEvent[];
	/** Cursor to persist: the newest row seen, or `since` when held/empty. */
	cursor: number;
	/** True when the read failed and fail-open applied: cursor not advanced, no ingest. */
	held: boolean;
}

/** Narrow production shape for the one-doc plan handed to the F1 writer. */
export interface SingleDocRefreshPlan {
	docKey: string;
	cursor: number;
}

/**
 * The F1 writer interface. Production passes `executeIngest`
 * (`packages/cli/src/corpus/ingest.ts`) adapted to a single-doc plan; it is
 * the single writer — this module performs no other ingest-shaped write.
 */
export type IngestFn = (plan: SingleDocRefreshPlan) => Promise<void>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function stringField(row: Record<string, unknown>, name: string): string | null {
	const value = row[name];
	return typeof value === "string" && value.length > 0 ? value : null;
}

function numericField(row: Record<string, unknown>, name: string): number | null {
	const value = row[name];
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return null;
}

function payloadOf(row: Record<string, unknown>): Record<string, unknown> | null {
	const payload = row["payload"];
	if (isRecord(payload)) return payload;
	if (typeof payload === "string") {
		try {
			const parsed: unknown = JSON.parse(payload);
			return isRecord(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}
	return null;
}

/** Map one Greptime row to a doc event, or null when it is not a usable file/change row. */
export function rowToDocEvent(row: Record<string, unknown>): DocRefreshEvent | null {
	const kind = stringField(row, "kind");
	if (kind === null || !(FILE_CHANGE_KINDS as readonly string[]).includes(kind)) return null;
	const cursor = numericField(row, "cursor") ?? numericField(row, "ingested_at");
	if (cursor === null) return null;
	const payload = payloadOf(row);
	const base =
		stringField(row, "doc") ??
		stringField(row, "path") ??
		(payload !== null ? (stringField(payload, "doc") ?? stringField(payload, "path")) : null);
	if (base === null) return null;
	const repo = stringField(row, "repo");
	const docKey = repo !== null && !base.startsWith(`${repo}:`) ? `${repo}:${base}` : base;
	return { docKey, cursor };
}

/** Kind filter + mapping for a batch of Greptime rows, in cursor order. */
export function filterFileChangeKinds(rows: Array<Record<string, unknown>>): DocRefreshEvent[] {
	const events: DocRefreshEvent[] = [];
	for (const row of rows) {
		const event = rowToDocEvent(row);
		if (event !== null) events.push(event);
	}
	events.sort((a, b) => a.cursor - b.cursor);
	return events;
}

/**
 * Poll `agent_events` for file/change rows after `since`.
 * Fail-open: a throwing query resolves to `{ events: [], cursor: since, held: true }`.
 */
export async function pollAgentEvents(query: GreptimeQuery, opts: { since: number }): Promise<PollResult> {
	const kinds = FILE_CHANGE_KINDS.map((kind) => `'${kind}'`).join(", ");
	const sql =
		`SELECT * FROM "agent_events" WHERE "kind" IN (${kinds}) AND "ingested_at" > ${opts.since} ` +
		`ORDER BY "ingested_at" ASC LIMIT 500`;
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await query(sql, { since: opts.since });
	} catch (cause) {
		process.stderr.write(`[substrate] doc-refresh poll held: ${reasonOf(cause)}\n`);
		return { events: [], cursor: opts.since, held: true };
	}
	const events = filterFileChangeKinds(rows);
	let cursor = opts.since;
	for (const event of events) {
		if (event.cursor > cursor) cursor = event.cursor;
	}
	return { events, cursor, held: false };
}

/** Load the durable offset. Missing, unreadable, or malformed files fall back fail-open. */
export function loadCursor(path: string, fallback = 0): number {
	try {
		if (!existsSync(path)) return fallback;
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (isRecord(parsed)) {
			const cursor = parsed["cursor"];
			if (typeof cursor === "number" && Number.isFinite(cursor)) return cursor;
		}
		return fallback;
	} catch {
		return fallback;
	}
}

/** Atomic temp-file + rename, 0600 inside a 0700 directory. */
function writeAtomic(path: string, body: string): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, body, { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, path);
}

/** Persist the durable offset. */
export function storeCursor(path: string, cursor: number): void {
	try {
		writeAtomic(path, `${JSON.stringify({ cursor })}\n`);
	} catch (cause) {
		process.stderr.write(`[substrate] doc-refresh cursor store failed: ${reasonOf(cause)}\n`);
	}
}

export interface CoalescerOptions {
	windowMs?: number;
	now?: () => number;
}

/**
 * Per-doc debounce/coalesce. The first event for a doc opens its window;
 * later events inside the window only refresh the latest cursor — the burst
 * collapses to one due item. The window never restarts, so a hot doc still
 * goes due (no starvation).
 */
export class DebounceCoalescer {
	private readonly windowMs: number;
	private readonly now: () => number;
	private readonly pending = new Map<string, { firstAt: number; latest: DocRefreshEvent }>();

	constructor(options: CoalescerOptions = {}) {
		this.windowMs = options.windowMs ?? DEFAULT_DEBOUNCE_WINDOW_MS;
		this.now = options.now ?? Date.now;
	}

	observe(event: DocRefreshEvent): void {
		const existing = this.pending.get(event.docKey);
		if (existing === undefined) {
			this.pending.set(event.docKey, { firstAt: this.now(), latest: event });
		} else if (event.cursor > existing.latest.cursor) {
			existing.latest = event;
		}
	}

	/** Items whose window expired (latest cursor per doc), removed from the pending set. */
	due(): DocRefreshEvent[] {
		const at = this.now();
		const out: DocRefreshEvent[] = [];
		for (const [docKey, entry] of this.pending) {
			if (at - entry.firstAt >= this.windowMs) {
				out.push(entry.latest);
				this.pending.delete(docKey);
			}
		}
		return out;
	}

	/** The oldest (smallest) cursor still pending, or null when nothing is pending. The producer's no-loss rule stores its cursor one below this, so a pending event is always re-delivered after a restart. */
	oldestPendingCursor(): number | null {
		let oldest: number | null = null;
		for (const entry of this.pending.values()) {
			if (oldest === null || entry.latest.cursor < oldest) oldest = entry.latest.cursor;
		}
		return oldest;
	}

	/** Every pending item regardless of window, cleared. For shutdown drains. */
	flush(): DocRefreshEvent[] {
		const out: DocRefreshEvent[] = [];
		for (const entry of this.pending.values()) out.push(entry.latest);
		this.pending.clear();
		return out;
	}

	size(): number {
		return this.pending.size;
	}
}

function reasonOf(cause: unknown): string {
	// Redacted before it is capped: a cut through a secret would leave a prefix no rule matches.
	const text = redact(cause instanceof Error ? cause.message : String(cause));
	return text.length > REASON_MAX ? text.slice(0, REASON_MAX) : text;
}

/** A doc that spent its ingest attempts, with what a later retry needs. */
export interface HeldDoc extends DocRefreshEvent {
	attempts: number;
	lastReason: string;
	heldAt: string;
}

/** Where the held docs live: beside the cursor that moves past them. */
export function heldDocsPath(cursorPath: string): string {
	return `${dirname(cursorPath)}/doc-refresh-held.json`;
}

function isHeldDoc(value: unknown): value is HeldDoc {
	return (
		isRecord(value) &&
		typeof value["docKey"] === "string" &&
		typeof value["cursor"] === "number" &&
		typeof value["attempts"] === "number" &&
		typeof value["lastReason"] === "string" &&
		typeof value["heldAt"] === "string"
	);
}

/**
 * The durable set of held docs, one per doc key. Every call reads the file, so the service and the operator
 * command share it. A read or write failure throws: the producer then leaves the cursor where it is, and a
 * file that cannot be parsed is never overwritten.
 */
export class HeldDocStore {
	constructor(readonly path: string) {}

	list(): HeldDoc[] {
		let body: string;
		try {
			body = readFileSync(this.path, "utf8");
		} catch (cause) {
			if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw cause;
		}
		const parsed: unknown = JSON.parse(body);
		if (!Array.isArray(parsed) || !parsed.every(isHeldDoc)) throw new Error(`doc-refresh held file ${this.path} is not a list of held docs`);
		return parsed;
	}

	hold(doc: HeldDoc): void {
		this.withLock((assertHeld) => {
			const docs = [...this.list().filter((held) => held.docKey !== doc.docKey), doc];
			assertHeld();
			this.write(docs);
		});
	}

	release(docKey: string): void {
		if (!this.list().some((doc) => doc.docKey === docKey)) return;
		this.withLock((assertHeld) => {
			const held = this.list();
			const kept = held.filter((doc) => doc.docKey !== docKey);
			if (kept.length !== held.length) {
				assertHeld();
				this.write(kept);
			}
		});
	}

	private write(docs: HeldDoc[]): void {
		writeAtomic(this.path, `${JSON.stringify(docs)}\n`);
	}

	/**
	 * Run `fn` holding an exclusive lock file beside the held file, so the
	 * service producer and a separate CLI process cannot interleave their
	 * read-modify-write cycles and lose a held doc. A lock held by a live
	 * process is waited for briefly; a stale one (its holder died mid-write)
	 * is stolen. A lock that cannot be taken throws, like a held-file
	 * failure, so no caller advances past a doc that was not recorded.
	 */
	private withLock(fn: (assertHeld: () => void) => void): void {
		const lockPath = `${this.path}.lock`;
		mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
		const token = `${process.pid}:${randomUUID()}`;
		// Never busy-wait (Atomics.wait blocks the event loop of the long-lived
		// server): a contended lock fails fast like any held-file failure, so
		// the caller leaves its cursor put and retries next cycle. The critical
		// section is synchronous, so a lock older than the stale threshold is dead.
		for (;;) {
			try {
				const fd = openSync(lockPath, "wx", 0o600);
				try { writeFileSync(fd, token); } finally { closeSync(fd); }
				break;
			} catch (cause) {
				if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
				let retryNow = false;
				try {
					if (Date.now() - statSync(lockPath).mtimeMs > 10_000) {
						const stolen = readFileSync(lockPath, "utf8");
						const current = statSync(lockPath);
						if (Date.now() - current.mtimeMs > 10_000 && readFileSync(lockPath, "utf8") === stolen) {
							unlinkSync(lockPath);
							retryNow = true;
						}
					}
				} catch {
					retryNow = true;
				}
				if (retryNow) continue;
				throw new Error(`doc-refresh held file ${this.path} is locked`);
			}
		}
		const assertHeld = (): void => {
			if (readFileSync(lockPath, "utf8") !== token) throw new Error(`doc-refresh held file ${this.path} lock was stolen`);
			const now = new Date();
			utimesSync(lockPath, now, now);
		};
		try {
			fn(assertHeld);
		} finally {
			try {
				// Ownership token: never unlink another holder's recreated lock.
				if (readFileSync(lockPath, "utf8") === token) unlinkSync(lockPath);
			} catch {
				// A stolen lock is already gone.
			}
		}
	}
}

export interface RefresherOptions {
	ingest: IngestFn;
	held: HeldDocStore;
	maxAttempts?: number;
	backoff?: { base: number; cap: number };
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
	random?: () => number;
}

/**
 * Re-ingest due docs through the injected F1 writer with bounded retries.
 * Backoff follows the `event-buffer.ts` discipline (`outboxBackoffMs`); when
 * the budget is spent the doc is held with its cursor, attempts and last
 * reason, and a later success releases it. Never throws for ingest failures:
 * every doc ends `refreshed` or `dead-lettered` (held). A held-file failure
 * does throw, so the caller never moves past a doc that was not recorded.
 */
export class DocRefresher {
	private readonly ingest: IngestFn;
	private readonly held: HeldDocStore;
	private readonly maxAttempts: number;
	private readonly backoff: { base: number; cap: number };
	private readonly sleep: (ms: number) => Promise<void>;
	private readonly now: () => number;
	private readonly random: () => number;

	constructor(options: RefresherOptions) {
		this.ingest = options.ingest;
		this.held = options.held;
		this.maxAttempts = options.maxAttempts ?? DEFAULT_REFRESH_MAX_ATTEMPTS;
		this.backoff = options.backoff ?? { base: REFRESH_BACKOFF.base, cap: REFRESH_BACKOFF.cap };
		this.sleep = options.sleep ?? (async (ms: number) => {
			const { promise, resolve } = Promise.withResolvers<void>();
			setTimeout(resolve, ms);
			await promise;
		});
		this.now = options.now ?? Date.now;
		this.random = options.random ?? Math.random;
	}

	async refreshDoc(docKey: string, cursor: number): Promise<RefreshOutcome> {
		let attempts = 0;
		let lastReason = "";
		for (;;) {
			attempts += 1;
			try {
				await this.ingest({ docKey, cursor });
				break;
			} catch (cause) {
				lastReason = reasonOf(cause);
				if (attempts >= this.maxAttempts) {
					this.held.hold({ docKey, cursor, attempts, lastReason, heldAt: new Date(this.now()).toISOString() });
					return { docKey, outcome: "dead-lettered", cursor, attempts };
				}
				await this.sleep(outboxBackoffMs(attempts - 1, this.backoff, this.random));
			}
		}
		// A release failure propagates (release is a no-op when nothing was held):
		// otherwise the stale entry would be re-ingested by --retry-held while the
		// caller advances its cursor past it. The cycle then stays held.
		this.held.release(docKey);
		return { docKey, outcome: "refreshed", cursor, attempts };
	}

	/** Refresh every due item in order; each item is independent (see `refreshDoc`). */
	async refreshDue(items: DocRefreshEvent[]): Promise<RefreshOutcome[]> {
		const outcomes: RefreshOutcome[] = [];
		for (const item of items) {
			outcomes.push(await this.refreshDoc(item.docKey, item.cursor));
		}
		return outcomes;
	}
}
