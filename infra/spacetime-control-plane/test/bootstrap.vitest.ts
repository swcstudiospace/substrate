/**
 * Upgrade bootstrap: init does not re-run on an upgrade publish, so a database migrated from the
 * pre-FR-28 module lands with an empty operator table. Only the identity named in the publish-time
 * BOOTSTRAP_OWNER value becomes the owner; after that the reducer is inert and the allowlist governs.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, { bootstrapOwner, registerSession, revokeOperator } from '../src/index.js';
import * as moduleExports from '../src/index.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const first = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'publisher' }), new ConnectionId(7n));
const second = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'latecomer' }), new ConnectionId(8n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const asCaller = <T,>(auth: TestAuth, body: (ctx: Ctx) => T): T =>
  harness.withReducerTx(auth, body);
const session = { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' };

// The test host has no environment syscall, so the reducer gets the value the publisher installs
// through its public `ctx.env`; everything else on the context is the harness's own.
const bootstrapAs = (auth: TestAuth, named: string | undefined) =>
  asCaller(auth, (ctx) => {
    const env = { BOOTSTRAP_OWNER: named, get: (key: string) => (key === 'BOOTSTRAP_OWNER' ? named ?? null : null) };
    return bootstrapOwner(Object.create(ctx, { env: { value: env } }) as Ctx, {});
  });

test('with an empty operator table only the publish-named identity can bootstrap, exactly once, and the owner stays', () => {
  const owner = asCaller(first, (ctx) => ctx.sender);
  const named = owner.toHexString().toUpperCase();
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
  // Nothing named at publish: nobody, not even the publisher, can claim the empty table.
  assert.throws(() => bootstrapAs(first, undefined), /not the bootstrap owner/);
  // Another connected identity racing the publisher is refused while the table is still empty.
  assert.throws(() => bootstrapAs(second, named), /not the bootstrap owner/);
  bootstrapAs(first, named);
  asCaller(first, (ctx) => registerSession(ctx, session));
  assert.throws(() => bootstrapAs(first, named), /operators already exist/);
  assert.throws(() => asCaller(second, (ctx) => registerSession(ctx, { ...session, session_id: 's2' })), /not an operator/);
  // The owner row cannot be removed, so the table never empties and bootstrap never reopens.
  assert.throws(() => asCaller(first, (ctx) => revokeOperator(ctx, { identity: owner })), /owner cannot be revoked/);
  assert.throws(() => bootstrapAs(first, named), /operators already exist/);
});
