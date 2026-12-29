/**
 * CDP-163-01: the board speaks the ledger huddle's states. Runs the real reducers on SpacetimeDB's in-memory test host.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, { init, setWriter, huddleOpen, huddleHold, huddleClose, sweepExpired } from '../src/index.js';
import * as moduleExports from '../src/index.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const owner = TestAuth.internal();
const writer = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'writer' }), new ConnectionId(1n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const as = <T,>(auth: ReturnType<typeof TestAuth.internal>, body: (ctx: Ctx) => T): T => harness.withReducerTx(auth, body);
const writerId = as(writer, (ctx) => ctx.sender.toHexString());

as(owner, (ctx) => init(ctx, {}));
as(owner, (ctx) => setWriter(ctx, { writer: writerId }));

const open = (huddle_id: string) =>
  as(writer, (ctx) => huddleOpen(ctx, { graph_id: 'g', huddle_id, opened_by: 'omp', participants: ['omp', 'muse'], question: 'q', ttl_s: 60 }));
const hold = (huddle_id: string) => as(writer, (ctx) => huddleHold(ctx, { graph_id: 'g', huddle_id }));
const close = (huddle_id: string) => as(writer, (ctx) => huddleClose(ctx, { graph_id: 'g', huddle_id, closed_by: 'omp', summary: 's' }));
const stateOf = (huddle_id: string) => as(owner, (ctx) => ctx.db.huddle.huddle_key.find(`g/${huddle_id}`)?.state);

test('a huddle runs active, held, landed, and a landed one is never held again', () => {
  open('h1');
  assert.equal(stateOf('h1'), 'active');
  hold('h1');
  assert.equal(stateOf('h1'), 'held');
  close('h1');
  assert.equal(stateOf('h1'), 'landed');
  hold('h1');
  assert.equal(stateOf('h1'), 'landed');
});

test('only the writer may hold', () => {
  open('h2');
  assert.throws(() => as(owner, (ctx) => huddleHold(ctx, { graph_id: 'g', huddle_id: 'h2' })), /not the board writer/);
  assert.equal(stateOf('h2'), 'active');
});

test('each state an earlier module version stored maps to exactly one state', () => {
  for (const [id, old] of [['o', 'open'], ['c', 'closed']] as const) {
    open(id);
    as(owner, (ctx) => {
      const row = ctx.db.huddle.huddle_key.find(`g/${id}`);
      assert.ok(row);
      ctx.db.huddle.huddle_key.update({ ...row, state: old });
    });
  }
  // The internal auth is the module itself, the only caller the sweep accepts.
  as(owner, (ctx) => {
    const [timer] = [...ctx.db.sweepTimer.iter()];
    assert.ok(timer);
    sweepExpired(ctx, { timer });
  });
  assert.equal(stateOf('o'), 'active');
  assert.equal(stateOf('c'), 'landed');
});
