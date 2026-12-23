/**
 * LOCAL FIXTURE state for the Substrate continuum adapter (Wave 4).
 *
 * Literal `LoopTransitionEvent`-shaped fixture events plus HTIL fixtures.
 * These drive the adapter's mirror functions only (via
 * `loop-continuum-scenario.ts`) — never the live service, never the live
 * loop. Every event is fabricated here; `wall_ts` is the fixture build
 * time and `seq` is per-graph logical order.
 */
import type { LoopTransitionEvent } from "./loop-event.ts";

const PHASE_FOR: Record<string, LoopTransitionEvent["phase"]> = {
	PHASE_QUEUED: "discuss",
	PHASE_DISCUSSED: "discuss",
	PHASE_PLANNED: "plan",
	PHASE_EXECUTING: "execute",
	PHASE_BLOCKED: "execute",
	PHASE_IN_REVIEW: "verify",
	PHASE_MERGED: "ship",
	PHASE_AUDITED: "ship",
};

let seqCounter = 0;

/** One literal fixture transition event. */
export function fixtureEvent(
	graphId: string,
	nodeId: string,
	fromState: string,
	toState: string,
	evidenceRefs: string[] = [],
): LoopTransitionEvent {
	seqCounter += 1;
	return {
		graph_id: graphId,
		node_id: nodeId,
		phase: PHASE_FOR[toState] ?? "execute",
		from_state: fromState,
		to_state: toState,
		correlation_id: `corr-${graphId}`,
		actor: "substrate-scenario-fixture",
		evidence_refs: evidenceRefs,
		idempotency_key: `idem-${graphId}-${nodeId}-${seqCounter}`,
		wall_ts: new Date().toISOString(),
		seq: seqCounter,
		schema_version: "1",
	};
}

/** A chain of fixture events walking `states` in order for one node. */
export function fixtureChain(
	graphId: string,
	nodeId: string,
	states: string[],
	auditEvidence: string[] = [],
): LoopTransitionEvent[] {
	const events: LoopTransitionEvent[] = [];
	for (let i = 0; i + 1 < states.length; i += 1) {
		const from = states[i] as string;
		const to = states[i + 1] as string;
		events.push(fixtureEvent(graphId, nodeId, from, to, to === "PHASE_AUDITED" ? auditEvidence : []));
	}
	return events;
}

/** The straight backbone QUEUED -> ... -> MERGED (audit is driven separately). */
export const BACKBONE_TO_MERGED = [
	"PHASE_QUEUED",
	"PHASE_DISCUSSED",
	"PHASE_PLANNED",
	"PHASE_EXECUTING",
	"PHASE_IN_REVIEW",
	"PHASE_MERGED",
] as const;

/** An HTIL fixture: a question opened on a node, and its answer. */
export interface HtilFixture {
	graph_id: string;
	node_id: string;
	question: string;
	correlation_id: string;
}

export function htilFixture(graphId: string, nodeId: string, question: string): HtilFixture {
	return { graph_id: graphId, node_id: nodeId, question, correlation_id: `corr-${graphId}` };
}
