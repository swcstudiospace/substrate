/**
 * The seam's delivery rules: authenticated and de-duplicable requests, superseded intents never sent, abandoned
 * claims taken again, backoff then dead letter, and only open sessions on the right surface accept work.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { TimeDuration } from 'spacetimedb';
import { createModuleTestHarness, TestAuth, type TestHttpResponse } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  setBridgeUrl,
  setBridgeToken,
  registerSession,
  closeSession,
  bindConnector,
  unbindConnector,
  completeDispatch,
  failDispatch,
  openDispatch,
  claimDispatch,
  startDispatch,
  askHitl,
  cancelDispatch,
  issueSteering,
  decideSteering,
  enqueueSeamRequest,
  drainSeamRequests,
} from '../src/index.js';
import * as moduleExports from '../src/index.js';

const REF = 'ledger://events/e1';
const HASH = `sha256:${'a'.repeat(64)}`;

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const auth = TestAuth.internal();
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const tx = <T,>(body: (ctx: Ctx) => T): T => harness.withReducerTx(auth, body);
const advance = (seconds: number) => harness.clock.advance(new TimeDuration(BigInt(seconds) * 1_000_000n));
const TOKEN = 't'.repeat(32);
tx((ctx) => init(ctx, {}));
tx((ctx) => setBridgeUrl(ctx, { url: 'https://bridge.invalid/seam' }));
tx((ctx) => setBridgeToken(ctx, { token: TOKEN }));

interface Sent { authorization: string; body: { request_id: string; kind: string; payload: string } }

function drain(status = 200): Sent[] {
  const sent: Sent[] = [];
  const ctx = harness
    .procedureContextBuilder(auth)
    .http((_test, request, body): TestHttpResponse => {
      const header = request.headers.entries.find((entry) => entry.name.toLowerCase() === 'authorization');
      sent.push({
        authorization: header ? new TextDecoder().decode(header.value) : '',
        body: JSON.parse(new TextDecoder().decode(body)),
      });
      return { code: status, headers: { entries: [] }, version: { tag: 'Http11' }, body: '' };
    })
    .build();
  drainSeamRequests(ctx, { limit: 100 });
  return sent;
}

const rows = () => tx((ctx) => [...ctx.db.cpSeamRequest.iter()]);
const rowWith = (text: string) => {
  const row = rows().find((r) => r.payload.includes(text));
  assert.ok(row, `no seam row containing ${text}`);
  return row;
};
const session = (id: string) => tx((ctx) => registerSession(ctx, { session_id: id, principal: 'p', surface: 'kanbanos' }));
const dispatch = (id: string, sessionId: string, surface = 'kanbanos') =>
  tx((ctx) => openDispatch(ctx, { dispatch_id: id, session_id: sessionId, surface, payload_ref: 'r', payload_hash: 'h' }));

test('delivery carries the owner-set bearer token and the request id', () => {
  tx((ctx) => enqueueSeamRequest(ctx, { kind: 'ledger.append', payload: '{"n":"auth"}' }));
  const sent = drain();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(sent[0].body.request_id, String(rowWith('"auth"').request_id));
  assert.equal(rowWith('"auth"').state, 'done');
});

test('a rejected steering command is never sent', () => {
  session('s-steer');
  tx((ctx) => issueSteering(ctx, { command_id: 'c-rejected', target_session_id: 's-steer', kind: 'note', payload_ref: REF, payload_hash: HASH }));
  tx((ctx) => decideSteering(ctx, { command_id: 'c-rejected', decision: 'rejected' }));
  assert.equal(drain().length, 0);
  assert.equal(rowWith('c-rejected').state, 'failed');
  assert.match(rowWith('c-rejected').last_error, /superseded: steering command rejected/);
});

test("a cancelled dispatch's question is never sent, and it keeps no open question", () => {
  session('s-hitl');
  dispatch('d-hitl', 's-hitl');
  tx((ctx) => claimDispatch(ctx, { dispatch_id: 'd-hitl', claimed_by: 'seat' }));
  tx((ctx) => startDispatch(ctx, { dispatch_id: 'd-hitl' }));
  tx((ctx) => askHitl(ctx, { dispatch_id: 'd-hitl', question_ref: 'ledger://events/ship', question_hash: HASH }));
  tx((ctx) => cancelDispatch(ctx, { dispatch_id: 'd-hitl' }));
  assert.equal(drain().length, 0);
  assert.equal(rowWith('ledger://events/ship').state, 'failed');
  const row = tx((ctx) => ctx.db.cpDispatch.dispatch_id.find('d-hitl'));
  assert.equal(row?.hitl_question, '');
  assert.equal(row?.outcome, 'cancelled');
});

test('a claim abandoned mid-delivery is taken again only after the lease', () => {
  tx((ctx) => enqueueSeamRequest(ctx, { kind: 'anchor.submit', payload: '{"n":"crash"}' }));
  // A drain that claimed the row and then stopped before recording an outcome.
  tx((ctx) => {
    const row = [...ctx.db.cpSeamRequest.iter()].find((r) => r.payload.includes('crash'));
    assert.ok(row);
    ctx.db.cpSeamRequest.request_id.update({ ...row, state: 'dispatched', attempts: 1, updated_at: ctx.timestamp });
  });
  assert.equal(drain().length, 0);
  advance(301);
  assert.equal(drain().length, 1);
  assert.equal(rowWith('crash').state, 'done');
});

test('failures back off, then dead-letter after five attempts', () => {
  tx((ctx) => enqueueSeamRequest(ctx, { kind: 'thread.project', payload: '{"n":"down"}' }));
  assert.equal(drain(503).length, 1);
  assert.equal(drain(503).length, 0, 'no retry inside the backoff');
  for (let attempt = 2; attempt <= 5; attempt++) {
    advance(400);
    assert.equal(drain(503).length, 1, `attempt ${attempt}`);
  }
  const row = rowWith('"down"');
  assert.equal(row.state, 'failed');
  assert.equal(row.attempts, 5);
  assert.match(row.last_error, /503/);
  advance(400);
  assert.equal(drain().length, 0);
});

test('work needs an open session on the same surface', () => {
  session('s-open');
  assert.throws(() => dispatch('d-surface', 's-open', 'omp'), /runs on kanbanos/);
  tx((ctx) => closeSession(ctx, { session_id: 's-open' }));
  assert.throws(() => dispatch('d-closed', 's-open'), /is closed/);
  assert.throws(
    () => tx((ctx) => issueSteering(ctx, { command_id: 'c-closed', target_session_id: 's-open', kind: 'note', payload_ref: REF, payload_hash: HASH })),
    /is closed/,
  );
});

test('a closed session stays closed, a binding moves only after unbind, and the bridge URL holds no credential', () => {
  session('s-reuse');
  assert.doesNotThrow(() => session('s-reuse'));
  assert.throws(() => tx((ctx) => registerSession(ctx, { session_id: 's-reuse', principal: 'p', surface: 'omp' })), /belongs to p on kanbanos/);
  tx((ctx) => closeSession(ctx, { session_id: 's-reuse' }));
  assert.throws(() => session('s-reuse'), /is closed/);
  const bind = (external: string, thread: string) =>
    tx((ctx) => bindConnector(ctx, { binding_id: 'b1', connector: 'duet', source: 'duet', external_id: external, thread_id: thread }));
  bind('e1', '');
  assert.doesNotThrow(() => bind('e1', 't1'));
  assert.throws(() => bind('e2', 't1'), /unbind it first/);
  assert.throws(() => bind('e1', 't2'), /unbind it first/);
  assert.throws(() => tx((ctx) => setBridgeUrl(ctx, { url: 'https://user:pass@bridge.invalid/seam' })), /without credentials/);
});

test('a question, outcome or reason cannot be empty, and a rebind restarts bound_at', () => {
  session('s-empty');
  dispatch('d-empty', 's-empty');
  tx((ctx) => claimDispatch(ctx, { dispatch_id: 'd-empty', claimed_by: 'seat' }));
  tx((ctx) => startDispatch(ctx, { dispatch_id: 'd-empty' }));
  assert.throws(() => tx((ctx) => askHitl(ctx, { dispatch_id: 'd-empty', question_ref: '', question_hash: HASH })), /needs a reference/);
  assert.throws(() => tx((ctx) => completeDispatch(ctx, { dispatch_id: 'd-empty', outcome_ref: 'all went well', outcome_hash: HASH })), /needs a reference/);
  assert.throws(() => tx((ctx) => failDispatch(ctx, { dispatch_id: 'd-empty', reason_ref: REF, reason_hash: 'it broke' })), /needs a sha256/);
  const bind = () => tx((ctx) => bindConnector(ctx, { binding_id: 'b-time', connector: 'duet', source: 'duet', external_id: 'e', thread_id: 't' }));
  const boundAt = () => tx((ctx) => ctx.db.cpConnectorBinding.binding_id.find('b-time'))?.bound_at.microsSinceUnixEpoch;
  bind();
  const first = boundAt();
  tx((ctx) => unbindConnector(ctx, { binding_id: 'b-time' }));
  advance(60);
  bind();
  assert.notEqual(boundAt(), first);
});

test('only the enumerated seam kinds are accepted', () => {
  assert.throws(() => tx((ctx) => enqueueSeamRequest(ctx, { kind: 'shell.exec', payload: '{}' })), /unknown seam kind/);
});
