/**
 * The live steering layer and the export outbox: who may write and see what, forward-only states, the bounded tail,
 * and claims that are fenced, retried and never discarded.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId, TimeDuration, type Identity } from 'spacetimedb';
import { createModuleTestHarness, TestAuth, type TestHttpResponse } from 'spacetimedb/server/test-utils';
import spacetimedb, {
  init,
  advanceLiveDirective,
  appendSessionTail,
  bindSessionSubscriber,
  claimSeamExport,
  closeSessionTail,
  completeSeamExport,
  decideSteering,
  drainSeamRequests,
  failSeamExport,
  grantLiveWriter,
  issueSteering,
  liveSteeringCommands,
  myLiveDirectives,
  operatorSeamExports,
  operatorSessionTail,
  operatorSessionTailState,
  publishLiveDirective,
  publishSessionLiveness,
  registerSession,
  replaySeamExport,
  setBridgeToken,
  setBridgeUrl,
} from '../src/index.js';
import * as moduleExports from '../src/index.js';

const REF = 'ledger://events/e1';
const HASH = `sha256:${'a'.repeat(64)}`;

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const owner = TestAuth.internal();
const caller = (sub: string, connection: bigint) =>
  TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub }), new ConnectionId(connection));
const writer = caller('writer', 1n);
const client = caller('client', 2n);
type Auth = ReturnType<typeof TestAuth.internal>;
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const as = <T,>(auth: Auth, body: (ctx: Ctx) => T): T => harness.withReducerTx(auth, body);
const tx = <T,>(body: (ctx: Ctx) => T): T => as(owner, body);
const identityOf = (auth: Auth): Identity => as(auth, (ctx) => ctx.sender as Identity);
const advance = (seconds: number) => harness.clock.advance(new TimeDuration(BigInt(seconds) * 1_000_000n));

tx((ctx) => init(ctx, {}));
// identityOf opens a transaction of its own, so it is read before one is opened.
const writerIdentity = identityOf(writer);
tx((ctx) => grantLiveWriter(ctx, { identity: writerIdentity, label: 'server' }));

const directive = (id: string, session: string) => ({
  directive_id: id,
  session_id: session,
  sequence: 1n,
  body_hash: 'a'.repeat(64),
  queued_at_ms: 1n,
  expires_at_ms: 2n,
});

test('a live writer publishes but cannot issue commands; other callers cannot publish', () => {
  assert.throws(() => as(client, (ctx) => publishLiveDirective(ctx, directive('d0', 's0'))), /not a live writer/);
  as(writer, (ctx) => publishLiveDirective(ctx, directive('d0', 's0')));
  assert.throws(
    () => as(writer, (ctx) => issueSteering(ctx, { command_id: 'x', target_session_id: 's0', kind: 'pause', payload_ref: REF, payload_hash: HASH })),
    /not an operator/,
  );
});

test('a subscriber sees only its own sessions, and a state never moves back', () => {
  as(writer, (ctx) => publishLiveDirective(ctx, directive('d1', 's1')));
  as(writer, (ctx) => publishLiveDirective(ctx, directive('d2', 's2')));
  assert.deepEqual(myLiveDirectives(harness.viewContext(client)), []);
  const subscriber = identityOf(client).toHexString();
  as(writer, (ctx) => bindSessionSubscriber(ctx, { identity: subscriber, session_id: 's1' }));
  assert.deepEqual(myLiveDirectives(harness.viewContext(client)).map((row) => row.directive_id), ['d1']);

  as(writer, (ctx) => advanceLiveDirective(ctx, { directive_id: 'd1', state: 'delivered' }));
  as(writer, (ctx) => advanceLiveDirective(ctx, { directive_id: 'd1', state: 'subscribed' }));
  as(writer, (ctx) => publishLiveDirective(ctx, directive('d1', 's1')));
  assert.equal(tx((ctx) => ctx.db.liveDirective.directive_id.find('d1'))?.state, 'delivered');
  assert.throws(() => as(writer, (ctx) => publishLiveDirective(ctx, directive('d1', 's2'))), /another delivery/);
  as(writer, (ctx) => advanceLiveDirective(ctx, { directive_id: 'd1', state: 'retired' }));
  assert.deepEqual(myLiveDirectives(harness.viewContext(client)), []);
});

test('an older liveness observation does not regress the verdict and closed is final', () => {
  const seen = (verdict: string, observed: bigint) =>
    as(writer, (ctx) =>
      publishSessionLiveness(ctx, {
        session_id: 's-live',
        surface: 'omp',
        repo: 'a/b',
        verdict,
        observed_at_ms: observed,
        lease_expires_at_ms: 100n,
        presence_seen_at_ms: 0n,
        missing: '',
      }),
    );
  const verdict = () => tx((ctx) => ctx.db.sessionLiveness.session_id.find('s-live'))?.verdict;
  seen('quiet', 20n);
  seen('live', 10n);
  assert.equal(verdict(), 'quiet');
  seen('closed', 30n);
  seen('live', 40n);
  assert.equal(verdict(), 'closed');
});

test('the tail keeps the newest hundred entries, counts the rest and is visible to operators only', () => {
  const append = (index: number) =>
    as(writer, (ctx) =>
      appendSessionTail(ctx, {
        session_id: 's-tail',
        receipt_id: `r${index}`,
        at_ms: BigInt(index),
        tool: 'bash',
        outcome: 'ok',
        args_keys: 'command',
        summary: `call ${index}`,
      }),
    );
  for (let index = 0; index < 103; index++) append(index);
  append(102);
  const rows = operatorSessionTail(harness.viewContext(owner));
  assert.equal(rows.length, 100);
  assert.ok(!rows.some((row) => row.summary === 'call 2'));
  assert.equal(operatorSessionTailState(harness.viewContext(owner))[0]?.dropped, 3n);
  assert.deepEqual(operatorSessionTail(harness.viewContext(client)), []);
  as(writer, (ctx) => closeSessionTail(ctx, { session_id: 's-tail' }));
  assert.deepEqual(operatorSessionTail(harness.viewContext(owner)), []);
});

const exportsNow = () => operatorSeamExports(harness.viewContext(owner));

test('a command and its decision each queue an export the drain never sends', () => {
  tx((ctx) => registerSession(ctx, { session_id: 's-x', principal: 'p', surface: 'omp' }));
  tx((ctx) => issueSteering(ctx, { command_id: 'c-x', target_session_id: 's-x', kind: 'pause', payload_ref: 'ledger://events/secret', payload_hash: HASH }));
  tx((ctx) => decideSteering(ctx, { command_id: 'c-x', decision: 'applied' }));
  const payloads = exportsNow().map((row) => JSON.parse(row.payload));
  assert.deepEqual(payloads.map((payload) => [payload.export, payload.state]), [
    ['directive', 'queued'],
    ['ack', 'applied'],
  ]);
  assert.ok(!exportsNow().some((row) => row.payload.includes('secret')));
  assert.deepEqual(liveSteeringCommands(harness.viewContext(writer)).map((row) => row.state), ['applied']);
  assert.deepEqual(liveSteeringCommands(harness.viewContext(client)), []);

  tx((ctx) => setBridgeUrl(ctx, { url: 'https://bridge.invalid/seam' }));
  tx((ctx) => setBridgeToken(ctx, { token: 't'.repeat(32) }));
  const sent: string[] = [];
  const drain = harness
    .procedureContextBuilder(owner)
    .http((_t, _r, body): TestHttpResponse => {
      sent.push(new TextDecoder().decode(body));
      return { code: 200, headers: { entries: [] }, version: { tag: 'Http11' }, body: '' };
    })
    .build();
  drainSeamRequests(drain, { limit: 100 });
  assert.ok(!sent.some((body) => body.includes('steering.export')));
});

test('a claim is exclusive until it lapses, and five failures leave the row listed as failed', () => {
  const id = exportsNow()[0].request_id;
  const row = () => exportsNow().find((entry) => entry.request_id === id);
  tx((ctx) => claimSeamExport(ctx, { request_id: id, attempts_seen: 0 }));
  assert.throws(() => tx((ctx) => claimSeamExport(ctx, { request_id: id, attempts_seen: 1 })), /cannot be claimed/);
  advance(301);
  tx((ctx) => claimSeamExport(ctx, { request_id: id, attempts_seen: 1 }));
  tx((ctx) => failSeamExport(ctx, { request_id: id, attempt: 1, error: 'stale claim' }));
  assert.equal(row()?.state, 'dispatched');
  tx((ctx) => failSeamExport(ctx, { request_id: id, attempt: 2, error: 'down' }));
  for (let attempt = 3; attempt <= 5; attempt++) {
    tx((ctx) => claimSeamExport(ctx, { request_id: id, attempts_seen: attempt - 1 }));
    tx((ctx) => failSeamExport(ctx, { request_id: id, attempt, error: 'down' }));
  }
  assert.equal(row()?.state, 'failed');
  tx((ctx) => replaySeamExport(ctx, { request_id: id }));
  tx((ctx) => claimSeamExport(ctx, { request_id: id, attempts_seen: 0 }));
  tx((ctx) => completeSeamExport(ctx, { request_id: id }));
  tx((ctx) => completeSeamExport(ctx, { request_id: id }));
  assert.equal(row()?.state, 'done');
});
