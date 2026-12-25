/**
 * Access control: any client can call any reducer or procedure, so each one must refuse a caller that is not an
 * operator, only the owner manages operators and the bridge URL, and private rows reach operators only.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId, type Identity } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  grantOperator,
  revokeOperator,
  setBridgeUrl,
  setBridgeToken,
  registerSession,
  openDispatch,
  answerHitl,
  enqueueSeamRequest,
  drainSeamRequests,
  operatorDispatches,
} from '../src/index.js';
import * as moduleExports from '../src/index.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const owner = TestAuth.internal();
const stranger = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'stranger' }), new ConnectionId(1n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
type Responder = Parameters<ReturnType<typeof harness.procedureContextBuilder>['http']>[0];
const asCaller = <T,>(auth: ReturnType<typeof TestAuth.internal>, body: (ctx: Ctx) => T): T => harness.withReducerTx(auth, body);
const strangerId = asCaller(stranger, (ctx) => ctx.sender as Identity);
const session = { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' };
const noHttp = () => {
  throw new Error('no request may leave');
};

asCaller(owner, (ctx) => init(ctx, {}));

test('a caller that is not an operator is refused everywhere and sees no rows', () => {
  assert.throws(() => asCaller(stranger, (ctx) => registerSession(ctx, session)), /not an operator/);
  assert.throws(() => asCaller(stranger, (ctx) => answerHitl(ctx, { dispatch_id: 'd1' })), /not an operator/);
  assert.throws(() => asCaller(stranger, (ctx) => enqueueSeamRequest(ctx, { kind: 'plane.publish', payload: '{}' })), /not an operator/);
  assert.throws(() => asCaller(stranger, (ctx) => grantOperator(ctx, { identity: strangerId, label: 'me' })), /not an operator/);
  const drain = harness.procedureContextBuilder(stranger).http(noHttp).build();
  assert.throws(() => drainSeamRequests(drain, { limit: 10 }), /not an operator/);

  asCaller(owner, (ctx) => registerSession(ctx, session));
  asCaller(owner, (ctx) =>
    openDispatch(ctx, { dispatch_id: 'd1', session_id: 's1', surface: 'kanbanos', payload_ref: 'plane://p', payload_hash: 'sha256:x' }),
  );
  assert.deepEqual(operatorDispatches(harness.viewContext(stranger)), []);
  assert.equal(operatorDispatches(harness.viewContext(owner)).length, 1);
});

test('a granted operator acts but cannot manage, and loses access when revoked', () => {
  asCaller(owner, (ctx) => grantOperator(ctx, { identity: strangerId, label: 'seat-2' }));
  asCaller(stranger, (ctx) => registerSession(ctx, { ...session, session_id: 's2' }));
  assert.equal(operatorDispatches(harness.viewContext(stranger)).length, 1);
  assert.throws(() => asCaller(stranger, (ctx) => setBridgeUrl(ctx, { url: 'https://evil.invalid' })), /owner only/);
  assert.throws(() => asCaller(stranger, (ctx) => revokeOperator(ctx, { identity: strangerId })), /owner only/);
  asCaller(owner, (ctx) => revokeOperator(ctx, { identity: strangerId }));
  assert.throws(() => asCaller(stranger, (ctx) => registerSession(ctx, session)), /not an operator/);
});

test('the drain only ever calls the owner-set https URL', () => {
  const drainAs = (http: Responder) => harness.procedureContextBuilder(owner).http(http).build();
  asCaller(owner, (ctx) => enqueueSeamRequest(ctx, { kind: 'ledger.append', payload: '{}' }));
  assert.throws(() => drainSeamRequests(drainAs(noHttp), { limit: 10 }), /no bridge URL/);
  assert.throws(() => asCaller(owner, (ctx) => setBridgeUrl(ctx, { url: 'http://bridge.invalid/seam' })), /must be https/);
  asCaller(owner, (ctx) => setBridgeUrl(ctx, { url: 'https://bridge.invalid/seam' }));
  assert.throws(() => drainSeamRequests(drainAs(noHttp), { limit: 10 }), /no bridge token/);
  assert.throws(() => asCaller(stranger, (ctx) => setBridgeToken(ctx, { token: 't'.repeat(32) })), /not an operator/);
  assert.throws(() => asCaller(owner, (ctx) => setBridgeToken(ctx, { token: 'short' })), /at least 32/);
  asCaller(owner, (ctx) => setBridgeToken(ctx, { token: 't'.repeat(32) }));
  const called: string[] = [];
  const delivered = drainSeamRequests(
    drainAs((_t, request) => {
      called.push(request.uri);
      return { code: 200, headers: { entries: [] }, version: { tag: 'Http11' }, body: 'ok' };
    }),
    { limit: 10 },
  );
  assert.equal(delivered, 1);
  assert.deepEqual(called, ['https://bridge.invalid/seam']);
});
