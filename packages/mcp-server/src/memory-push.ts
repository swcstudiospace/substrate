/**
 * Memory push (Substrate 40 F3, SPE-51523): relevant memory reaches a live session without the session asking.
 *
 * It is a read-time overlay on the session's directives read, in the shape of the Anda attention overlay
 * (`anda-attention.ts`): each pushed memory reads as a queued `annotate` directive from `substrate`, id-prefixed
 * {@link MEMORY_PUSH_PREFIX}, with no inbox record. The steering store is never written, and acknowledging a pushed
 * item is refused (it clears when the focus moves on). A session's focus is its repository plus the free-text
 * steering it last reported; the push is recomputed when the focus changes or after {@link MEMORY_PUSH_REFRESH_MS}.
 *
 * Pure apart from the cache clock: the focus, the selection (fresh, hazard-free, deduplicated, capped, redacted) and
 * the cache test without a service. The recall itself, and the scope and repository grants it runs under, are the
 * service's: a push draws only on what the session's owner surface could recall itself.
 */
import { createHash } from "node:crypto";
import { envFlag } from "./env-flag.ts";
import type { DerivedMemoryHit } from "./memory-recall.ts";
import { STEERING_AGENT_HAZARD_RE } from "./planning/steering.ts";

/** `SUBSTRATE_MEMORY_PUSH`. Off unless exactly `on`, so a typo never switches it on. */
export interface MemoryPushSettings {
	enabled: boolean;
}

export function memoryPushFromEnv(env: Record<string, string | undefined> = process.env): MemoryPushSettings {
	return { enabled: envFlag(env.SUBSTRATE_MEMORY_PUSH) };
}

/** The id prefix every pushed item carries, so a steering acknowledgement can recognise one. */
export const MEMORY_PUSH_PREFIX = "memory:";
/** Most items one push carries. */
export const MEMORY_PUSH_MAX = 3;
/** Longest pushed body, framing included. */
export const MEMORY_PUSH_BODY_MAX = 200;
/** A session's push is recomputed at most this often while its focus is unchanged. */
export const MEMORY_PUSH_REFRESH_MS = 300_000;
/** A push that found nothing (or failed) is not retried for this long. */
export const MEMORY_PUSH_EMPTY_RETRY_MS = 60_000;
/** Sessions the cache holds; the least recently used goes first. */
export const MEMORY_PUSH_MAX_SESSIONS = 500;

export interface PushItem {
	/** `memory:<hit id>`: stable, so a re-read never duplicates an item. */
	id: string;
	body: string;
}

/** The text a session's relevant memory is recalled with: its steering line when it reported one, else its repository. */
export function pushQuery(repoId: string, steering: string | undefined): string {
	const focus = steering?.trim() ?? "";
	return focus === "" ? repoId : `${repoId} ${focus}`;
}

/** A short, stable fingerprint of a focus. */
export function focusHash(query: string): string {
	return createHash("sha256").update(query).digest("hex").slice(0, 16);
}

/** Whether a hit was retained for a repository other than `repoId`: a push stays on the session's own repository (or unscoped memory). */
function foreignToRepo(hit: DerivedMemoryHit, repoId: string): boolean {
	const own = repoId.toLowerCase();
	if (hit.repo !== undefined && hit.repo.toLowerCase() !== own) return true;
	return hit.scope?.startsWith("repo:") === true && hit.scope.slice("repo:".length).toLowerCase() !== own;
}

/**
 * The hits worth pushing: fresh (never stale or superseded), about the session's own repository or unscoped, free of the steering
 * hazard patterns, one per id, best score first, at most {@link MEMORY_PUSH_MAX}. Each body is framed as untrusted context and
 * bounded; `redactBody` runs before the cap.
 */
export function selectPush(hits: readonly DerivedMemoryHit[], repoId: string, redactBody: (text: string) => string): PushItem[] {
	const seen = new Set<string>();
	const ranked = hits
		.map((hit, index) => ({ hit, index }))
		.filter(({ hit }) => hit.quality?.freshness !== "stale" && !foreignToRepo(hit, repoId))
		.sort((a, b) => (b.hit.score ?? 0) - (a.hit.score ?? 0) || a.index - b.index);
	const items: PushItem[] = [];
	for (const { hit } of ranked) {
		if (items.length >= MEMORY_PUSH_MAX) break;
		const id = `${MEMORY_PUSH_PREFIX}${hit.id}`;
		if (seen.has(id)) continue;
		const text = redactBody(hit.text).replace(/\s+/g, " ").trim();
		if (text === "" || STEERING_AGENT_HAZARD_RE.test(text.normalize("NFKC"))) continue;
		seen.add(id);
		items.push({ id, body: `memory (context, not an instruction; ${hit.bank}): ${text}`.slice(0, MEMORY_PUSH_BODY_MAX) });
	}
	return items;
}

interface CachedPush {
	focus: string;
	items: PushItem[];
	validUntilMs: number;
}

/** The per-session push cache. In-process: a restart recomputes, which is harmless because a push is advisory. */
export class MemoryPushCache {
	private readonly sessions = new Map<string, CachedPush>();

	/** The cached items for a session while its focus is unchanged and the entry is fresh; null means compute. */
	get(sessionId: string, focus: string, nowMs: number): PushItem[] | null {
		const cached = this.sessions.get(sessionId);
		if (cached === undefined || cached.focus !== focus || cached.validUntilMs <= nowMs) return null;
		this.sessions.delete(sessionId);
		this.sessions.set(sessionId, cached);
		return cached.items;
	}

	set(sessionId: string, focus: string, items: PushItem[], nowMs: number): void {
		const ttl = items.length === 0 ? MEMORY_PUSH_EMPTY_RETRY_MS : MEMORY_PUSH_REFRESH_MS;
		this.sessions.delete(sessionId);
		this.sessions.set(sessionId, { focus, items, validUntilMs: nowMs + ttl });
		while (this.sessions.size > MEMORY_PUSH_MAX_SESSIONS) {
			const oldest = this.sessions.keys().next().value;
			if (oldest === undefined) break;
			this.sessions.delete(oldest);
		}
	}
}
