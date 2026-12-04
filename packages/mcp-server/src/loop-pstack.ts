/**
 * GSPL loop enhance unit 2: the pstack lifecycle mapper.
 *
 * Pure mapping between pstack host states and GSPL loop phases. Reads no
 * I/O, writes no FSM state (one-writer rule): the results are records a
 * caller threads into the loop transition / hotstate surfaces itself.
 *
 * Two decisions live here:
 * - {@link classifyPstack}: whether a pstack run is `required` (its result
 *   gates hot-state pending) or `advisory` (records-only). Required iff
 *   strict-armed OR units-dispatched OR playbook-sole-executor; advisory
 *   is the default when no signal holds.
 * - {@link pstackToLoopTransition}: the loop phase a pstack host state
 *   maps onto, with the host state preserved in `to_state` as
 *   `pstack:<state>` so the origin is never lost.
 *
 * Phase mapping (all eight anchor host states):
 * - `validating` (+ the `start` alias): pre-execution triage -> `discuss`.
 * - `running`: actively executing -> `execute`.
 * - `completed` / `stopped` / `skipped`: terminal, no work remaining ->
 *   `ship`. `skipped` groups with `completed`/`stopped` because a skipped
 *   run is also finished: it will not be resumed.
 * - `blocked` / `degraded` / `orphaned`: non-terminal and needing
 *   attention -> `verify`. `orphaned` groups with `blocked`/`degraded`
 *   because an orphaned run (owner gone) is not a successful outcome: it
 *   must be re-checked, never shipped.
 *
 * The mapper never fabricates a `from_state`: it receives no previous
 * host state, so {@link LoopTransitionLike} carries no origin field. A
 * caller that needs a full wire event supplies its own `from_state`.
 */
import type { LoopPhase, LoopTransitionEvent } from "./loop-event.ts";
import { LOOP_TRANSITION_SCHEMA_VERSION } from "./loop-event.ts";

/** The eight pstack host states, in lifecycle order. */
export const PSTACK_HOST_STATES = [
	"validating",
	"running",
	"completed",
	"skipped",
	"degraded",
	"blocked",
	"stopped",
	"orphaned",
] as const;

/** A pstack host state. `start` is accepted as an alias for `validating`. */
export type PstackHostState = (typeof PSTACK_HOST_STATES)[number] | "start";

/** Whether a pstack run gates hot-state pending (`required`) or is records-only (`advisory`). */
export type PstackClassification = "required" | "advisory";

/** The three independent required-signals `classifyPstack` reads. */
export interface PstackSignals {
	strictArmed: boolean;
	unitsDispatched: boolean;
	playbookSoleExecutor: boolean;
}

/** Input to `pstackToLoopTransition`. `classification` does not alter the transition (see below). */
export interface PstackTransitionInput {
	graphId: string;
	nodeId: string;
	hostState: PstackHostState;
	classification: PstackClassification;
	correlationId: string;
	seq: number;
}

/**
 * The records-only loop projection of one pstack host state: the fields
 * loop consumers need to place it, without inventing an origin.
 */
export interface LoopTransitionLike {
	graph_id: string;
	node_id: string;
	phase: LoopPhase;
	to_state: string;
	correlation_id: string;
	seq: number;
}

/** Host state -> loop phase. Exhaustive over `PstackHostState` by construction. */
const PSTACK_PHASE_MAP: Record<PstackHostState, LoopPhase> = {
	validating: "discuss",
	start: "discuss",
	running: "execute",
	completed: "ship",
	stopped: "ship",
	skipped: "ship",
	blocked: "verify",
	degraded: "verify",
	orphaned: "verify",
};

/**
 * `required` iff any required-signal holds (strict-armed, units-dispatched
 * or playbook-sole-executor), else `advisory`. Each signal independently
 * suffices; the all-false case is the only advisory outcome.
 */
export function classifyPstack(signals: PstackSignals): PstackClassification {
	return signals.strictArmed || signals.unitsDispatched || signals.playbookSoleExecutor ? "required" : "advisory";
}

/**
 * Whether a run with this classification gates hot-state pending: `true`
 * only for `required`. Advisory runs are records-only and never gate.
 */
export function gatePendingFor(classification: PstackClassification): boolean {
	return classification === "required";
}

/**
 * Project one pstack host state onto the loop transition surface: the
 * phase comes from {@link PSTACK_PHASE_MAP}, the host state is preserved
 * verbatim in `to_state` as `pstack:<state>`, and ids/sequence pass
 * through untouched. `classification` is accepted so callers can thread
 * the classify-then-map pair in one value, but it never changes the
 * transition — gating is decided separately by {@link gatePendingFor}.
 * Throws on a host state outside `PstackHostState` (fail-closed: an
 * unmapped host state is never silently coerced to a phase).
 */
export function pstackToLoopTransition(input: PstackTransitionInput): LoopTransitionLike {
	const phase = PSTACK_PHASE_MAP[input.hostState];
	if (phase === undefined) {
		throw new Error(`unknown pstack host state: ${String(input.hostState)}`);
	}
	return {
		graph_id: input.graphId,
		node_id: input.nodeId,
		phase,
		to_state: `pstack:${input.hostState}`,
		correlation_id: input.correlationId,
		seq: input.seq,
	};
}
/**
 * Hosted transition logs (S7 7.1): sibling FSMs stay authoritative;
 * Substrate is log and lens, never driver. This section generalises the
 * pstack host-state -> loop-phase mapper above into the hosted-origin
 * surface the Swarm stage mapper (in `loop-swarm-feed.ts`) reuses: every
 * hosted transition is recorded as a loop transition event whose origin
 * is preserved in an origin-prefixed actor (`pstack:<state>`,
 * `swarm:<stage>`) and in the origin-prefixed `to_state`, so the origin
 * is never lost downstream. Unknown origin values are refused typed
 * (never coerced to a phase or a neighbouring origin); the refusal names
 * the origin that was received.
 */

/** The hosted origins whose sibling FSMs record loop transitions. Closed: anything else is refused. */
export const HOSTED_ORIGINS = ["swarm", "pstack"] as const;

/** A hosted origin. `swarm` is the A01 workflow FSM; `pstack` the pstack host FSM. */
export type HostedOrigin = (typeof HOSTED_ORIGINS)[number];

/** The closed set of refusal codes the hosted recording functions carry. */
export const HOSTED_REFUSAL_CODES = ["unknown-origin", "unknown-origin-value"] as const;

/** A refusal code of the hosted transition-recording surface. */
export type HostedRefusalCode = (typeof HOSTED_REFUSAL_CODES)[number];

/** A hosted refusal: `code` from the closed set; `origin` names the received origin, verbatim. */
export interface HostedTransitionRefusal {
	code: HostedRefusalCode;
	origin: string;
	message: string;
}

/** What the hosted recording functions return: the recorded event, or a typed refusal. */
export type HostedRecordResult = { type: "recorded"; event: LoopTransitionEvent } | { type: "refused"; reason: HostedTransitionRefusal };

/** Whether `raw` is a hosted origin. Anything else is refused, never coerced. */
export function isHostedOrigin(raw: unknown): raw is HostedOrigin {
	return typeof raw === "string" && (HOSTED_ORIGINS as readonly string[]).includes(raw);
}

/** The origin-prefixed actor for one hosted value: `origin:value`. */
export function hostedActor(origin: HostedOrigin, value: string): string {
	return `${origin}:${value}`;
}

/**
 * Validate a received origin. Known origins pass as `ok`; anything else
 * is refused with code `unknown-origin`, naming the received value in
 * `origin` and in the message, verbatim — never coerced to a neighbour.
 */
export function validateHostedOrigin(raw: unknown): { type: "ok"; origin: HostedOrigin } | { type: "refused"; reason: HostedTransitionRefusal } {
	if (isHostedOrigin(raw)) return { type: "ok", origin: raw };
	const received = String(raw);
	return { type: "refused", reason: { code: "unknown-origin", origin: received, message: `unknown hosted origin: ${received}` } };
}

/**
 * Parse an origin-prefixed actor of the form `origin:value`. Returns the
 * origin and value when the origin is a hosted origin and the value is
 * non-empty; null otherwise (an unknown origin is not attributed to any
 * sibling FSM).
 */
export function parseHostedActor(actor: string): { origin: HostedOrigin; value: string } | null {
	const colon = actor.indexOf(":");
	if (colon <= 0) return null;
	const origin = actor.slice(0, colon);
	const value = actor.slice(colon + 1);
	if (!isHostedOrigin(origin) || value.length === 0) return null;
	return { origin, value };
}

/** Input to `recordPstackLoopEvent`. `fromState` is the sibling FSM's reported predecessor; never fabricated here. */
export interface PstackLoopEventInput {
	graphId: string;
	nodeId: string;
	hostState: PstackHostState;
	fromState: string;
	correlationId: string;
	seq: number;
	wallTs: string;
	idempotencyKey: string;
}

function hostedValueRefused(origin: HostedOrigin, value: string): HostedRecordResult {
	return { type: "refused", reason: { code: "unknown-origin-value", origin, message: `unknown ${origin} origin value: ${value}` } };
}

/**
 * Record one pstack host-state transition as a loop transition event:
 * the phase comes from {@link PSTACK_PHASE_MAP}, the actor is
 * `pstack:<state>` and `to_state` is `pstack:<state>`, so the origin is
 * preserved. A host state outside `PstackHostState` is refused typed
 * with code `unknown-origin-value`, naming the received state — never
 * coerced to a phase. `fromState` is threaded verbatim from the sibling
 * FSM (the log never invents a predecessor). This records only; it
 * writes no FSM state and gates nothing.
 */
export function recordPstackLoopEvent(input: PstackLoopEventInput): HostedRecordResult {
	const phase = PSTACK_PHASE_MAP[input.hostState];
	if (phase === undefined) return hostedValueRefused("pstack", String(input.hostState));
	const event: LoopTransitionEvent = {
		graph_id: input.graphId,
		node_id: input.nodeId,
		phase,
		from_state: input.fromState,
		to_state: `pstack:${input.hostState}`,
		correlation_id: input.correlationId,
		actor: hostedActor("pstack", input.hostState),
		evidence_refs: [],
		idempotency_key: input.idempotencyKey,
		wall_ts: input.wallTs,
		seq: input.seq,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
	};
	return { type: "recorded", event };
}
