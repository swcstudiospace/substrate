/**
 * Presence & attention (Substrate 40 F1, SPE-51522): agents publish what they are working on right now
 * (repository, files, one line of intent) and anyone can ask "who is working on this?" before touching it.
 *
 * Presence is advisory and in-process. It extends `session_registry` (which already answers "who touches which
 * file" from leases, live bindings and worktrees) with the half the registry never had: an explicit, published
 * focus. Nothing here is persisted: a restart empties the board and the reply says so (`degraded`), the same
 * way the registry degrades to last-known instead of refusing. No Postgres migration, no new store.
 *
 * This module is pure apart from the injected clock: the board, the bounds and the file-overlap rule test
 * without a service. The tool gates (flag, authenticated surface, repository grant, redaction) live in
 * `Substrate.presencePublish` and `Substrate.presenceWho`.
 */
import { envFlag } from "./env-flag.ts";
import type { Surface } from "./types.ts";

/** `SUBSTRATE_PRESENCE` and `SUBSTRATE_PRESENCE_TTL_S`. Off by default; only 1, true, yes or on switch it on, so a typo never does. */
export interface PresenceSettings {
	enabled: boolean;
	ttlS: number;
}

export const DEFAULT_PRESENCE_TTL_S = 900;
export const PRESENCE_TTL_MIN_S = 30;
export const PRESENCE_TTL_MAX_S = 86_400;

/** Bounds on one published focus. They keep a board a caller can write to from growing past a fixed size. */
export const PRESENCE_MAX_FILES = 50;
export const PRESENCE_MAX_FILE_LENGTH = 300;
export const PRESENCE_MAX_INTENT = 280;
export const PRESENCE_MAX_PER_SURFACE = 20;
export const PRESENCE_MAX_TOTAL = 500;

export function presenceFromEnv(env: Record<string, string | undefined> = process.env): PresenceSettings {
	const raw = Number(env.SUBSTRATE_PRESENCE_TTL_S?.trim());
	const ttl = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : DEFAULT_PRESENCE_TTL_S;
	return {
		enabled: envFlag(env.SUBSTRATE_PRESENCE),
		ttlS: Math.min(PRESENCE_TTL_MAX_S, Math.max(PRESENCE_TTL_MIN_S, ttl)),
	};
}

/** One published focus. `files` are repository-relative paths; a path ending in `/` names a directory. */
export interface PresenceEntry {
	surface: Surface;
	session_id: string;
	repo: string;
	files: readonly string[];
	intent: string;
	published_at: string;
	expires_at: string;
}

export interface PresenceInput {
	repo: string;
	session_id: string;
	files: readonly string[];
	intent: string;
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
}

const keyOf = (surface: string, sessionId: string): string => `${surface}\u0000${sessionId}`;

/**
 * The in-process board. An entry is owned by the surface that published it: the key is (surface, session_id), so
 * one surface can never overwrite or clear another's focus. Expired entries are dropped on every read and write.
 */
export class PresenceBoard {
	private readonly entries = new Map<string, PresenceEntry>();

	constructor(private readonly now: () => number = Date.now) {}

	publish(surface: Surface, input: PresenceInput, ttlS: number): PublishOutcome {
		this.prune();
		const key = keyOf(surface, input.session_id);
		if (!this.entries.has(key)) {
			if (this.entries.size >= PRESENCE_MAX_TOTAL) return { ok: false, reason: "board-capacity" };
			if (this.countFor(surface) >= PRESENCE_MAX_PER_SURFACE) return { ok: false, reason: "surface-capacity" };
		}
		const at = this.now();
		const entry: PresenceEntry = {
			surface,
			session_id: input.session_id,
			repo: input.repo,
			files: input.files,
			intent: input.intent,
			published_at: new Date(at).toISOString(),
			expires_at: new Date(at + ttlS * 1000).toISOString(),
		};
		this.entries.set(key, entry);
		return { ok: true, entry };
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
		for (const entry of this.entries.values()) {
			const entryRepo = entry.repo.toLowerCase();
			if (repo !== null && entryRepo !== repo) continue;
			if (query.repos !== null && query.repos !== undefined && !query.repos.includes(entryRepo)) continue;
			const overlap = wanted.length === 0 ? [] : overlappingFiles(entry.files, wanted);
			if (wanted.length > 0 && overlap.length === 0) continue;
			holders.push({ ...entry, overlap });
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
