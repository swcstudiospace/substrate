/** Helpers shared by the observability features. Telemetry is derived: a read that fails is "unknown", never "fine". */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { WALK_MAX, walkLedger, writerOf, type Actor, type FeatureDeps, type LedgerFilter } from "../../engine/types.ts";
import { liveSessions } from "../steering/lib.ts";

export const LEDGER_DOWN = "the ledger could not be read";
/** The most events of one session, window or queue a read that must see all of them goes through. */
export const HISTORY_MAX = 100_000;
export const LEDGER_PAGE = 500;

export const ID = z.string().min(1).max(200);
export const NAME = z.string().min(1).max(120);
export const NO_INPUT = z.object({}).optional();

export const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** A record key within the engine's 256 characters; a longer one keeps its prefix and a digest, so two never collide. */
export function recordKey(...parts: ReadonlyArray<string | number>): string {
	const joined = parts.join(":");
	return joined.length <= 256 ? joined : `${joined.slice(0, 190)}~${sha(joined)}`;
}

export async function readLedger(deps: FeatureDeps, filter: LedgerFilter): Promise<SubstrateEvent[] | null> {
	try {
		return await deps.ledger({ limit: LEDGER_PAGE, ...filter });
	} catch {
		return null;
	}
}

/**
 * Every matching event, newest first, up to `max`; `truncated` says older ones may be left unread. Null when the ledger
 * did not answer.
 */
export async function readAll(deps: FeatureDeps, filter: Omit<LedgerFilter, "limit">, max: number = WALK_MAX): Promise<{ events: SubstrateEvent[]; truncated: boolean } | null> {
	const events: SubstrateEvent[] = [];
	try {
		for await (const event of walkLedger(deps, filter, max)) events.push(event);
	} catch {
		return null;
	}
	return { events, truncated: events.length >= max };
}

/** One event by id, paging until it is found. `undefined`: not there. `null`: the ledger did not answer. */
export async function findEvent(deps: FeatureDeps, id: string, filter: Omit<LedgerFilter, "limit"> = {}): Promise<SubstrateEvent | null | undefined> {
	try {
		for await (const event of walkLedger(deps, filter)) if (event.id === id) return event;
	} catch {
		return null;
	}
	return undefined;
}

export function text(payload: Record<string, unknown>, key: string): string | undefined {
	const value = payload[key];
	return typeof value === "string" ? value : undefined;
}

export function numeric(payload: Record<string, unknown>, key: string): number | undefined {
	const value = payload[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export const actionOf = (event: SubstrateEvent): string | undefined => event.action ?? text(event.payload, "action");

export const outcomeOf = (event: SubstrateEvent): string | undefined => event.outcome ?? text(event.payload, "outcome");

/**
 * The surface a session belongs to: the live registry's, else whoever the server saw write to it first. An event's own
 * `surface` is the caller's claim and proves nothing. `owner: null`: nothing is known of the session yet.
 */
export async function sessionOwner(deps: FeatureDeps, sessionId: string): Promise<{ readonly owner: Surface | null } | { readonly problem: string }> {
	const live = await liveSessions(deps).catch(() => null);
	const held = live?.find((session) => session.session_id === sessionId);
	if (held !== undefined) return { owner: held.surface };
	const read = await readAll(deps, { session_id: sessionId });
	if (read === null) return { problem: LEDGER_DOWN };
	for (let i = read.events.length - 1; i >= 0; i--) {
		const event = read.events[i];
		const writer = event === undefined ? null : writerOf(event);
		if (writer !== null && writer !== "server") return { owner: writer };
	}
	return read.events.length === 0 ? { owner: null } : { problem: "the ledger does not show which surface owns the session" };
}

/** A surface may only speak for its own session. A session nothing is known of belongs to whoever reports it. */
export async function foreignSession(deps: FeatureDeps, actor: Actor, sessionId: string): Promise<string | null> {
	if (actor.isServer || actor.isOperator) return null;
	const found = await sessionOwner(deps, sessionId);
	if ("problem" in found) return found.problem;
	return found.owner === null || found.owner === actor.surface ? null : "the session belongs to another surface";
}

/** Nearest-rank percentile of an unsorted sample; null without one. */
export function percentile(values: readonly number[], fraction: number): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? null;
}
