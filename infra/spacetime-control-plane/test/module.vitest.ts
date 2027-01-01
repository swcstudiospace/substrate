/**
 * Local proof harness for the Substrate control-plane module.
 * Runs the real reducers/procedure against the SDK's in-memory test host
 * (spacetimedb/server/test-utils) — no cloud, no spacetime CLI.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createModuleTestHarness, TestAuth, type TestHttpResponse } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  setBridgeUrl,
  setBridgeToken,
  registerSession,
  openDispatch,
  claimDispatch,
  startDispatch,
  askHitl,
  answerHitl,
  completeDispatch,
  issueSteering,
  decideSteering,
  bindConnector,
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
const reply = (code: number, body: string): TestHttpResponse => ({ code, headers: { entries: [] }, version: { tag: 'Http11' }, body });
tx((ctx) => init(ctx, {}));
tx((ctx) => setBridgeUrl(ctx, { url: 'https://bridge.invalid/seam' }));
tx((ctx) => setBridgeToken(ctx, { token: 't'.repeat(32) }));

function seedSessionAndDispatch() {
  tx((ctx) => registerSession(ctx, { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' }));
  tx((ctx) =>
    openDispatch(ctx, {
      dispatch_id: 'd1',
      session_id: 's1',
      surface: 'kanbanos',
      payload_ref: 'plane://prompts/d1',
      payload_hash: 'sha256:abc',
    }),
  );
}

test('session + dispatch lifecycle reducers enforce the transition table', () => {
  seedSessionAndDispatch();
  const d = () => tx((ctx) => ctx.db.cpDispatch.dispatch_id.find('d1'));
  assert.equal(d()?.state, 'queued');

  // Illegal: start before claim must throw and change nothing.
  assert.throws(() => tx((ctx) => startDispatch(ctx, { dispatch_id: 'd1' })));
  assert.equal(d()?.state, 'queued');

  tx((ctx) => claimDispatch(ctx, { dispatch_id: 'd1', claimed_by: 'seat-1' }));
  assert.equal(d()?.state, 'claimed');
  tx((ctx) => startDispatch(ctx, { dispatch_id: 'd1' }));
  assert.equal(d()?.state, 'running');

  // HITL round trip: running -> hitl_wait -> running, and the question is
  // enqueued on the seam in the same flow.
  tx((ctx) => askHitl(ctx, { dispatch_id: 'd1', question_ref: REF, question_hash: HASH }));
  assert.equal(d()?.state, 'hitl_wait');
  assert.deepEqual(JSON.parse(d()?.hitl_question ?? ''), { ref: REF, hash: HASH });
  const seamKinds = tx((ctx) => [...ctx.db.cpSeamRequest.iter()].map((r) => r.kind));
  assert.ok(seamKinds.includes('hitl.question'));
  tx((ctx) => answerHitl(ctx, { dispatch_id: 'd1' }));
  assert.equal(d()?.state, 'running');

  tx((ctx) => completeDispatch(ctx, { dispatch_id: 'd1', outcome_ref: REF, outcome_hash: HASH }));
  assert.equal(d()?.state, 'completed');
  // Terminal is terminal: no further transitions.
  assert.throws(() => tx((ctx) => claimDispatch(ctx, { dispatch_id: 'd1', claimed_by: 'seat-2' })));
});

test('open_dispatch rejects an unknown session', () => {
  assert.throws(() =>
    tx((ctx) =>
      openDispatch(ctx, {
        dispatch_id: 'dx',
        session_id: 'nope',
        surface: 'kanbanos',
        payload_ref: 'plane://x',
        payload_hash: 'sha256:x',
      }),
    ),
  );
});

test('steering: issue enqueues a plane.publish seam request; decide is one-shot', () => {
  tx((ctx) =>
    issueSteering(ctx, {
      command_id: 'c1',
      target_session_id: 's1',
      kind: 'pause',
      payload_ref: REF,
      payload_hash: HASH,
    }),
  );
  const row = tx((ctx) => ctx.db.cpSteeringCommand.command_id.find('c1'));
  assert.equal(row?.state, 'queued');
  const seam = tx((ctx) => [...ctx.db.cpSeamRequest.iter()].filter((r) => r.kind === 'plane.publish'));
  assert.equal(seam.length, 1);
  tx((ctx) => decideSteering(ctx, { command_id: 'c1', decision: 'applied' }));
  assert.equal(tx((ctx) => ctx.db.cpSteeringCommand.command_id.find('c1'))?.state, 'applied');
  assert.throws(() => tx((ctx) => decideSteering(ctx, { command_id: 'c1', decision: 'expired' })));
});

test('connector binding: bind then re-bind updates in place', () => {
  tx((ctx) =>
    bindConnector(ctx, {
      binding_id: 'b1',
      connector: 'duet',
      source: 'duet',
      external_id: 'sess-9',
      thread_id: '',
    }),
  );
  tx((ctx) =>
    bindConnector(ctx, {
      binding_id: 'b1',
      connector: 'duet',
      source: 'duet',
      external_id: 'sess-9',
      thread_id: 'thread-42',
    }),
  );
  const rows = tx((ctx) => [...ctx.db.cpConnectorBinding.iter()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].thread_id, 'thread-42');
  assert.equal(rows[0].state, 'bound');
});

test('seam drain procedure: delivers pending requests over HTTP, retries failures', () => {
  tx((ctx) => enqueueSeamRequest(ctx, { kind: 'ledger.append', payload: '{"x":1}' }));
  const seen: string[] = [];
  const okCtx = harness
    .procedureContextBuilder(auth)
    .http((_test, _req, body) => {
      seen.push(new TextDecoder().decode(body));
      return reply(200, 'ok');
    })
    .build();
  const delivered = drainSeamRequests(okCtx, { limit: 10 });
  assert.ok(delivered >= 1);
  assert.ok(seen.some((b) => b.includes('ledger.append')));
  const ledgerRow = tx((ctx) =>
    [...ctx.db.cpSeamRequest.iter()].find((r) => r.kind === 'ledger.append'),
  );
  assert.equal(ledgerRow?.state, 'done');

  // A failing bridge leaves the request pending with the error recorded.
  tx((ctx) => enqueueSeamRequest(ctx, { kind: 'anchor.submit', payload: '{"h":"deadbeef"}' }));
  const failCtx = harness
    .procedureContextBuilder(auth)
    .http(() => reply(503, 'down'))
    .build();
  drainSeamRequests(failCtx, { limit: 10 });
  const anchorRow = tx((ctx) =>
    [...ctx.db.cpSeamRequest.iter()].find((r) => r.kind === 'anchor.submit'),
  );
  assert.equal(anchorRow?.state, 'pending');
  assert.match(anchorRow?.last_error ?? '', /503/);
  assert.equal(anchorRow?.attempts, 1);
});
