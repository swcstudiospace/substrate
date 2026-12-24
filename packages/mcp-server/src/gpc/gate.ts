/**
 * What `SUBSTRATE_GPC=enforce` judges for one input: the event exactly as it would be stored, so a transition that would
 * be dropped or rewritten on the way in cannot pass on the strength of what the caller sent. Pure.
 */
import { isLoopTransition, normalizeEvent, normalizeIdentifier } from "../event.ts";
import type { EventInput, SubstrateEvent } from "../types.ts";
import { type GpcTransition, transitionFromPayload } from "./machine.ts";

export type GpcJudged = { event: SubstrateEvent; graphId: string; candidate: GpcTransition } | { event: SubstrateEvent; problem: string };

/**
 * A transition that could not be normalized, echoed back as the refused event. It is answered, never stored.
 * The double cast is deliberate: the reply must carry the caller's input unchanged, and filling in the missing event
 * fields would invent an id, a time and a hash for something the ledger never held.
 */
export function unjudgedEvent(input: EventInput): SubstrateEvent {
	return input as unknown as SubstrateEvent;
}

/** Whether an input could be (or become, under normalization) a loop transition, even when its raw action does not say so exactly. Fail-closed classification for the enforce path: judgeTransition returning null must never be the only evidence that an event is not a transition. */
export function couldBeLoopTransition(input: EventInput | SubstrateEvent): boolean {
	const payload = (input as EventInput | null | undefined)?.payload;
	if (payload === null || payload === undefined || typeof payload !== "object" || Array.isArray(payload)) return isLoopTransition(input);
	try {
		if (isLoopTransition(input)) return true;
	} catch {
		return true;
	}
	const action = (payload as Record<string, unknown>)["action"];
	if (typeof action === "string" && action.trim().toLowerCase().includes("transition")) return true;
	const record = payload as Record<string, unknown>;
	const has = (field: string) => record[field] !== undefined && record[field] !== null && record[field] !== "";
	// No seq/wall_ts requirement: normalization can drop, convert or supply those, so their absence on the raw
	// input proves nothing about the stored event. The four fields above are what a stored transition is read from.
	const transitionShaped = has("node_id") && has("from_state") && has("to_state") && has("idempotency_key");
	try {
		const snapshot = structuredClone(input);
		if (isLoopTransition(snapshot)) return true;
		// A parked event is already stored-shaped; normalization reads it as input, tolerating its nulls.
		const stored = normalizeEvent(snapshot as EventInput, null);
		if (isLoopTransition(stored)) return true;
		const storedAction = (stored.payload as Record<string, unknown>)?.["action"];
		if (typeof storedAction === "string" && storedAction.trim().toLowerCase() === "loop.transition") return true;
		if (transitionFromPayload(stored.payload) !== null) return true;
	} catch {
		// An unreadable snapshot is itself fail-closed evidence when the payload is transition-shaped or names a transition.
		if (transitionShaped || (typeof action === "string" && action.trim().toLowerCase().includes("transition"))) return true;
	}
	return transitionShaped && (typeof action !== "string" || action.trim() === "" || action.trim().toLowerCase().includes("transition"));
}

/** Null for an input that is not a loop transition. A transition that cannot be normalized is unrecordable, never unjudged. */
export function judgeTransition(input: EventInput): GpcJudged | null {
	if (!isLoopTransition(input)) return null;
	let event: SubstrateEvent;
	try {
		event = normalizeEvent(input, null);
	} catch {
		return { event: unjudgedEvent(input), problem: "continuum: unrecordable: a loop transition could not be judged" };
	}
	const candidate = transitionFromPayload(event.payload);
	if (candidate === null) return { event, problem: "continuum: unrecordable: the stored event would not carry a readable transition (oversized payload or unreadable wall_ts)" };
	// The column normalizeEvent wrote is the graph whose history this joins.
	if (typeof event.graph_id !== "string" || event.graph_id !== normalizeIdentifier(candidate.graph_id)) {
		return { event, problem: "continuum: graph-mismatch: a transition is recorded under its payload's graph_id" };
	}
	return { event, graphId: event.graph_id, candidate };
}
