/**
 * Presence & attention (Substrate 40 F1, SPE-51522): agents publish what they are working on right now
 * (repository, files, one line of intent) and anyone can ask "who is working on this?" before touching it.
 *
 * Presence is advisory and in-process. It extends `session_registry` (which already answers "who touches which
 * file" from leases, live bindings and worktrees) with the half the registry never had: an explicit, published
 * focus. Nothing here is persisted: a restart empties the board and the reply says so (`degraded`), the same
 * way the registry degrades to last-known instead of refusing. No Postgres migration, no new store.
 *
 * A focus may carry the agent's work items (its todo list). Such an entry lives longer, each item remembers since when
 * its text and status have been unchanged, and `who` derives from that whether the session is making progress.
 *
 * This module is pure apart from the injected clock: the board, the bounds and the file-overlap rule test
 * without a service. The tool gates (flag, authenticated surface, repository grant, redaction) live in
 * `Substrate.presencePublish` and `Substrate.presenceWho`.
 */
import type { WorkItemStatus } from "@continuum/kernel";
import { envFlag } from "./env-flag.ts";
import type { Surface } from "./types.ts";
import { DEFAULT_WORK_STALL_MS } from "./work-drift.ts";

/** `SUBSTRATE_PRESENCE`, `SUBSTRATE_PRESENCE_TTL_S` and `SUBSTRATE_PRESENCE_WORK_TTL_S` (entries with work items). Off by default; only 1, true, yes or on switch it on, so a typo never does. */
export interface PresenceSettings {
	enabled: boolean;
	ttlS: number;
	workTtlS: number;
}

export const DEFAULT_PRESENCE_TTL_S = 900;
export const DEFAULT_PRESENCE_WORK_TTL_S = 14_400;
export const PRESENCE_TTL_MIN_S = 30;
export const PRESENCE_TTL_MAX_S = 86_400;

/** Bounds on one published focus. They keep a board a caller can write to from growing past a fixed size. */
export const PRESENCE_MAX_FILES = 50;
export const PRESENCE_MAX_FILE_LENGTH = 300;
export const PRESENCE_MAX_INTENT = 280;
export const PRESENCE_MAX_PER_SURFACE = 20;
export const PRESENCE_MAX_TOTAL = 500;
export const PRESENCE_MAX_ITEMS = 30;
export const PRESENCE_MAX_ITEM_ID = 64;
export const PRESENCE_MAX_ITEM_TEXT = 300;

function ttlFromEnv(value: string | undefined, fallback: number): number {
	const raw = Number(value?.trim());
	const ttl = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : fallback;
	return Math.min(PRESENCE_TTL_MAX_S, Math.max(PRESENCE_TTL_MIN_S, ttl));
}

export function presenceFromEnv(env: Record<string, string | undefined> = process.env): PresenceSettings {
	return {
		enabled: envFlag(env.SUBSTRATE_PRESENCE),
		ttlS: ttlFromEnv(env.SUBSTRATE_PRESENCE_TTL_S, DEFAULT_PRESENCE_TTL_S),
		workTtlS: ttlFromEnv(env.SUBSTRATE_PRESENCE_WORK_TTL_S, DEFAULT_PRESENCE_WORK_TTL_S),
	};
}

/** How long a publication lives: work items change rarely, so an entry with unfinished ones outlives a bare focus or a finished list. */
export function presenceTtlS(settings: PresenceSettings, items: readonly WorkItemInput[]): number {
	return items.some((item) => item.status !== "completed") ? settings.workTtlS : settings.ttlS;
}

export interface WorkItemInput {
	id: string;
	text: string;
	status: WorkItemStatus;
}

export interface PresenceItem extends WorkItemInput {
	/** When this item's text or status last changed; a republish of the same item keeps it. */
	since: string;
}

export type PresenceState = "active" | "drifting" | "done" | "idle";

const isWorkStatus = (value: unknown): value is WorkItemStatus => value === "pending" || value === "in_progress" || value === "completed" || value === "blocked";

/** Validates the `items` of a publish request. Absent means none. Text is not redacted here: the service does that. */
export function readWorkItems(raw: unknown): { ok: true; items: WorkItemInput[] } | { ok: false; problem: string } {
	if (raw === undefined) return { ok: true, items: [] };
	if (!Array.isArray(raw) || raw.length > PRESENCE_MAX_ITEMS) return { ok: false, problem: `items must be an array of at most ${PRESENCE_MAX_ITEMS} work items` };
	const items: WorkItemInput[] = [];
	const ids = new Set<string>();
	for (const entry of raw as unknown[]) {
		if (typeof entry !== "object" || entry === null || !("id" in entry) || !("text" in entry) || !("status" in entry)) return { ok: false, problem: "each work item needs id, text and status" };
		const { id, text, status } = entry;
		if (typeof id !== "string" || id === "" || id.length > PRESENCE_MAX_ITEM_ID) return { ok: false, problem: `a work item id must be 1 to ${PRESENCE_MAX_ITEM_ID} characters` };
		if (typeof text !== "string" || text.length > PRESENCE_MAX_ITEM_TEXT) return { ok: false, problem: `a work item text must be at most ${PRESENCE_MAX_ITEM_TEXT} characters` };
		if (!isWorkStatus(status)) return { ok: false, problem: "a work item status is pending, in_progress, completed or blocked" };
		if (ids.has(id)) return { ok: false, problem: "work item ids must be unique" };
		ids.add(id);
		items.push({ id, text, status });
	}
	return { ok: true, items };
}

/**
 * `drifting`: an in_progress item has been unchanged for `stallMs`. `active`: something is in progress, or the entry
 * carries no items (a published focus is someone at work). `done`: every item is completed. `idle`: nothing is in progress.
 */
export function derivePresenceState(items: readonly PresenceItem[], nowMs: number, stallMs: number): PresenceState {
	if (items.length === 0) return "active";
	let active = false;
	for (const item of items) {
		if (item.status !== "in_progress") continue;
		if (nowMs - Date.parse(item.since) >= stallMs) return "drifting";
		active = true;
	}
	if (active) return "active";
	return items.every((item) => item.status === "completed") ? "done" : "idle";
}

/** One published focus. `files` are repository-relative paths; a path ending in `/` names a directory. */
export interface PresenceEntry {
	surface: Surface;
	session_id: string;
	repo: string;
	files: readonly string[];
	intent: string;
	items: readonly PresenceItem[];
	/** The publisher's live-steering `ls_…` handle, when its `session_id` is a host id. Never shown to readers. */
	steering_session_id?: string;
	published_at: string;
	expires_at: string;
}

export interface PresenceInput {
	repo: string;
	session_id: string;
	files: readonly string[];
	intent: string;
	/** Replaces the whole list; absent publishes none. */
	items?: readonly WorkItemInput[];
	/** See `PresenceEntry.steering_session_id`. */
	steering_session_id?: string;
}

export type PublishOutcome = { ok: true; entry: PresenceEntry } | { ok: false; reason: "surface-capacity" | "board-capacity" };

/** A repository-relative path in one spelling: forward slashes, no leading `./` or `/`, no empty segments. */
export function normalizePresencePath(path: string): string {
	const slashed = path.trim().replaceAll("\\", "/");
	const directory = slashed.endsWith("/");
	const parts = slashed.split("/").filter((part) => part !== "" && part !== ".");
	if (parts.length === 0) return "";
	return directory ? `${parts.join("/")}/` : parts.join("/");
}

/** True when two normalized paths are the same file, or one is a directory that holds the other. */
export function pathsOverlap(a: string, b: string): boolean {
	if (a === "" || b === "") return false;
	if (a === b) return true;
	if (a.endsWith("/") && b.startsWith(a)) return true;
	return b.endsWith("/") && a.startsWith(b);
}

/** The paths of `held` that overlap any of `wanted`, in `held` order. */
export function overlappingFiles(held: readonly string[], wanted: readonly string[]): string[] {
	return held.filter((file) => wanted.some((query) => pathsOverlap(file, query)));
}

export interface PresenceQuery {
	repo?: string | null;
	files?: readonly string[];
	/** Repositories the caller may read (lower-case); `null` or undefined means every repository. */
	repos?: readonly string[] | null;
}

export interface PresenceHolder extends PresenceEntry {
	/** The held paths that overlap the queried files; empty when no files were queried. */
	overlap: readonly string[];
	state: PresenceState;
}

const keyOf = (surface: string, sessionId: string): string => `${surface}\u0000${sessionId}`;

/**
 * The in-process board. An entry is owned by the surface that published it: the key is (surface, session_id), so
 * one surface can never overwrite or clear another's focus. Expired entries are dropped on every read and write.
 */
export class PresenceBoard {
	private readonly entries = new Map<string, PresenceEntry>();

	constructor(
		private readonly now: () => number = Date.now,
		private readonly stallMs: number = DEFAULT_WORK_STALL_MS,
	) {}

	publish(surface: Surface, input: PresenceInput, ttlS: number): PublishOutcome {
		this.prune();
		const key = keyOf(surface, input.session_id);
		const previous = this.entries.get(key);
		if (previous === undefined) {
			if (this.entries.size >= PRESENCE_MAX_TOTAL) return { ok: false, reason: "board-capacity" };
			if (this.countFor(surface) >= PRESENCE_MAX_PER_SURFACE) return { ok: false, reason: "surface-capacity" };
		}
		const at = this.now();
		const since = new Date(at).toISOString();
		const held = new Map(previous?.items.map((item) => [item.id, item]));
		const items = (input.items ?? []).map(({ id, text, status }): PresenceItem => {
			const before = held.get(id);
			return { id, text, status, since: before !== undefined && before.text === text && before.status === status ? before.since : since };
		});
		const entry: PresenceEntry = {
			surface,
			session_id: input.session_id,
			repo: input.repo,
			files: input.files,
			intent: input.intent,
			items,
			...(input.steering_session_id === undefined ? {} : { steering_session_id: input.steering_session_id }),
			published_at: since,
			expires_at: new Date(at + ttlS * 1000).toISOString(),
		};
		this.entries.set(key, entry);
		return { ok: true, entry };
	}

	/** The live entry of the caller's own session, if any. */
	entry(surface: Surface, sessionId: string): PresenceEntry | undefined {
		this.prune();
		return this.entries.get(keyOf(surface, sessionId));
	}

	/**
	 * Restores stall clocks from the stored focus after a restart. `publishedAt` is the first publish since the board held
	 * nothing: an item still stamped with it has not changed since, so a matching stored item's earlier `since` still holds.
	 */
	carryClocks(surface: Surface, sessionId: string, publishedAt: string, stored: readonly PresenceItem[]): void {
		const live = this.entry(surface, sessionId);
		if (live === undefined) return;
		const held = new Map(stored.map((item) => [item.id, item]));
		const first = Date.parse(publishedAt);
		const items = live.items.map((item) => {
			if (item.since !== publishedAt) return item;
			const before = held.get(item.id);
			if (before === undefined || before.text !== item.text || before.status !== item.status || !(Date.parse(before.since) < first)) return item;
			return { ...item, since: before.since };
		});
		this.entries.set(keyOf(surface, sessionId), { ...live, items });
	}

	/** Retracts the caller's own focus for a session. Returns whether anything was removed. */
	clear(surface: Surface, sessionId: string): boolean {
		this.prune();
		return this.entries.delete(keyOf(surface, sessionId));
	}

	/** Live holders matching the query, most recently published first. */
	who(query: PresenceQuery): PresenceHolder[] {
		this.prune();
		const repo = query.repo?.toLowerCase() ?? null;
		const wanted = (query.files ?? []).map(normalizePresencePath).filter((file) => file !== "");
		const holders: PresenceHolder[] = [];
		const at = this.now();
		for (const entry of this.entries.values()) {
			const entryRepo = entry.repo.toLowerCase();
			if (repo !== null && entryRepo !== repo) continue;
			if (query.repos !== null && query.repos !== undefined && !query.repos.includes(entryRepo)) continue;
			const overlap = wanted.length === 0 ? [] : overlappingFiles(entry.files, wanted);
			if (wanted.length > 0 && overlap.length === 0) continue;
			holders.push({ ...entry, overlap, state: derivePresenceState(entry.items, at, this.stallMs) });
		}
		return holders.sort((a, b) => (a.published_at === b.published_at ? 0 : a.published_at < b.published_at ? 1 : -1));
	}

	private countFor(surface: string): number {
		let count = 0;
		for (const entry of this.entries.values()) if (entry.surface === surface) count += 1;
		return count;
	}

	private prune(): void {
		const at = this.now();
		for (const [key, entry] of this.entries) if (Date.parse(entry.expires_at) <= at) this.entries.delete(key);
	}
}
