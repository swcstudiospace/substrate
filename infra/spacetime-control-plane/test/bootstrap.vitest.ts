/**
 * Upgrade bootstrap: init does not re-run on an upgrade publish, so a database migrated from the
 * pre-FR-28 module lands with an empty operator table. Only the identity named in the publish-time
 * BOOTSTRAP_OWNER value becomes the owner; after that the reducer is inert and the allowlist governs.
 */
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { BinaryReader, ConnectionId, ProductType } from 'spacetimedb';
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

// The host decodes a call's arguments from the reducer's registered params before invoking it, and
// `spacetime call <db> bootstrap_owner` sends an empty payload. Building the argument object the same way means a
// reducer whose registered params differ fails here instead of being handed a hand-made object.
const bootstrapDef = spacetimedb.moduleDef.reducers.find((reducer) => reducer.sourceName === 'bootstrapOwner');
assert.ok(bootstrapDef);
const noArgs = ProductType.makeDeserializer(bootstrapDef.params, spacetimedb.moduleDef.typespace)(
  new BinaryReader(new Uint8Array()),
);

// The test host stubs every host syscall, env_get included, and exposes no hook to install an environment. Only
// env_get is replaced, by the value store a publish installs: bootstrap_owner then reads BOOTSTRAP_OWNER through the
// SDK's own ctx.env, as on a published database. An unset value reads as null, as the host returns it.
// The specifier is read from the installed SDK's test host, the module whose ctx.env the harness hands reducers, so an
// SDK upgrade that moves env_get to another syscall version moves the mock with it; the probe below still checks it.
// vi.hoisted runs before this file's static imports are bound, so it loads node:fs and node:module dynamically.
const { installed, envGetSpecifier } = await vi.hoisted(async () => {
  const { readFileSync } = await import('node:fs');
  const { createRequire } = await import('node:module');
  const sdk = readFileSync(createRequire(import.meta.url).resolve('spacetimedb/server/test-utils'), 'utf8');
  const specifiers = new Set(
    Array.from(sdk.matchAll(/import\s*\{[^}]*\benv_get\b[^}]*\}\s*from\s*['"](spacetime:sys@[^'"]+)['"]/g), (m) => m[1]),
  );
  if (specifiers.size !== 1) throw new Error(`expected one env_get import in the SDK test host, found ${[...specifiers]}`);
  return { installed: new Map<string, string>(), envGetSpecifier: [...specifiers][0] };
});
vi.mock(envGetSpecifier, async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  env_get: (key: string) => installed.get(key) ?? null,
}));
const bootstrapAs = (auth: TestAuth, named?: string) => {
  installed.clear();
  if (named !== undefined) installed.set('BOOTSTRAP_OWNER', named);
  return asCaller(auth, (ctx) => bootstrapOwner(ctx, noArgs));
};

// The mock reached the SDK: a value installed here is what ctx.env reads inside a reducer, and an unset one is absent.
installed.set('BOOTSTRAP_OWNER', 'mock-probe');
assert.equal(asCaller(first, (ctx) => ctx.env.BOOTSTRAP_OWNER), 'mock-probe', 'the env_get mock did not take effect');
installed.clear();
assert.equal(asCaller(first, (ctx) => ctx.env.BOOTSTRAP_OWNER), undefined, 'the env_get mock did not take effect');

test('BOOTSTRAP_OWNER is declared as an optional string, and while it is unset bootstrap_owner admits nobody', () => {
  assert.deepEqual(spacetimedb.moduleDef.environment, [{ name: 'BOOTSTRAP_OWNER', ty: { tag: 'String' }, optional: true }]);
  assert.throws(() => bootstrapAs(first), /not the bootstrap owner/);
  assert.throws(() => bootstrapAs(first, ''), /not the bootstrap owner/);
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
});

test('with an empty operator table only the publish-named identity can bootstrap, exactly once, and the owner stays', () => {
  const owner = asCaller(first, (ctx) => ctx.sender);
  assert.throws(() => asCaller(first, (ctx) => registerSession(ctx, session)), /not an operator/);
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

// This pins only this module's side of the migration. Whether the live table really has the pre-ref layout is not
// recorded here (earlier sources declared ref mid-row); scripts/publish-upgrade.sh checks it before publishing.
test('cp_seam_request keeps the pre-ref columns in place and appends ref with an empty default', () => {
  const { tables, typespace } = spacetimedb.moduleDef;
  const seam = tables.find((table) => table.sourceName === 'cpSeamRequest');
  assert.ok(seam);
  const row = typespace.types[seam.productTypeRef];
  assert.equal(row?.tag, 'Product');
  const preRef = ['request_id', 'kind', 'payload', 'state', 'attempts', 'last_error', 'created_at', 'updated_at'];
  assert.deepEqual(row.value.elements.map((column) => column.name), [...preRef, 'ref']);
  // BSATN for '': a zero u32 length, so rows migrated from a pre-ref table read ref as ''.
  assert.deepEqual(
    seam.defaultValues.map(({ colId, value }) => ({ colId, value: [...value] })),
    [{ colId: preRef.length, value: [0, 0, 0, 0] }],
  );
  // No table is opened to clients that are not operators.
  assert.deepEqual(tables.filter((table) => table.tableAccess.tag !== 'Private').map((table) => table.sourceName), []);
});
