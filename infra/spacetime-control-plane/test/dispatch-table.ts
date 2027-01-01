/**
 * The estate dispatch lifecycle as data (@continuum/xstate-machines 0.1.0, dispatch machine 1.0.0): for each state,
 * the state each event leads to (unchanged when the event is illegal there). Generated from that machine; the reducers
 * are checked against it. Data rather than the machine, so this module depends on no statechart library.
 */
export const DISPATCH_TABLE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  queued: { CLAIM: 'claimed', START: 'queued', HITL_ASK: 'queued', HITL_ANSWER: 'queued', COMPLETE: 'queued', FAIL: 'queued', CANCEL: 'cancelled' },
  claimed: { CLAIM: 'claimed', START: 'running', HITL_ASK: 'claimed', HITL_ANSWER: 'claimed', COMPLETE: 'claimed', FAIL: 'claimed', CANCEL: 'cancelled' },
  running: { CLAIM: 'running', START: 'running', HITL_ASK: 'hitl_wait', HITL_ANSWER: 'running', COMPLETE: 'completed', FAIL: 'failed', CANCEL: 'cancelled' },
  hitl_wait: { CLAIM: 'hitl_wait', START: 'hitl_wait', HITL_ASK: 'hitl_wait', HITL_ANSWER: 'running', COMPLETE: 'hitl_wait', FAIL: 'failed', CANCEL: 'cancelled' },
  completed: { CLAIM: 'completed', START: 'completed', HITL_ASK: 'completed', HITL_ANSWER: 'completed', COMPLETE: 'completed', FAIL: 'completed', CANCEL: 'completed' },
  failed: { CLAIM: 'failed', START: 'failed', HITL_ASK: 'failed', HITL_ANSWER: 'failed', COMPLETE: 'failed', FAIL: 'failed', CANCEL: 'failed' },
  cancelled: { CLAIM: 'cancelled', START: 'cancelled', HITL_ASK: 'cancelled', HITL_ANSWER: 'cancelled', COMPLETE: 'cancelled', FAIL: 'cancelled', CANCEL: 'cancelled' },
};
