/**
 * Live session shadowing (Substrate 40 F13, SPE-51525): an observe-only, grant-gated read of another live session's activity.
 *
 * Shadowing is closed until an operator grants it. A grant names the target's surface, the repository and the grantee: it lets
 * the grantee read sessions that surface has live in that repository, and it covers every session of that surface there, because a
 * session id changes constantly and a per-session grant would be stale on arrival. A shadow read never writes the shadowed session's
 * state: it reads the ledger events already recorded for it, projects each to `{ts, kind, summary}` (no payload), and notes the
 * observation on the target's own session chain so the shadowed session can see it was observed.
 *
 * Pure apart from the injected clock: the grant parse and match, the observation coalescing window and the projection test without a
 * service. The gate order (flag, authenticated surface, repository allowlist, grant, target live in the registry) is the service's, and
 * every refusal after the flag and the surface answers the same not-found, so a caller cannot tell an unknown session from one it
 * may not see.
 */
import { scopeRepoId } from "./event.ts";
import type { ParseOutcome } from "./repo-scope.ts";
import { SURFACES, type Surface } from "./types.ts";

export const SHADOW_GRANTS_ENV = "SUBSTRATE_SHADOW_GRANTS";
export const SHADOW_DEFAULT_LIMIT = 50;
export const SHADOW_MAX_LIMIT = 100;
/** The events a shadow read looks back over to find a cursor; the newest this many of the session's events. */
export const SHADOW_WINDOW = 1000;
/** A second read of the same target by the same observer within this window does not note another observation. */
export const SHADOW_OBSERVED_COALESCE_MS = 300_000;
export const SHADOW_SUMMARY_MAX = 200;

/** `SUBSTRATE_SESSION_SHADOW` (off unless exactly `on`) and the boot seed `SUBSTRATE_SHADOW_GRANTS`. */
export interface SessionShadowSettings {
	enabled: boolean;
	seed: readonly ShadowGrant[];
}

export interface ShadowGrant {
	/** The surface whose live sessions the grantee may read. */
	target_surface: Surface;
	/** The surface that may read them. */
	grantee: Surface;
	/** The repository (`owner/name`, canonical) the sessions are live in. */
	repo: string;
	granted_by: string;
	granted_at: string;
}

const isSurface = (value: unknown): value is Surface => typeof value === "string" && (SURFACES as readonly string[]).includes(value);

/** One grant from its fields, or the reason it is refused. `granted_by` and `granted_at` come from the caller (the operator, now) or the seed. */
export function parseShadowGrant(input: { target_surface?: unknown; grantee?: unknown; repo?: unknown; granted_by?: unknown; granted_at?: unknown }): ParseOutcome<ShadowGrant> {
	if (!isSurface(input.target_surface)) return { ok: false, problem: "target_surface must name a surface" };
	if (!isSurface(input.grantee)) return { ok: false, problem: "grantee must name a surface" };
	const repo = typeof input.repo === "string" ? scopeRepoId(input.repo) : "";
	if (repo === "") return { ok: false, problem: "repo must name a repository (owner/name)" };
	if (typeof input.granted_by !== "string" || input.granted_by === "") return { ok: false, problem: "granted_by is missing" };
	if (typeof input.granted_at !== "string" || !Number.isFinite(Date.parse(input.granted_at))) return { ok: false, problem: "granted_at must be a timestamp" };
	return { ok: true, value: { target_surface: input.target_surface, grantee: input.grantee, repo, granted_by: input.granted_by, granted_at: input.granted_at } };
}

/** Parses `SUBSTRATE_SHADOW_GRANTS`: a JSON array of grant records. Every problem is reported, never skipped. */
export function parseShadowGrantSeed(raw: string | undefined): ParseOutcome<ShadowGrant[]> {
	if (raw === undefined || raw.trim() === "") return { ok: true, value: [] };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${SHADOW_GRANTS_ENV} is not valid JSON` };
	}
	if (!Array.isArray(parsed)) return { ok: false, problem: `${SHADOW_GRANTS_ENV} must be a JSON array of grant records` };
	const grants: ShadowGrant[] = [];
	for (const [index, item] of parsed.entries()) {
		if (item === null || typeof item !== "object" || Array.isArray(item)) return { ok: false, problem: `${SHADOW_GRANTS_ENV}[${index}] must be an object` };
		const one = parseShadowGrant(item as Record<string, unknown>);
		if (!one.ok) return { ok: false, problem: `${SHADOW_GRANTS_ENV}[${index}]: ${one.problem}` };
		grants.push(one.value);
	}
	return { ok: true, value: grants };
}

/** Whether `grantee` may read `targetSurface`'s sessions in `repo`: the same surface always may; any other needs a matching grant. */
export function shadowAllowed(grants: readonly ShadowGrant[], grantee: Surface, targetSurface: Surface, repo: string): boolean {
	if (grantee === targetSurface) return true;
	const canonical = scopeRepoId(repo);
	return grants.some((grant) => grant.grantee === grantee && grant.target_surface === targetSurface && grant.repo === canonical);
}

/** The most events a read returns for a requested `limit`: absent is the default, anything else is clamped to 1..100. */
export function shadowLimit(requested: unknown): number {
	if (typeof requested !== "number" || !Number.isFinite(requested)) return SHADOW_DEFAULT_LIMIT;
	return Math.min(SHADOW_MAX_LIMIT, Math.max(1, Math.trunc(requested)));
}

export interface ShadowEvent {
	id: string;
	ts: string;
	kind: string;
	summary: string;
	step: number | null;
}

export interface ShadowSource {
	id: string;
	ts: string;
	kind: string;
	summary: string;
	step?: number | null;
}

/**
 * The page of events after `cursor` (an event id) from the session's recent events in time order, projected without payloads. An unknown
 * cursor starts from the oldest event in the window and says so (`cursorReset`). `next` is the last returned event's id, or the incoming
 * cursor when nothing is new, so a poller can pass it back unchanged.
 */
export function shadowPage(events: readonly ShadowSource[], cursor: string | undefined, limit: number, redactText: (text: string) => string): { events: ShadowEvent[]; next: string | null; cursorReset: boolean } {
	const at = cursor === undefined ? -1 : events.findIndex((event) => event.id === cursor);
	const cursorReset = cursor !== undefined && at === -1;
	const page = events.slice(at + 1, at + 1 + limit).map((event) => ({ id: event.id, ts: event.ts, kind: event.kind, summary: redactText(event.summary).replace(/\s+/g, " ").trim().slice(0, SHADOW_SUMMARY_MAX), step: event.step ?? null }));
	return { events: page, next: page.at(-1)?.id ?? cursor ?? null, cursorReset };
}

/** Coalesces the observed-by notes: one per (observer, target) per {@link SHADOW_OBSERVED_COALESCE_MS}. */
export class ObservationLog {
	private readonly last = new Map<string, number>();

	constructor(private readonly now: () => number = Date.now) {}

	/** True when this read should note an observation (and records that it did). */
	shouldNote(observer: string, targetSessionId: string): boolean {
		const at = this.now();
		for (const [key, when] of this.last) if (at - when >= SHADOW_OBSERVED_COALESCE_MS) this.last.delete(key);
		const key = `${observer}\u0000${targetSessionId}`;
		if (this.last.has(key)) return false;
		this.last.set(key, at);
		return true;
	}

	/** Forgets a note that could not be stored, so the next read tries again. */
	forget(observer: string, targetSessionId: string): void {
		this.last.delete(`${observer}\u0000${targetSessionId}`);
	}
}
