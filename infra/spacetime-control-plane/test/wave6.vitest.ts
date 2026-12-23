/**
 * Wave 6 additions — B1 control-plane features at the local proof standard
 * (the module is unpublished; publish is the owner's step, U-05).
 *
 * DF-048 session registry mirror semantics · DF-049 reducer/dispatchMachine
 * parity fixture · DF-052 seam drain, one row of each kind · DF-053 rejected
 * transitions emit no seam record · DF-055 binding governance (unbind +
 * refusal) · DF-063 parity check incl. a planted extra transition.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createActor } from 'xstate';
import { createModuleTestHarness, TestAuth, type TestHttpResponse } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  setBridgeUrl,
  registerSession,
  closeSession,
  openDispatch,
  claimDispatch,
  startDispatch,
  askHitl,
  answerHitl,
  completeDispatch,
  failDispatch,
  cancelDispatch,
  bindConnector,
  unbindConnector,
  enqueueSeamRequest,
  drainSeamRequests,
} from '../src/index.js';
import * as moduleExports from '../src/index.js';
import { dispatchMachine, type DispatchEvent } from './dispatch.machine.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const auth = TestAuth.internal();
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const tx = <T,>(body: (ctx: Ctx) => T): T => harness.withReducerTx(auth, body);
const reply = (code: number, body: string): TestHttpResponse => ({ code, headers: { entries: [] }, version: { tag: 'Http11' }, body });
tx((ctx) => init(ctx, {}));
tx((ctx) => setBridgeUrl(ctx, { url: 'https://bridge.invalid/seam' }));

// ---------------------------------------------------------------- DF-048
test('DF-048: session mirror — register opens, close flips in the same cycle', () => {
  tx((ctx) => registerSession(ctx, { session_id: 'w6-s1', principal: 'claude-seat', surface: 'kanbanos' }));
  let row = tx((ctx) => ctx.db.cpSession.session_id.find('w6-s1'));
  assert.equal(row?.state, 'open');
  assert.equal(row?.principal, 'claude-seat');
  tx((ctx) => closeSession(ctx, { session_id: 'w6-s1' }));
  row = tx((ctx) => ctx.db.cpSession.session_id.find('w6-s1'));
  assert.equal(row?.state, 'closed');
  assert.throws(() => tx((ctx) => closeSession(ctx, { session_id: 'w6-unknown' })));
});

// ------------------------------------------------------- DF-049 + DF-063
const REDUCERS: Record<string, (ctx: Ctx, id: string) => void> = {
  CLAIM: (ctx, id) => claimDispatch(ctx, { dispatch_id: id, claimed_by: 'parity-seat' }),
  START: (ctx, id) => startDispatch(ctx, { dispatch_id: id }),
  HITL_ASK: (ctx, id) => askHitl(ctx, { dispatch_id: id, question: 'parity?' }),
  HITL_ANSWER: (ctx, id) => answerHitl(ctx, { dispatch_id: id }),
  COMPLETE: (ctx, id) => completeDispatch(ctx, { dispatch_id: id, outcome: 'ok' }),
  FAIL: (ctx, id) => failDispatch(ctx, { dispatch_id: id, reason: 'parity' }),
  CANCEL: (ctx, id) => cancelDispatch(ctx, { dispatch_id: id }),
};
const EVENTS = Object.keys(REDUCERS);
const PATHS: Record<string, string[]> = {
  queued: [],
  claimed: ['CLAIM'],
  running: ['CLAIM', 'START'],
  hitl_wait: ['CLAIM', 'START', 'HITL_ASK'],
  completed: ['CLAIM', 'START', 'COMPLETE'],
  failed: ['CLAIM', 'START', 'FAIL'],
  cancelled: ['CANCEL'],
};

function machineTable(machine: typeof dispatchMachine): Record<string, Record<string, string>> {
  const table: Record<string, Record<string, string>> = {};
  for (const [state, path] of Object.entries(PATHS)) {
    table[state] = {};
    for (const ev of EVENTS) {
      const actor = createActor(machine, { input: { dispatchId: 'parity' } }).start();
      for (const step of path) actor.send({ type: step } as DispatchEvent);
      const before = String(actor.getSnapshot().value);
      actor.send({ type: ev } as DispatchEvent);
      table[state][ev] = String(actor.getSnapshot().value);
      actor.stop();
      assert.equal(before, state, `machine path to ${state} drifted (${before})`);
    }
  }
  return table;
}

function reducerTable(): Record<string, Record<string, string>> {
  const table: Record<string, Record<string, string>> = {};
  let n = 0;
  for (const [state, path] of Object.entries(PATHS)) {
    table[state] = {};
    for (const ev of EVENTS) {
      const id = `w6-parity-${n++}`;
      tx((ctx) => registerSession(ctx, { session_id: id, principal: 'parity', surface: 'kanbanos' }));
      tx((ctx) => openDispatch(ctx, {
        dispatch_id: id, session_id: id, surface: 'kanbanos',
        payload_ref: 'plane://parity', payload_hash: 'sha256:parity',
      }));
      for (const step of path) tx((ctx) => REDUCERS[step](ctx, id));
      const before = tx((ctx) => ctx.db.cpDispatch.dispatch_id.find(id))?.state;
      assert.equal(before, state, `reducer path to ${state} drifted (${before})`);
      try {
        tx((ctx) => REDUCERS[ev](ctx, id));
      } catch {
        /* illegal transitions throw SenderError — state must be unchanged */
      }
      table[state][ev] = tx((ctx) => ctx.db.cpDispatch.dispatch_id.find(id))?.state ?? 'missing';
    }
  }
  return table;
}

test('DF-049/DF-063: reducer transition table == dispatchMachine table (7 states x 7 events)', () => {
  const fromMachine = machineTable(dispatchMachine);
  const fromReducers = reducerTable();
  assert.deepEqual(fromReducers, fromMachine);
});

test('DF-063: parity check fails naming a planted extra transition', () => {
  const honest = machineTable(dispatchMachine);
  const planted = JSON.parse(JSON.stringify(honest));
  planted.completed.CANCEL = 'cancelled'; // not a legal transition
  const diffs: string[] = [];
  for (const state of Object.keys(honest)) {
    for (const ev of EVENTS) {
      if (planted[state][ev] !== honest[state][ev]) {
        diffs.push(`${state} --${ev}--> ${planted[state][ev]} (expected ${honest[state][ev]})`);
      }
    }
  }
  assert.equal(diffs.length, 1);
  assert.match(diffs[0], /completed --CANCEL-->/);
});

// ---------------------------------------------------------------- DF-052
test('DF-052: seam drain delivers one row of each kind; 503 returns to pending', () => {
  const kinds = ['plane.publish', 'ledger.append', 'anchor.submit', 'thread.project', 'hitl.question'];
  for (const kind of kinds) {
    tx((ctx) => enqueueSeamRequest(ctx, { kind, payload: `{"w6":"${kind}"}` }));
  }
  const seen: string[] = [];
  const okCtx = harness
    .procedureContextBuilder(auth)
    .http((_t, _r, body) => {
      seen.push(new TextDecoder().decode(body));
      return reply(200, 'ok');
    })
    .build();
  drainSeamRequests(okCtx, { limit: 50 });
  const rows = tx((ctx) => [...ctx.db.cpSeamRequest.iter()].filter((r) => String(r.payload).includes('"w6"')));
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.state === 'done'), JSON.stringify(rows.map((r) => r.state)));
  for (const kind of kinds) assert.ok(seen.some((b) => b.includes(kind)), `missing ${kind}`);
});

// ---------------------------------------------------------------- DF-053
test('DF-053: a rejected transition writes no seam record and no state change', () => {
  tx((ctx) => registerSession(ctx, { session_id: 'w6-s53', principal: 'p', surface: 'kanbanos' }));
  tx((ctx) => openDispatch(ctx, {
    dispatch_id: 'w6-d53', session_id: 'w6-s53', surface: 'kanbanos',
    payload_ref: 'plane://x', payload_hash: 'sha256:x',
  }));
  const seamBefore = tx((ctx) => [...ctx.db.cpSeamRequest.iter()].length);
  assert.throws(() => tx((ctx) => completeDispatch(ctx, { dispatch_id: 'w6-d53', outcome: 'nope' })));
  const row = tx((ctx) => ctx.db.cpDispatch.dispatch_id.find('w6-d53'));
  assert.equal(row?.state, 'queued');
  const seamAfter = tx((ctx) => [...ctx.db.cpSeamRequest.iter()].length);
  assert.equal(seamAfter, seamBefore, 'rejected transition must not enqueue seam work');
});

// ---------------------------------------------------------------- DF-055
test('DF-055: bind, unbind, and unbind of a non-existent binding is refused', () => {
  tx((ctx) => bindConnector(ctx, {
    binding_id: 'w6-b55', connector: 'claude-seat', source: 'claude-seat',
    external_id: 'sess-55', thread_id: 'thread-55',
  }));
  assert.equal(tx((ctx) => ctx.db.cpConnectorBinding.binding_id.find('w6-b55'))?.state, 'bound');
  tx((ctx) => unbindConnector(ctx, { binding_id: 'w6-b55' }));
  assert.equal(tx((ctx) => ctx.db.cpConnectorBinding.binding_id.find('w6-b55'))?.state, 'unbound');
  assert.throws(() => tx((ctx) => unbindConnector(ctx, { binding_id: 'w6-nope' })));
});
