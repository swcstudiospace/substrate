/**
 * Upgrade bootstrap: init does not re-run on an upgrade publish, so a database migrated from the
 * pre-FR-28 module lands with an empty operator table. Only the identity named in the publish-time
 * BOOTSTRAP_OWNER value becomes the owner; after that the reducer is inert and the allowlist governs.
 */
import { beforeEach, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { ConnectionId } from 'spacetimedb';
import { createModuleTestHarness, TestAuth } from 'spacetimedb/server/test-utils';
import spacetimedb, { bootstrapOwner, registerSession, revokeOperator } from '../src/index.js';
import * as moduleExports from '../src/index.js';

// The test host stubs out the env_get syscall behind the SDK's `ctx.env`, and spacetimedb/server/test-utils
// (2.19.0) exposes no public hook to install environment values. So this mocks the SDK's internal
// `spacetime:sys@2.2` module directly: the test is tied to that module name and version, and an SDK upgrade that
// renames it, or moves `ctx.env` off env_get, needs this mock updated. Every read is recorded, and the
// guard test below fails if the mock stops answering `ctx.env`, so such an upgrade cannot pass silently.
// Answer the way the host does: a key the module did not declare is refused, a declared one returns what the
// publisher installed.
const host = vi.hoisted(() => ({ installed: new Map<string, string>(), reads: [] as string[] }));
vi.mock('spacetime:sys@2.2', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  env_get: (key: string) => {
    host.reads.push(key);
    if (!spacetimedb.moduleDef.environment.some((declared) => declared.name === key)) {
      throw new Error(`undeclared environment key: ${key}`);
    }
    return host.installed.get(key) ?? null;
  },
}));

beforeEach(() => {
  host.installed.clear();
  host.reads.length = 0;
});

const harness = createModuleTestHarness(spacetimedb, moduleExports);
const first = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'publisher' }), new ConnectionId(7n));
const second = TestAuth.fromJwtPayload(JSON.stringify({ iss: 'https://issuer.test', sub: 'latecomer' }), new ConnectionId(8n));
type Ctx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
const asCaller = <T,>(auth: TestAuth, body: (ctx: Ctx) => T): T =>
  harness.withReducerTx(auth, body);
const session = { session_id: 's1', principal: 'claude-seat', surface: 'kanbanos' };

const bootstrapAs = (auth: TestAuth) => asCaller(auth, (ctx) => bootstrapOwner(ctx, {}));

test('ctx.env is answered by the mocked env_get, so the bootstrap test exercises the env path it claims', () => {
  host.installed.set('BOOTSTRAP_OWNER', 'installed-value');
  assert.equal(asCaller(first, (ctx) => ctx.env.BOOTSTRAP_OWNER), 'installed-value');
  assert.deepEqual(host.reads, ['BOOTSTRAP_OWNER']);
});

test('with an empty operator table only the publish-named identity can bootstrap, exactly once, and the owner stays', () => {
  const owner = asCaller(first, (ctx) => ctx.sender);
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
  // Nothing installed at publish: nobody, not even the publisher, can claim the empty table.
  assert.throws(() => bootstrapAs(first), /not the bootstrap owner/);
  // The refusal came through the mocked env_get, so the env path below is the one exercised.
  assert.deepEqual(host.reads, ['BOOTSTRAP_OWNER']);
  // Installed the way a publisher might paste it: padded, 0x-prefixed, upper case.
  host.installed.set('BOOTSTRAP_OWNER', ` 0x${owner.toHexString().toUpperCase()}\n`);
  // Another connected identity racing the publisher is refused while the table is still empty.
  assert.throws(() => bootstrapAs(second), /not the bootstrap owner/);
  bootstrapAs(first);
  asCaller(first, (ctx) => registerSession(ctx, session));
  assert.throws(() => bootstrapAs(first), /operators already exist/);
  assert.throws(() => asCaller(second, (ctx) => registerSession(ctx, { ...session, session_id: 's2' })), /not an operator/);
  // The owner row cannot be removed, so the table never empties and bootstrap never reopens.
  assert.throws(() => asCaller(first, (ctx) => revokeOperator(ctx, { identity: owner })), /owner cannot be revoked/);
  assert.throws(() => bootstrapAs(first), /operators already exist/);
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
