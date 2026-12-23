/**
 * dispatch.machine.ts — the Session Provider dispatch lifecycle.
 *
 * This machine is the client-side mirror of the SpacetimeDB control-plane
 * `dispatches` table (see ../../spacetime-control-plane): the control plane
 * is the source of truth for dispatch state, and this machine is the
 * formalism Wave 7's continuum conversion uses to reason about — and test —
 * legal dispatch transitions before they are written as reducers.
 *
 * Lifecycle: queued -> claimed -> running -> completed | failed | cancelled,
 * with running <-> hitl_wait for HITL-gated tool approvals (the Delta /
 * Session Steering pattern: an approval rides the dispatch's HITL channel;
 * no answer = stay in hitl_wait, the host's timeout policy decides expiry).
 *
 * Machine version: 1.0.0 (package @continuum/xstate-machines 0.1.0).
 */
import { assign, setup } from 'xstate';

export const DISPATCH_MACHINE_VERSION = '1.0.0';

export interface DispatchContext {
  dispatchId: string;
  /** Seat/session identity that claimed the dispatch, once claimed. */
  claimedBy?: string | undefined;
  /** The HITL question currently open, while in hitl_wait. */
  hitlQuestion?: string | undefined;
  /** Terminal outcome note (completion summary or failure reason). */
  outcome?: string | undefined;
}

export type DispatchEvent =
  | { type: 'CLAIM'; by: string }
  | { type: 'START' }
  | { type: 'HITL_ASK'; question: string }
  | { type: 'HITL_ANSWER' }
  | { type: 'COMPLETE'; summary: string }
  | { type: 'FAIL'; reason: string }
  | { type: 'CANCEL'; reason?: string };

export const dispatchMachine = setup({
  types: {
    context: {} as DispatchContext,
    events: {} as DispatchEvent,
    input: {} as { dispatchId: string },
  },
  actions: {
    setClaimedBy: assign({
      claimedBy: ({ event }) => (event.type === 'CLAIM' ? event.by : undefined),
    }),
    setHitlQuestion: assign({
      hitlQuestion: ({ event }) => (event.type === 'HITL_ASK' ? event.question : undefined),
    }),
    clearHitlQuestion: assign({ hitlQuestion: undefined }),
    setOutcome: assign({
      outcome: ({ event }) =>
        event.type === 'COMPLETE'
          ? event.summary
          : event.type === 'FAIL'
            ? event.reason
            : event.type === 'CANCEL'
              ? (event.reason ?? 'cancelled')
              : undefined,
    }),
  },
}).createMachine({
  id: 'continuum-dispatch',
  initial: 'queued',
  context: ({ input }) => ({ dispatchId: input.dispatchId }),
  states: {
    queued: {
      on: {
        CLAIM: { target: 'claimed', actions: 'setClaimedBy' },
        CANCEL: { target: 'cancelled', actions: 'setOutcome' },
      },
    },
    claimed: {
      on: {
        START: 'running',
        CANCEL: { target: 'cancelled', actions: 'setOutcome' },
      },
    },
    running: {
      on: {
        HITL_ASK: { target: 'hitl_wait', actions: 'setHitlQuestion' },
        COMPLETE: { target: 'completed', actions: 'setOutcome' },
        FAIL: { target: 'failed', actions: 'setOutcome' },
        CANCEL: { target: 'cancelled', actions: 'setOutcome' },
      },
    },
    hitl_wait: {
      on: {
        HITL_ANSWER: { target: 'running', actions: 'clearHitlQuestion' },
        FAIL: { target: 'failed', actions: 'setOutcome' },
        CANCEL: { target: 'cancelled', actions: 'setOutcome' },
      },
    },
    completed: { type: 'final' },
    failed: { type: 'final' },
    cancelled: { type: 'final' },
  },
});
