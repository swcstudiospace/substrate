/**
 * CDP-163-02/03: the control plane holds references and hashes, never words, and a finished dispatch queues one durable copy.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  registerSession,
  openDispatch,
  claimDispatch,
  startDispatch,
  askHitl,
  failDispatch,
  issueSteering,
  operatorSeamExports,
} from '../src/index.js';
import * as moduleExports from '../src/index.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const owner = TestAuth.internal();
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const tx = <T,>(body: (ctx: Ctx) => T): T => harness.withReducerTx(owner, body);
const REF = 'ledger://events/e1';
const HASH = `sha256:${'a'.repeat(64)}`;
const WORDS = 'delete the production table';

tx((ctx) => init(ctx, {}));
tx((ctx) => registerSession(ctx, { session_id: 's', principal: 'p', surface: 'omp' }));
tx((ctx) => openDispatch(ctx, { dispatch_id: 'd', session_id: 's', surface: 'omp', payload_ref: REF, payload_hash: HASH }));
tx((ctx) => claimDispatch(ctx, { dispatch_id: 'd', claimed_by: 'seat' }));
tx((ctx) => startDispatch(ctx, { dispatch_id: 'd' }));

test('words are refused where a reference and hash belong, and nothing is stored', () => {
  const command = { command_id: 'c', target_session_id: 's', kind: 'note' };
  assert.throws(() => tx((ctx) => issueSteering(ctx, { ...command, payload_ref: WORDS, payload_hash: HASH })), /needs a reference/);
  assert.throws(() => tx((ctx) => askHitl(ctx, { dispatch_id: 'd', question_ref: REF, question_hash: WORDS })), /needs a sha256/);
  assert.deepEqual(tx((ctx) => [...ctx.db.cpSteeringCommand.iter()]), []);
  assert.deepEqual(tx((ctx) => [...ctx.db.cpSeamRequest.iter()]), []);
});

test('a failed dispatch queues one export holding ids, state and the reason by reference', () => {
  tx((ctx) => failDispatch(ctx, { dispatch_id: 'd', reason_ref: REF, reason_hash: HASH }));
  assert.deepEqual(
    operatorSeamExports(harness.viewContext(owner)).map((row) => JSON.parse(row.payload)),
    [{ export: 'dispatch', dispatch_id: 'd', session_id: 's', surface: 'omp', state: 'failed', outcome_ref: REF, outcome_hash: HASH }],
  );
});
