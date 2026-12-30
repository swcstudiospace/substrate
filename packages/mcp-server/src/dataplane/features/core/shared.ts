import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { orderTransitions, transitionFromPayload, type GpcTransition } from "../../../gpc/machine.ts";
import type { IsoTime } from "../../catalogue/core.ts";
import { walkLedger, walkRecords, writerOf, type FeatureFilter, type FeatureId, type FeatureRecord, type LedgerFilter, type ServerContext } from "../../engine/types.ts";

/** An identifier: no `|`, which separates the parts of a record key. */
export const Id = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
export const Text = z.string().min(1).max(4000);
export const Short = z.string().min(1).max(400);
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const GitSha = z.string().regex(/^[0-9a-f]{40}$/);
export const RepoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const SurfaceName = z.string().min(1).max(64).transform((value) => value as Surface);
export const Empty = z.strictObject({});

export const LIST_LIMIT = 500;

export const isoAt = (date: Date): IsoTime => date.toISOString() as IsoTime;
export const addSeconds = (date: Date, seconds: number): IsoTime => isoAt(new Date(date.getTime() + seconds * 1000));
export const past = (context: ServerContext, iso: string): boolean => context.deps.now().getTime() >= Date.parse(iso);
export const ageSeconds = (context: ServerContext, iso: string): number => (context.deps.now().getTime() - Date.parse(iso)) / 1000;

export function sha256Sync(text: string): string {
	return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

export const LEDGER_DOWN = "the ledger is not answering, so the guard cannot be checked";

/** Ledger events newest first, or null when the ledger does not answer. */
export async function readLedger(context: ServerContext, filter: LedgerFilter): Promise<SubstrateEvent[] | null> {
	try {
		return await context.deps.ledger({ limit: LIST_LIMIT, ...filter });
	} catch {
		return null;
	}
}

/** Every matching ledger event, newest first, past the page limit; null when the ledger does not answer. */
export async function allLedger(context: ServerContext, filter: Omit<LedgerFilter, "limit">): Promise<SubstrateEvent[] | null> {
	try {
		return await Array.fromAsync(walkLedger(context.deps, filter));
	} catch {
		return null;
	}
}

/** Whether any matching event satisfies `test`, reading past the page limit until one does; null when the ledger does not answer. */
export async function ledgerHas(context: ServerContext, filter: Omit<LedgerFilter, "limit">, test: (event: SubstrateEvent) => boolean): Promise<boolean | null> {
	try {
		for await (const event of walkLedger(context.deps, filter)) if (test(event)) return true;
		return false;
	} catch {
		return null;
	}
}

/** Every matching record, past the page limit, longest-unchanged first. */
export function allRecords<D>(context: ServerContext, feature: FeatureId, filter: Pick<FeatureFilter, "state" | "keyPrefix"> = {}): Promise<FeatureRecord<D>[]> {
	return Array.fromAsync(walkRecords<D>(context, feature, filter));
}

export function field(event: SubstrateEvent, name: string): string | null {
	const value = event.payload[name];
	return typeof value === "string" && value !== "" ? value : null;
}

export function actionOf(event: SubstrateEvent): string | null {
	return event.action ?? field(event, "action");
}

export interface NodeTransition extends GpcTransition {
	readonly phase: string | null;
	readonly surface: Surface;
}

/** The run's loop transitions in writer order, or null when the ledger does not answer. A run is its graph. */
export async function transitionsOf(context: ServerContext, runId: string): Promise<NodeTransition[] | null> {
	const events = await allLedger(context, { graph_id: runId, action: "loop.transition" });
	if (events === null) return null;
	const extra = new Map<string, { phase: string | null; surface: Surface }>();
	const parsed: GpcTransition[] = [];
	for (const event of events) {
		const transition = transitionFromPayload(event.payload);
		if (transition === null) continue;
		parsed.push(transition);
		extra.set(transition.key, { phase: field(event, "phase"), surface: event.surface });
	}
	return orderTransitions(parsed).map((transition) => ({ ...transition, phase: extra.get(transition.key)?.phase ?? null, surface: extra.get(transition.key)?.surface ?? "substrate" }));
}

/**
 * Whether `writer` has appended anything in this session matching `filter`; null when the ledger does not answer.
 * The session id is the caller's word, so only events the server authenticated as that surface count.
 */
export function sessionActive(context: ServerContext, sessionId: string, writer: Surface, filter: Omit<LedgerFilter, "limit" | "session_id"> = {}): Promise<boolean | null> {
	return ledgerHas(context, { ...filter, session_id: sessionId }, (event) => writerOf(event) === writer);
}
