/**
 * Subscription digests (Substrate 40 F15, SPE-51526): a surface subscribes to what it wants to hear about, and the brief it is
 * handed carries a short digest of what was written there since. It extends `memory_brief`; the subscription half is new.
 *
 * A subscription is a scope plus an optional kind list and subject prefix: a "topic" is a kind and a subject prefix, because a
 * memory entry has no tag field. Subscriptions are in-process (a restart empties them, and a surface subscribes again) and are
 * trailed on the ledger; an operator may seed them at boot with `SUBSTRATE_MEMORY_SUBSCRIPTIONS`. No migration, no new table.
 *
 * Pure apart from the injected clock: parsing, the board, the window and the rendering test without a service. The access
 * decisions (memory-scope grants, repository grants) are the service's, made when a subscription is set and again when a digest
 * is built, so a revoked grant stops a digest at once.
 */
import { canonicalMemoryScope } from "./memory-scope.ts";
import type { ParseOutcome } from "./repo-scope.ts";
import { MEMORY_KINDS, SURFACES, type MemoryEntry, type MemoryKind, type Surface } from "./types.ts";

const isSurface = (value: unknown): value is Surface => typeof value === "string" && (SURFACES as readonly string[]).includes(value);

/** `SUBSTRATE_MEMORY_DIGEST` and the optional boot seed `SUBSTRATE_MEMORY_SUBSCRIPTIONS`. Off unless exactly `on`. */
export interface MemoryDigestSettings {
	enabled: boolean;
	seed: ReadonlyMap<string, readonly DigestSubscription[]>;
}

export const MEMORY_SUBSCRIPTIONS_ENV = "SUBSTRATE_MEMORY_SUBSCRIPTIONS";
export const DIGEST_MAX_SUBSCRIPTIONS = 20;
export const DIGEST_MAX_ENTRIES = 8;
export const DIGEST_SUBJECT_PREFIX_MAX = 120;
/** A digest never reaches further back than this, whatever a subscription's `since` says. */
export const DIGEST_WINDOW_MS = 86_400_000;
/** Most candidate rows one digest read asks the index for before the per-subscription filter. */
export const DIGEST_CANDIDATE_LIMIT = 100;
export const DIGEST_LINE_TEXT_MAX = 160;

/** One subscription. `kinds` empty means every kind; `subject_prefix` null means any subject. */
export interface DigestSubscription {
	scope: string;
	kinds: readonly MemoryKind[];
	subject_prefix: string | null;
	since: string;
}

export interface SubscribeInput {
	scope?: unknown;
	kinds?: unknown;
	subject_prefix?: unknown;
}

/** A subscription's fields from a request, or the reason they are refused. `scope` must already be canonical. */
export function parseSubscription(input: SubscribeInput, sinceIso: string): ParseOutcome<DigestSubscription> {
	const scope = canonicalMemoryScope(input.scope);
	if (scope === null || scope !== input.scope) return { ok: false, problem: "scope must be a canonical memory scope (agent:<surface> | repo:<name> | graph:<id> | global | person:<name>)" };
	let kinds: MemoryKind[] = [];
	if (input.kinds !== undefined) {
		if (!Array.isArray(input.kinds) || input.kinds.length > MEMORY_KINDS.length || input.kinds.some((kind) => !(MEMORY_KINDS as readonly unknown[]).includes(kind))) {
			return { ok: false, problem: `kinds must be a list of ${MEMORY_KINDS.join(" | ")}` };
		}
		kinds = [...new Set(input.kinds as MemoryKind[])].sort();
	}
	let prefix: string | null = null;
	if (input.subject_prefix !== undefined) {
		if (typeof input.subject_prefix !== "string" || input.subject_prefix.trim() === "" || input.subject_prefix.length > DIGEST_SUBJECT_PREFIX_MAX) {
			return { ok: false, problem: `subject_prefix must be 1 to ${DIGEST_SUBJECT_PREFIX_MAX} characters` };
		}
		prefix = input.subject_prefix.trim().toLowerCase();
	}
	return { ok: true, value: { scope, kinds, subject_prefix: prefix, since: sinceIso } };
}

/** Parses `SUBSTRATE_MEMORY_SUBSCRIPTIONS`: `{"<surface>": [{scope, kinds?, subject_prefix?}]}`. Every problem is reported, never skipped. */
export function parseSubscriptionSeed(raw: string | undefined, nowIso: string): ParseOutcome<Map<string, DigestSubscription[]>> {
	const seed = new Map<string, DigestSubscription[]>();
	if (raw === undefined || raw.trim() === "") return { ok: true, value: seed };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} is not valid JSON` };
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} must be an object keyed by surface` };
	for (const [surface, list] of Object.entries(parsed as Record<string, unknown>)) {
		if (!isSurface(surface)) return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} names a key that is not a surface` };
		if (!Array.isArray(list) || list.length > DIGEST_MAX_SUBSCRIPTIONS) return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} entry for ${surface} must be a list of at most ${DIGEST_MAX_SUBSCRIPTIONS}` };
		const subscriptions: DigestSubscription[] = [];
		for (const item of list) {
			if (item === null || typeof item !== "object" || Array.isArray(item)) return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} entries for ${surface} must be objects` };
			const fields = item as Record<string, unknown>;
			if (Object.keys(fields).some((field) => field !== "scope" && field !== "kinds" && field !== "subject_prefix")) {
				return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} entries take only scope, kinds and subject_prefix` };
			}
			const one = parseSubscription(fields, nowIso);
			if (!one.ok) return { ok: false, problem: `${MEMORY_SUBSCRIPTIONS_ENV} entry for ${surface}: ${one.problem}` };
			subscriptions.push(one.value);
		}
		seed.set(surface, subscriptions);
	}
	return { ok: true, value: seed };
}

const keyOf = (sub: Pick<DigestSubscription, "scope" | "kinds" | "subject_prefix">): string => `${sub.scope}\u0000${sub.kinds.join(",")}\u0000${sub.subject_prefix ?? ""}`;

/** The in-process subscription board. A surface owns only its own subscriptions: every operation is keyed by the caller. */
export class DigestBoard {
	private readonly bySurface = new Map<string, Map<string, DigestSubscription>>();

	constructor(seed: ReadonlyMap<string, readonly DigestSubscription[]> = new Map()) {
		for (const [surface, subscriptions] of seed) for (const sub of subscriptions) this.subscribe(surface, sub);
	}

	/** Adds (or replaces, restarting `since`) one subscription. False when the surface is at its cap. */
	subscribe(surface: Surface | string, sub: DigestSubscription): boolean {
		const own = this.bySurface.get(surface) ?? new Map<string, DigestSubscription>();
		const key = keyOf(sub);
		if (!own.has(key) && own.size >= DIGEST_MAX_SUBSCRIPTIONS) return false;
		own.set(key, sub);
		this.bySurface.set(surface, own);
		return true;
	}

	/** Removes the surface's subscriptions on `scope`: the one matching `kinds` and `subject_prefix` exactly when named, else all on the scope. Returns how many. */
	unsubscribe(surface: Surface | string, scope: string, match?: { kinds: readonly MemoryKind[]; subject_prefix: string | null }): number {
		const own = this.bySurface.get(surface);
		if (own === undefined) return 0;
		let removed = 0;
		for (const [key, sub] of [...own]) {
			if (sub.scope !== scope) continue;
			if (match !== undefined && key !== keyOf({ scope, kinds: match.kinds, subject_prefix: match.subject_prefix })) continue;
			own.delete(key);
			removed += 1;
		}
		return removed;
	}

	list(surface: Surface | string): DigestSubscription[] {
		return [...(this.bySurface.get(surface)?.values() ?? [])];
	}
}

/** Whether one entry belongs in a subscription's digest: its scope, kind, subject prefix and the subscription's window. */
export function matchesSubscription(entry: Pick<MemoryEntry, "scope" | "kind" | "subject" | "created">, sub: DigestSubscription, nowMs: number): boolean {
	if (entry.scope !== sub.scope) return false;
	if (sub.kinds.length > 0 && !sub.kinds.includes(entry.kind)) return false;
	if (sub.subject_prefix !== null && !(entry.subject ?? "").toLowerCase().startsWith(sub.subject_prefix)) return false;
	const createdMs = Date.parse(entry.created);
	if (!Number.isFinite(createdMs)) return false;
	return createdMs > Math.max(Date.parse(sub.since), nowMs - DIGEST_WINDOW_MS);
}

/** The earliest instant a digest read must reach back to for these subscriptions, ISO. */
export function digestSince(subscriptions: readonly DigestSubscription[], nowMs: number): string {
	const floor = nowMs - DIGEST_WINDOW_MS;
	const earliest = Math.min(...subscriptions.map((sub) => Date.parse(sub.since)));
	return new Date(Math.max(floor, earliest)).toISOString();
}

/** The entries a digest carries: matching at least one subscription, newest first, one per id, at most {@link DIGEST_MAX_ENTRIES}. */
export function selectDigest(entries: readonly MemoryEntry[], subscriptions: readonly DigestSubscription[], nowMs: number): MemoryEntry[] {
	const seen = new Set<string>();
	return entries
		.filter((entry) => entry.superseded_by === undefined && entry.expired !== true && subscriptions.some((sub) => matchesSubscription(entry, sub, nowMs)))
		.sort((a, b) => (a.created === b.created ? 0 : a.created < b.created ? 1 : -1))
		.filter((entry) => {
			if (seen.has(entry.id)) return false;
			seen.add(entry.id);
			return true;
		})
		.slice(0, DIGEST_MAX_ENTRIES);
}
