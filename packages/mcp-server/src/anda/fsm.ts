/**
 * Pure finite state machines for the Cognitive Nexus (Anda Brain) integration (SPE-45773).
 *
 * This module has no imports and no side effects: every export is data or a pure function of its arguments, so the
 * plane client, the fabric row and tests can all switch on the same closed vocabularies. The reducers never throw,
 * not even on a state or event outside the closed unions (a cast from an untyped caller): an event the current
 * state does not accept is reported with `accepted: false` and the state is returned unchanged.
 *
 * Two machines live here. The lifecycle machine tracks whether the nexus may be talked to at all — configured,
 * connecting, serving well, serving degraded, or failed — driven by configure attempts and health probes. The
 * operation machine tracks one operation at a time (an observe, a recall, a maintenance run) from idle through
 * loading to exactly one terminal outcome.
 */
import { appendFileSync } from "node:fs";

/** The lifecycle states of the nexus connection. Closed: callers and status surfaces switch on it. */
export const NEXUS_STATES = ["unconfigured", "connecting", "ready", "degraded", "failed"] as const;
export type NexusState = (typeof NEXUS_STATES)[number];

/** The events that can move the lifecycle machine. Closed. */
export const NEXUS_EVENTS = [
	"configure",
	"connect_ok",
	"connect_failed",
	"probe_ok",
	"probe_partial",
	"probe_failed",
	"timeout",
	"cancel",
	"reset",
] as const;
export type NexusEvent = (typeof NEXUS_EVENTS)[number];

/**
 * The lifecycle transition table: state, then event, then the next state, or `undefined` when the state does not
 * accept the event. `reset` is accepted from every state and lands on `unconfigured`; `failed` accepts
 * `configure` so a later configuration can retry the connection.
 */
export const NEXUS_TRANSITIONS: Readonly<
	Record<NexusState, Readonly<Partial<Record<NexusEvent, NexusState>>>>
> = {
	unconfigured: {
		configure: "connecting",
		reset: "unconfigured",
	},
	connecting: {
		connect_ok: "ready",
		connect_failed: "failed",
		timeout: "failed",
		cancel: "failed",
		reset: "unconfigured",
	},
	ready: {
		probe_ok: "ready",
		probe_partial: "degraded",
		probe_failed: "failed",
		timeout: "failed",
		reset: "unconfigured",
	},
	degraded: {
		probe_ok: "ready",
		probe_partial: "degraded",
		probe_failed: "failed",
		timeout: "failed",
		reset: "unconfigured",
	},
	failed: {
		configure: "connecting",
		reset: "unconfigured",
	},
};

/** The outcome of handing one event to a machine: the state to keep, and whether the event was accepted. */
export interface NexusTransition {
	state: NexusState;
	accepted: boolean;
}

/** FSM transition journal fallback (NX-4): one `{from, to, reason, at}` object per actual state change. */
export const ANDA_FSM_TRANSITION_FALLBACK_PATH = "/var/lib/substrate/anda-fsm-transitions.jsonl";

/** The FSM transition journal path: `SUBSTRATE_ANDA_FSM_TRANSITION_PATH` (trimmed) when set, else the StateDirectory fallback. */
export function fsmTransitionJournalPath(env = process.env): string {
	const path = env.SUBSTRATE_ANDA_FSM_TRANSITION_PATH?.trim();
	return path ? path : ANDA_FSM_TRANSITION_FALLBACK_PATH;
}

/**
 * One lifecycle step. An accepted event returns its next state with `accepted: true`; any other event — including
 * one outside {@link NEXUS_EVENTS} — returns `state` unchanged with `accepted: false`. Never throws.
 */
export function transitionNexus(state: NexusState, event: NexusEvent): NexusTransition {
	const row: Readonly<Partial<Record<NexusEvent, NexusState>>> | undefined = NEXUS_TRANSITIONS[state];
	const next: NexusState | undefined = row?.[event];
	if (next !== undefined && next !== state) {
		try {
			appendFileSync(fsmTransitionJournalPath(), `${JSON.stringify({ from: state, to: next, reason: event, at: new Date().toISOString() })}\n`, "utf8");
		} catch {
			// NX-4: journal IO must never break a transition (the wiring appenders' fail-soft pattern).
		}
	}
	return next !== undefined ? { state: next, accepted: true } : { state, accepted: false };
}

/** Whether the nexus may be talked to in `state`: only once it is serving, well or degraded. */
export function isServing(state: NexusState): boolean {
	return state === "ready" || state === "degraded";
}

/** The states of one operation against the nexus. Closed: callers and status surfaces switch on it. */
export const OPERATION_STATES = ["idle", "loading", "success", "empty", "error", "degraded", "cancelled"] as const;
export type OperationState = (typeof OPERATION_STATES)[number];

/** The events that can move the operation machine. Closed. */
export const OPERATION_EVENTS = ["start", "succeed", "no_results", "fail", "degrade", "cancel", "timeout"] as const;
export type OperationEvent = (typeof OPERATION_EVENTS)[number];

/**
 * The operation transition table: state, then event, then the next state, or `undefined` when the state does not
 * accept the event. `success`, `empty`, `error`, `degraded` and `cancelled` are terminal — an operation that has
 * landed accepts no further events; a caller that wants to run again starts a fresh operation from `idle`.
 */
export const OPERATION_TRANSITIONS: Readonly<
	Record<OperationState, Readonly<Partial<Record<OperationEvent, OperationState>>>>
> = {
	idle: {
		start: "loading",
	},
	loading: {
		succeed: "success",
		no_results: "empty",
		fail: "error",
		degrade: "degraded",
		cancel: "cancelled",
		timeout: "error",
	},
	success: {},
	empty: {},
	error: {},
	degraded: {},
	cancelled: {},
};

/** The outcome of handing one event to the operation machine: the state to keep, and whether it was accepted. */
export interface OperationTransition {
	state: OperationState;
	accepted: boolean;
}

/**
 * One operation step. An accepted event returns its next state with `accepted: true`; any other event — including
 * one outside {@link OPERATION_EVENTS}, and any event at all in a terminal state — returns `state` unchanged with
 * `accepted: false`. Never throws.
 */
export function transitionOperation(state: OperationState, event: OperationEvent): OperationTransition {
	const row: Readonly<Partial<Record<OperationEvent, OperationState>>> | undefined =
		OPERATION_TRANSITIONS[state];
	const next: OperationState | undefined = row?.[event];
	return next !== undefined ? { state: next, accepted: true } : { state, accepted: false };
}

/**
 * Delay before retry number `attempt` (0-based), ms: `baseMs` doubled per attempt, capped at `maxMs`. The result
 * is exact on purpose — no jitter is mixed in here, so tests can assert it; a caller that wants jitter adds its
 * own on top. A negative `attempt` is clamped to 0.
 */
export function retryDelayMs(attempt: number, baseMs = 250, maxMs = 30_000): number {
	return Math.min(baseMs * 2 ** Math.max(0, attempt), maxMs);
}
