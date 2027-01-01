import { createHash } from "node:crypto";
import { z } from "zod";
import { foldHuddle, HUDDLE_RECORDS_MAX, HUDDLE_TURN_ACTION, type Huddle, huddleSession } from "../../../../huddle.ts";
import { authorizeMemoryScope, type MemoryAccess } from "../../../../memory-scope.ts";
import { GRAPH_ID_PATTERN, isGuestSurface, SURFACES, type SubstrateEvent, type Surface } from "../../../../types.ts";
import { type FeatureDeps, writerOf } from "../../../engine/types.ts";

export const graphIdSchema = z.string().regex(GRAPH_ID_PATTERN);
export const surfaceSchema = z.enum(SURFACES);
export const idSchema = z.string().min(1).max(200);
export const emptySchema = z.object({});

export function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** Why `surface` may not use a task's memory scope (`graph:<id>`), or null. Runtime grants count as configured ones do. */
export function grantRefusal(deps: FeatureDeps, surface: Surface, graphId: string, access: MemoryAccess): string | null {
	const gate = authorizeMemoryScope(deps.substrate.memoryScopeView?.() ?? deps.config.memoryScope, surface, `graph:${graphId}`, access);
	return gate.ok ? null : `${gate.reason}: ${surface} is not granted ${access} on graph:${graphId}`;
}

/** The task's huddle notes. Only the server writes them; anything else in that session is ignored. */
export async function huddleNotes(deps: FeatureDeps, graphId: string): Promise<SubstrateEvent[]> {
	const notes = await deps.ledger({ session_id: huddleSession(graphId), limit: HUDDLE_RECORDS_MAX });
	return notes.filter((note) => writerOf(note) === "server");
}

/** The task's newest huddle as the ledger tells it. */
export async function huddleOf(deps: FeatureDeps, graphId: string): Promise<Huddle | null> {
	return foldHuddle(await huddleNotes(deps, graphId));
}

/** The non-guest surfaces that took a turn in the huddle. */
export function turnTakers(notes: readonly SubstrateEvent[], huddleId: string): string[] {
	const by = new Set<string>();
	for (const note of notes) {
		const { action, huddle_id: id, by: surface } = note.payload;
		if (action === HUDDLE_TURN_ACTION && id === huddleId && typeof surface === "string" && !isGuestSurface(surface)) by.add(surface);
	}
	return [...by].sort();
}

/** The payload field, when the event carries it as a non-empty string. */
export function payloadText(event: SubstrateEvent, field: string): string | null {
	const value = event.payload[field];
	return typeof value === "string" && value !== "" ? value : null;
}

/** What a service reply says went wrong. */
export function replyProblem(body: Record<string, unknown>): string {
	const reason = body["reason"] ?? body["error"];
	return typeof reason === "string" ? reason : "unavailable";
}
