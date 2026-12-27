/**
 * Upgrade bootstrap: init does not re-run on an upgrade publish, so a database migrated from the
 * pre-FR-28 module lands with an empty operator table. Only the identity named in the publish-time
 * BOOTSTRAP_OWNER value becomes the owner; after that the reducer is inert and the allowlist governs.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { BinaryReader, ConnectionId, ProductType } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, { bootstrapOwner, registerSession, revokeOperator } from '../src/index.js';
import * as moduleExports from '../src/index.js';
import { claimBootstrapOwner } from '../src/bootstrap.js';

// The test host has no environment, and spacetimedb/server/test-utils (2.19.0) exposes no public hook to install
// one. Rather than stand in for the SDK's internals, the claim takes the BOOTSTRAP_OWNER value as an argument;
// bootstrap_owner passes it `ctx.env.BOOTSTRAP_OWNER`, which the compiler checks against the declared schema.

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const first = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'publisher' }), new ConnectionId(7n));
const second = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'latecomer' }), new ConnectionId(8n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const asCaller = <T,>(auth: TestAuth, body: (ctx: Ctx) => T): T =>
  harness.withReducerTx(auth, body);
const session = { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' };

const bootstrapAs = (auth: TestAuth, named?: string) => asCaller(auth, (ctx) => claimBootstrapOwner(ctx, named));

test('BOOTSTRAP_OWNER is declared as an optional string, and without a host environment bootstrap_owner admits nobody', () => {
  assert.deepEqual(spacetimedb.moduleDef.environment, [{ name: 'BOOTSTRAP_OWNER', ty: { tag: 'String' }, optional: true }]);
  // The host decodes a call's arguments from the reducer's registered params before invoking it, and
  // `spacetime call <db> bootstrap_owner` sends an empty payload. Building the argument object the same way means a
  // reducer whose registered params differ fails here instead of being handed a hand-made object.
  const { reducers, typespace } = spacetimedb.moduleDef;
  const def = reducers.find((reducer) => reducer.sourceName === 'bootstrapOwner');
  assert.ok(def);
  const args = ProductType.makeDeserializer(def.params, typespace)(new BinaryReader(new Uint8Array()));
  // The reducer reaches the host environment (env_get), which this test host does not provide, so nobody is admitted.
  assert.throws(() => asCaller(first, (ctx) => bootstrapOwner(ctx, args)), /env_get/);
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
});

test('with an empty operator table only the publish-named identity can bootstrap, exactly once, and the owner stays', () => {
  const owner = asCaller(first, (ctx) => ctx.sender);
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
  // Nothing installed at publish: nobody, not even the publisher, can claim the empty table.
  assert.throws(() => bootstrapAs(first), /not the bootstrap owner/);
  // Installed the way a publisher might paste it: padded, 0x-prefixed, upper case.
  const named = ` 0x${owner.toHexString().toUpperCase()}\n`;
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

test('the upgrade keeps the live pre-FR-28 cp_seam_request columns in place and appends ref with an empty default', () => {
  const { tables, typespace } = spacetimedb.moduleDef;
  const seam = tables.find((table) => table.sourceName === 'cpSeamRequest');
  assert.ok(seam);
  const row = typespace.types[seam.productTypeRef];
  assert.equal(row?.tag, 'Product');
  const live = ['request_id', 'kind', 'payload', 'state', 'attempts', 'last_error', 'created_at', 'updated_at'];
  assert.deepEqual(row.value.elements.map((column) => column.name), [...live, 'ref']);
  // BSATN for '': a zero u32 length, so rows migrated from the live table read ref as ''.
  assert.deepEqual(
    seam.defaultValues.map(({ colId, value }) => ({ colId, value: [...value] })),
    [{ colId: live.length, value: [0, 0, 0, 0] }],
  );
  // No table is opened to clients that are not operators.
  assert.deepEqual(tables.filter((table) => table.tableAccess.tag !== 'Private').map((table) => table.sourceName), []);
});
