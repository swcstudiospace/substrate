/**
 * Upgrade bootstrap: init does not re-run on an upgrade publish, so a database migrated from the
 * pre-FR-28 module lands with an empty operator table. The first bootstrap caller becomes the
 * owner; after that the reducer is inert and the allowlist governs as usual.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, { bootstrapOwner, registerSession } from '../src/index.js';
import * as moduleExports from '../src/index.js';

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const first = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'publisher' }), new ConnectionId(7n));
const second = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'latecomer' }), new ConnectionId(8n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const asCaller = <T,>(auth: ReturnType<typeof TestAuth.internal>, body: (ctx: Ctx) => T): T =>
  harness.withReducerTx(auth, body);
const session = { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' };

test('with an empty operator table every reducer refuses until bootstrap, and bootstrap works exactly once', () => {
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
  asCaller(first, (ctx) => bootstrapOwner(ctx, {}));
  asCaller(first, (ctx) => registerSession(ctx, session));
  assert.throws(() => asCaller(second, (ctx) => bootstrapOwner(ctx, {})), /operators already exist/);
  assert.throws(() => asCaller(second, (ctx) => registerSession(ctx, { ...session, session_id: 's2' })), /not an operator/);
});
