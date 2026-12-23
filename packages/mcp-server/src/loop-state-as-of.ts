/**
 * Loop state as of a cut (Substrate 40 F7, SPE-51535, with F36 folded in): "what state was each node of this loop in at time T, or at transition
 * number N, and what changed since another cut". F7's memory half already exists as MF20's `as_of` on `memory_recall`; this is the loop-state
 * half, so one as-of surface and one flag (`SUBSTRATE_RECALL_AS_OF`), not two.
 *
 * It is a pure fold over the graph's recorded `loop.transition` events: the events at or before the cut are projected with the same
 * `projectLoopTransitions` the live graph uses, so the answer is exactly what the projection would have said then. Nothing is stored and nothing
 * is written. Two cuts are offered: `seq` (the transition's own number) and `as_of` (an instant). A timestamp cut reads when the ledger recorded each
 * transition (its first `event_ingest` record, stamped by the server's clock), never the writer-supplied `wall_ts`, so a writer cannot move its
 * transition across a timestamp cut. The reply says which basis it used. Structure (edges) is not part of the answer: only each node's state and phase.
 *
 * Pure: the cut parse, the filter, the fold and the diff test without a service. A read that hit the fetch cap is refused as `unavailable`, never
 * answered from a partial window.
 */
import { projectLoopTransitions, type LoopTransition } from "./loop-graph.ts";
import { transitionEventsFromLedger } from "./loop-graph-query.ts";
import { ISO_INSTANT } from "./memory-time-travel.ts";
import type { ParseOutcome } from "./repo-scope.ts";

export type AsOfCut = { basis: "ts"; value: string; ms: number } | { basis: "seq"; value: number };

export interface CutInput {
	as_of?: unknown;
	as_of_seq?: unknown;
}

/** Exactly one of `as_of` (an ISO instant that is not in the future) or `as_of_seq` (a non-negative integer) names a cut. */
export function parseCut(input: CutInput | undefined, nowMs: number): ParseOutcome<AsOfCut> {
	const hasTs = input?.as_of !== undefined;
	const hasSeq = input?.as_of_seq !== undefined;
	if (hasTs === hasSeq) return { ok: false, problem: "name exactly one of as_of (an ISO instant) or as_of_seq (a transition number)" };
	if (hasTs) {
		const raw = input?.as_of;
		const ms = typeof raw === "string" && ISO_INSTANT.test(raw) ? Date.parse(raw) : Number.NaN;
		if (!Number.isFinite(ms)) return { ok: false, problem: "as_of must be an ISO 8601 instant with a time zone" };
		if (ms > nowMs) return { ok: false, problem: "as_of is in the future" };
		return { ok: true, value: { basis: "ts", value: new Date(ms).toISOString(), ms } };
	}
	const seq = input?.as_of_seq;
	if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) return { ok: false, problem: "as_of_seq must be a non-negative integer" };
	return { ok: true, value: { basis: "seq", value: seq } };
}

/** A transition with the epoch ms of its first ingest record (the ledger's own clock), or null when it has none or none was read. */
export type AsOfEvent = LoopTransition & { ingested_ms: number | null };

/**
 * The ledger rows' transitions, each stamped from `ingest` (event id → first ingest epoch ms) by its row's id: the event id, which is what an
 * `event_ingest` record carries as `event_id` and what the handler looks the records up by. Null `ingest` stamps none.
 * `skipped` counts the transition rows the parser refused.
 */
export function stampedTransitions(rows: readonly unknown[], ingest: ReadonlyMap<string, number> | null): { events: AsOfEvent[]; skipped: number } {
	const events: AsOfEvent[] = [];
	let skipped = 0;
	for (const row of rows) {
		const parsed = transitionEventsFromLedger([row]);
		skipped += parsed.skipped;
		const id = typeof row === "object" && row !== null && "id" in row ? row.id : undefined;
		const ingested_ms = ingest !== null && typeof id === "string" ? (ingest.get(id) ?? null) : null;
		for (const event of parsed.events) events.push(Object.assign(event, { ingested_ms }));
	}
	return { events, skipped };
}

/** The events at or before the cut. A timestamp cut reads each event's first ingest time, never its writer-supplied `wall_ts`; an event without one is not in it. */
export function eventsInCut<T extends Pick<AsOfEvent, "seq" | "ingested_ms">>(events: readonly T[], cut: AsOfCut): T[] {
	if (cut.basis === "seq") return events.filter((event) => event.seq <= cut.value);
	return events.filter((event) => event.ingested_ms !== null && event.ingested_ms <= cut.ms);
}

export interface NodeState {
	node_id: string;
	state: string | null;
	phase: string | null;
}

export interface StateAsOf {
	nodes: NodeState[];
	/** The highest transition number reflected, or null with no event in the cut. */
	through_seq: number | null;
	events_in_cut: number;
}

/** Each node's state and phase after folding the transitions in the cut, sorted by node id. */
export function stateAsOf(events: readonly AsOfEvent[], cut: AsOfCut): StateAsOf {
	const inCut = eventsInCut(events, cut);
	const delta = projectLoopTransitions(inCut, null);
	const nodes = delta.nodes.map((node) => ({ node_id: node.id, state: node.state ?? null, phase: node.phase ?? null })).sort((a, b) => (a.node_id < b.node_id ? -1 : a.node_id > b.node_id ? 1 : 0));
	return { nodes, through_seq: delta.projectedThroughSeq, events_in_cut: inCut.length };
}

export interface NodeChange {
	node_id: string;
	from: string | null;
	to: string | null;
}

/** The nodes whose state differs from `from` to `to`; a node absent from one side reads as null there. Sorted by node id. */
export function diffStates(from: readonly NodeState[], to: readonly NodeState[]): NodeChange[] {
	const before = new Map(from.map((node) => [node.node_id, node.state]));
	const after = new Map(to.map((node) => [node.node_id, node.state]));
	const changes: NodeChange[] = [];
	for (const id of new Set([...before.keys(), ...after.keys()])) {
		const was = before.get(id) ?? null;
		const now = after.get(id) ?? null;
		if (was !== now) changes.push({ node_id: id, from: was, to: now });
	}
	return changes.sort((a, b) => (a.node_id < b.node_id ? -1 : a.node_id > b.node_id ? 1 : 0));
}

export interface AsOfRequest {
	as_of?: unknown;
	as_of_seq?: unknown;
	compare_to?: { as_of?: unknown; as_of_seq?: unknown } | undefined;
}

export type AsOfReply = { ok: true; body: Record<string, unknown> } | { ok: false; error: string; problem: string };

/**
 * The reply for one request over a graph's fetched transitions. `truncated` is whether the fetch hit its cap: a cut over a partial window would
 * be wrong, so it is refused. A timestamp cut (the cut or `compare_to`) is refused the same way when a fetched transition has no ingest time:
 * its ingest record is missing or was not read, so where it falls against the cut is unknown. `skipped` counts the recorded transitions the
 * parser refused across the whole fetched window, not only the cut: a refused row has no transition to place against the cut. They are not in
 * the fold, and the reply reports the count as `skipped_transitions_fetched`. `compare_to` names the earlier cut the `diff` runs from.
 */
export function assembleAsOf(graphId: string, events: readonly AsOfEvent[], truncated: boolean, skipped: number, request: AsOfRequest, nowMs: number): AsOfReply {
	const cut = parseCut(request, nowMs);
	if (!cut.ok) return { ok: false, error: "as-of-invalid", problem: cut.problem };
	let compare: AsOfCut | null = null;
	if (request.compare_to !== undefined) {
		const parsed = parseCut(request.compare_to, nowMs);
		if (!parsed.ok) return { ok: false, error: "as-of-invalid", problem: `compare_to: ${parsed.problem}` };
		compare = parsed.value;
	}
	if (truncated) return { ok: false, error: "as-of-unavailable", problem: "the graph has more transitions than one read holds, so a state as of a cut cannot be answered exactly" };
	if (cut.value.basis === "ts" || compare?.basis === "ts") {
		const unstamped = events.filter((event) => event.ingested_ms === null).length;
		if (unstamped > 0) return { ok: false, error: "as-of-unavailable", problem: `${unstamped} transition${unstamped === 1 ? " has" : "s have"} no ingest record read, so a timestamp cut cannot be answered exactly; as_of_seq can` };
	}
	const at = stateAsOf(events, cut.value);
	const body: Record<string, unknown> = {
		graph_id: graphId,
		cut: { basis: cut.value.basis, value: cut.value.value, through_seq: at.through_seq },
		nodes: at.nodes,
		events_in_cut: at.events_in_cut,
		skipped_transitions_fetched: skipped,
		notice: "State is folded from the graph's recorded transitions; a timestamp cut reads when the ledger recorded each transition, not the writer-supplied wall_ts. skipped_transitions_fetched counts the refused transition rows in the whole fetched history, not only those in the cut. Structure is not included.",
	};
	if (compare !== null) body.diff = { from: { basis: compare.basis, value: compare.value }, changes: diffStates(stateAsOf(events, compare).nodes, at.nodes) };
	return { ok: true, body };
}
