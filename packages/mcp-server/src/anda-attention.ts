/**
 * Attention → steering (v1.17 phase 114, MF15): the Nexus's commitments and watches (Anda F8) ranked into steering
 * directives, delivered beside the steering items a surface already has.
 *
 * A directive's score is the sum of two facts: it is due (`ATTENTION_DUE_SCORE`), and it is a commitment rather than a
 * watch (`ATTENTION_COMMITMENT_SCORE`). {@link orderByScore} sorts by score descending and then by directive id by code
 * unit, so equal scores keep one order across runs whatever order the nexus listed them in.
 *
 * Score weights (due 2, commitment 1) are a documented choice of this phase, not something the catalog or the nexus
 * specifies: a due commitment ranks above a due watch, and a due watch above an undated commitment, so urgency dominates kind.
 * Changing them changes the steering order only; ids and the set of directives are unaffected.
 *
 * The attention read is fail-open. A read the nexus refuses contributes no directives, and {@link mergeSteeringItems}
 * keeps every existing steering item, in its own order, whether or not attention arrived.
 *
 * Documented limit: an attention item is derived from the nexus, not an inbox record. It is listed with the id prefix
 * {@link ATTENTION_DIRECTIVE_PREFIX}, and acknowledging it is refused with a named reason ("attention items are derived and
 * clear when their condition clears"). It is not made acknowledgeable in this phase.
 *
 * The graph-state observer (F7) writes each graph claim, completion and release as a Commitment observation, through the
 * same port, under the event's own replay key. A refused write is reported with its named reason; the caller logs it. It is
 * not retried in this phase.
 */
import { attentionDirectives, graphEventObserve, type AttentionDirective, type GraphEvent } from "./anda/graph-cognition.ts";
import { spaceForSurface, type NexusPort, type NexusReason } from "./anda/port.ts";

/** The id prefix every attention directive carries, so a steering acknowledgement can recognise one. */
export const ATTENTION_DIRECTIVE_PREFIX = "attention:";

/** Added when the directive is due. */
export const ATTENTION_DUE_SCORE = 2;
/** Added when the directive is a commitment: a commitment outranks a watch of the same due state. */
export const ATTENTION_COMMITMENT_SCORE = 1;

export interface ScoredAttentionDirective extends AttentionDirective {
	score: number;
}

export interface AttentionSteeringOptions {
	/** Epoch milliseconds the due test is made at. */
	nowMs: number;
	/** How far ahead of `nowMs` a directive counts as due. */
	horizonMs: number;
}

/** The outcome of one graph-state observation: accepted, or the named reason it was not. */
export type GraphObservation = { ok: true } | { ok: false; reason: NexusReason | "input-refused" };

/** The score of one attention directive: due and commitment each add a fixed weight. */
export function attentionScore(directive: Pick<AttentionDirective, "kind" | "due">): number {
	return (directive.due ? ATTENTION_DUE_SCORE : 0) + (directive.kind === "commitment" ? ATTENTION_COMMITMENT_SCORE : 0);
}

/** Score descending, then id ascending by code unit: equal scores keep one order whatever order they arrived in. */
export function orderByScore<T extends { id: string; score: number }>(items: readonly T[]): T[] {
	return [...items].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The attention directives of `surface`'s space, scored and ordered. A surface with no space, or a read the nexus
 * refuses, yields none: the read is fail-open and never reaches a shared space.
 */
export async function attentionSteering(port: NexusPort, surface: string, options: AttentionSteeringOptions): Promise<ScoredAttentionDirective[]> {
	const space = spaceForSurface(surface);
	if (space === null) return [];
	let read: Awaited<ReturnType<NexusPort["attention"]>>;
	try {
		read = await port.attention(space);
	} catch {
		return [];
	}
	if (read === null || typeof read !== "object" || !read.ok) return [];
	const scored = attentionDirectives(read.value, options).map((directive) => ({ ...directive, score: attentionScore(directive) }));
	return orderByScore(scored);
}

/**
 * Writes one graph claim, completion or release as its Commitment observation in the surface's space. An event that forms no
 * observation (invalid surface, empty ids, unknown kind) is `input-refused`; a nexus refusal carries the nexus's own reason.
 */
export async function observeGraphState(port: NexusPort, event: GraphEvent): Promise<GraphObservation> {
	const input = graphEventObserve(event);
	if (input === null) return { ok: false, reason: "input-refused" };
	let receipt: Awaited<ReturnType<NexusPort["observe"]>>;
	try {
		receipt = await port.observe(input);
	} catch {
		return { ok: false, reason: "unavailable" };
	}
	if (receipt === null || typeof receipt !== "object") return { ok: false, reason: "unavailable" };
	if (receipt.ok) return { ok: true };
	if (typeof receipt.reason !== "string") return { ok: false, reason: "unavailable" };
	return { ok: false, reason: receipt.reason };
}

/**
 * The steering items to deliver: every existing item, unchanged and in its order, then each attention directive whose id
 * no existing item already carries. An empty attention list leaves the existing items exactly as they were.
 */
export function mergeSteeringItems<T extends { id: string }, A extends { id: string }>(
	existing: readonly T[],
	attention: readonly A[],
): Array<T | A> {
	const carried = new Set(existing.map((item) => item.id));
	return [...existing, ...attention.filter((directive) => !carried.has(directive.id))];
}
