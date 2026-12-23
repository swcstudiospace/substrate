/**
 * What `SUBSTRATE_GPC=enforce` judges for one input: the event exactly as it would be stored, so a transition that would
 * be dropped or rewritten on the way in cannot pass on the strength of what the caller sent. Pure.
 */
import { isLoopTransition, normalizeEvent, normalizeIdentifier } from "../event.ts";
import type { EventInput, SubstrateEvent } from "../types.ts";
import { type GpcTransition, transitionFromPayload } from "./machine.ts";

export type GpcJudged = { event: SubstrateEvent; graphId: string; candidate: GpcTransition } | { event: SubstrateEvent; problem: string };

/** Null for an input that is not a loop transition, or that the door refuses anyway (its own refusal answers the caller). */
export function judgeTransition(input: EventInput): GpcJudged | null {
	if (!isLoopTransition(input)) return null;
	let event: SubstrateEvent;
	try {
		event = normalizeEvent(input, null);
	} catch {
		return null;
	}
	const candidate = transitionFromPayload(event.payload);
	if (candidate === null) return { event, problem: "continuum: unrecordable: the stored event would not carry a readable transition (oversized payload or unreadable wall_ts)" };
	// The column normalizeEvent wrote is the graph whose history this joins.
	if (typeof event.graph_id !== "string" || event.graph_id !== normalizeIdentifier(candidate.graph_id)) {
		return { event, problem: "continuum: graph-mismatch: a transition is recorded under its payload's graph_id" };
	}
	return { event, graphId: event.graph_id, candidate };
}
