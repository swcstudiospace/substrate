/**
 * Substrate control plane — SpacetimeDB module (TypeScript server SDK,
 * spacetimedb npm 2.19.0; `spacetime init --lang typescript` shape).
 *
 * Design (2026-12-22 assessment, carried by uplift n5):
 * - SpacetimeDB Cloud (Maincloud) is the estate's ONE cloud database and
 *   holds the CONTROL plane only: sessions, dispatches, steering commands,
 *   connector bindings. The data plane (Databend ledger, JetStream flow,
 *   TimescaleDB/GreptimeDB/DragonflyDB stores, TEI vectors) stays on estate
 *   infrastructure. SpacetimeDB has no native vector index — vectors never
 *   enter this module; payloads stay in the data plane and this module
 *   carries only references + hashes.
 * - Reducers are the command intake: pure, atomic database transactions.
 *   They cannot perform I/O (no HTTP, no calls out) — by platform design.
 * - Procedures are the async seam: a procedure MAY call out over HTTP and
 *   opens short transactions with ctx.withTx. All control-plane -> data
 *   plane effects flow through `cp_seam_request` rows: a reducer enqueues a
 *   request row (same transaction as the state change, so the intent can
 *   never be lost), and `drain_seam_requests` (below) delivers it to the
 *   estate plane bridge and records the outcome. Request rows + procedures
 *   are the bridge; there is no synchronous cross-plane call anywhere.
 *
 * - Every reducer and procedure requires an operator identity; tables are
 *   private (see "Access control" below).
 *
 * State strings mirror the estate dispatch machine (test/dispatch-table.ts:
 * queued/claimed/running/hitl_wait/completed/failed/cancelled); a parity test
 * holds these reducers to the same transition table.
 *
 * Module version: 0.4.0 adds the live steering tables (live.ts) and the export outbox (seam-export.ts); both only add
 * tables, views and reducers. FR-28 (2026-12-27): cp_seam_request.ref is appended with a default,
 * BOOTSTRAP_OWNER and bootstrap_owner seed the owner on an upgrade publish over the live SF-019 schema.
 */
import { table, t, schema, SenderError, Headers, type InferSchema, type ReducerCtx } from 'spacetimedb/server';
import { claimBootstrapOwner } from './bootstrap.js';
import {
  advanceDirective,
  appendTail,
  bindSubscriber,
  closeTail,
  cpLiveWriter,
  isLiveWriter,
  liveDirective,
  ownDirectives,
  publishDirective,
  publishLiveness,
  requireLiveWriter,
  sessionLiveness,
  sessionSubscriber,
  sessionTail,
  sessionTailState,
} from './live.js';
import { claimExport, completeExport, EXPORT_KIND, failExport, replayExport } from './seam-export.js';

// ---------------------------------------------------------------------------
// Tables (control plane only — references and hashes, never payloads/vectors)
// ---------------------------------------------------------------------------

const cpSession = table(
  { name: 'cp_session' },
  {
    session_id: t.string().primaryKey(),
    /** Seat/principal label, e.g. "claude-seat", "duet", "omp", "operator". */
    principal: t.string(),
    /** Tool surface the session runs on: "kanbanos" | "claude-seat" | "duet" | "omp". */
    surface: t.string(),
    /** "open" | "closed" */
    state: t.string(),
    created_at: t.timestamp(),
    last_seen_at: t.timestamp(),
  },
);

const cpDispatch = table(
  { name: 'cp_dispatch' },
  {
    dispatch_id: t.string().primaryKey(),
    session_id: t.string().index(),
    /** Tool surface the dispatch must execute on — never substituted (no cross-surface fallback). */
    surface: t.string(),
    /** queued | claimed | running | hitl_wait | completed | failed | cancelled */
    state: t.string(),
    /** Seat identity label that claimed the dispatch; "" while unclaimed. */
    claimed_by: t.string(),
    /** Data-plane reference to the prompt payload (the payload itself never enters the control plane). */
    payload_ref: t.string(),
    /** Hash of the payload, for integrity checks across the seam. */
    payload_hash: t.string(),
    /** Reference and hash of the open HITL question while in hitl_wait ({@link reference}); "" otherwise. */
    hitl_question: t.string(),
    /** Reference and hash of the outcome or failure reason, or "cancelled"; "" until terminal. */
    outcome: t.string(),
    created_by: t.identity(),
    created_at: t.timestamp(),
    updated_at: t.timestamp(),
  },
);

const cpSteeringCommand = table(
  { name: 'cp_steering_command' },
  {
    command_id: t.string().primaryKey(),
    target_session_id: t.string().index(),
    /** pause | resume | redirect | note | kill */
    kind: t.string(),
    /** Reference and hash of the command's body ({@link reference}); the body stays in the data plane. */
    payload: t.string(),
    /** queued | applied | expired | rejected */
    state: t.string(),
    issued_by: t.identity(),
    created_at: t.timestamp(),
    updated_at: t.timestamp(),
  },
);

const cpConnectorBinding = table(
  { name: 'cp_connector_binding' },
  {
    binding_id: t.string().primaryKey(),
    /** duet | claude-seat | omp */
    connector: t.string(),
    /** Delta plugin contract binding key, part 1 (e.g. "duet"). */
    source: t.string(),
    /** Delta plugin contract binding key, part 2 (the connector's session id). */
    external_id: t.string().index(),
    /** Delta thread id the binding projects to; "" until the first bind lands. */
    thread_id: t.string(),
    /** bound | unbound */
    state: t.string(),
    bound_at: t.timestamp(),
    updated_at: t.timestamp(),
  },
);

const cpSeamRequest = table(
  { name: 'cp_seam_request' },
  {
    request_id: t.u64().primaryKey().autoInc(),
    /** plane.publish | ledger.append | anchor.submit | thread.project | hitl.question | steering.export */
    kind: t.string(),
    /** JSON body the drain procedure delivers to the plane bridge. */
    payload: t.string(),
    /** pending | dispatched | done | failed */
    state: t.string().index(),
    attempts: t.u32(),
    last_error: t.string(),
    created_at: t.timestamp(),
    updated_at: t.timestamp(),
    /**
     * What the request serves ("steering:<id>", "hitl:<dispatch>"), so a superseded one is never sent; "" otherwise.
     * Declared last with a default: appending a defaulted column is the shape SpacetimeDB documents for an
     * automatic migration, but only from a live table without ref. Earlier sources in this repository declared ref
     * mid-row and the repository does not record which one runs live, so scripts/publish-upgrade.sh checks that the
     * live table has the pre-ref columns, publishes over a scratch copy of the live module, and publishes over the
     * live database only once every seam row survived there.
     */
    ref: t.string().default(''),
  },
);

const cpOperator = table(
  { name: 'cp_operator' },
  { identity: t.identity().primaryKey(), label: t.string(), is_owner: t.bool() },
);

const cpConfig = table({ name: 'cp_config' }, { key: t.string().primaryKey(), value: t.string() });

const spacetimedb = schema(
  {
    cpOperator,
    cpConfig,
    cpSession,
    cpDispatch,
    cpSteeringCommand,
    cpConnectorBinding,
    cpSeamRequest,
    cpLiveWriter,
    liveDirective,
    sessionSubscriber,
    sessionLiveness,
    sessionTail,
    sessionTailState,
  },
  {
    // Installed only through publishing, so only the publisher can name who bootstrap_owner admits.
    env: { BOOTSTRAP_OWNER: t.string().optional() },
  },
);
export default spacetimedb;

// ---------------------------------------------------------------------------
// Access control
//
// SpacetimeDB lets any client call any reducer or procedure unless the module
// checks ctx.sender. Every one here requires an operator identity. The owner
// (whoever publishes, recorded by init) manages operators and the bridge URL.
// Tables are private; operators read what they act on through the views. The presence readers run
// as the database owner, which SpacetimeDB lets read private tables with `spacetime sql`.
// ---------------------------------------------------------------------------

export type Ctx = ReducerCtx<InferSchema<typeof spacetimedb>>;

function requireOperator(ctx: Pick<Ctx, 'db' | 'sender'>) {
  const operator = ctx.db.cpOperator.identity.find(ctx.sender);
  if (!operator) throw new SenderError('not an operator');
  return operator;
}

function requireOwner(ctx: Pick<Ctx, 'db' | 'sender'>) {
  if (!requireOperator(ctx).is_owner) throw new SenderError('owner only');
}

export const init = spacetimedb.init((ctx) => {
  ctx.db.cpOperator.insert({ identity: ctx.sender, label: 'owner', is_owner: true });
});

/** Upgrade bootstrap: init does not re-run when a new module version is published over an
 * existing database, so an upgraded database lands with an empty operator table and every
 * reducer refusing. claimBootstrapOwner admits only the identity the publisher named in the
 * BOOTSTRAP_OWNER environment value. */
export const bootstrapOwner = spacetimedb.reducer({}, (ctx) => claimBootstrapOwner(ctx, ctx.env.BOOTSTRAP_OWNER));

export const grantOperator = spacetimedb.reducer(
  { identity: t.identity(), label: t.string() },
  (ctx, { identity, label }) => {
    requireOwner(ctx);
    const existing = ctx.db.cpOperator.identity.find(identity);
    if (existing) ctx.db.cpOperator.identity.update({ ...existing, label });
    else ctx.db.cpOperator.insert({ identity, label, is_owner: false });
  },
);

export const revokeOperator = spacetimedb.reducer({ identity: t.identity() }, (ctx, { identity }) => {
  requireOwner(ctx);
  const existing = ctx.db.cpOperator.identity.find(identity);
  if (!existing) throw new SenderError('unknown operator');
  if (existing.is_owner) throw new SenderError('the owner cannot be revoked');
  ctx.db.cpOperator.identity.delete(identity);
});

export const setBridgeUrl = spacetimedb.reducer({ url: t.string() }, (ctx, { url }) => {
  requireOwner(ctx);
  // Host and optional port only: no user info, which would put a credential in the URL.
  if (!/^https:\/\/(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(:\d+)?(\/\S*)?$/.test(url)) {
    throw new SenderError('the bridge URL must be https, without credentials');
  }
  setConfig(ctx, 'bridge_url', url);
});

/** The credential the drain sends, so the bridge can tell this module from anyone else who can reach it. */
export const setBridgeToken = spacetimedb.reducer({ token: t.string() }, (ctx, { token }) => {
  requireOwner(ctx);
  if (token.length < 32) throw new SenderError('the bridge token must be at least 32 characters');
  setConfig(ctx, 'bridge_token', token);
});

export const operatorDispatches = spacetimedb.view(
  { name: 'operator_dispatches', public: true },
  t.array(cpDispatch.rowType),
  (ctx) => (ctx.db.cpOperator.identity.find(ctx.sender) ? [...ctx.db.cpDispatch.iter()] : []),
);

export const operatorSteeringCommands = spacetimedb.view(
  { name: 'operator_steering_commands', public: true },
  t.array(cpSteeringCommand.rowType),
  (ctx) => (ctx.db.cpOperator.identity.find(ctx.sender) ? [...ctx.db.cpSteeringCommand.iter()] : []),
);

// ---------------------------------------------------------------------------
// The live layer (live.ts) and the export outbox (seam-export.ts)
//
// The server writes the live tables as a "live writer": a role that can publish derived rows and read command
// metadata, and nothing else. The owner grants it.
// ---------------------------------------------------------------------------

export const grantLiveWriter = spacetimedb.reducer(
  { identity: t.identity(), label: t.string() },
  (ctx, { identity, label }) => {
    requireOwner(ctx);
    const existing = ctx.db.cpLiveWriter.identity.find(identity);
    if (existing) ctx.db.cpLiveWriter.identity.update({ ...existing, label });
    else ctx.db.cpLiveWriter.insert({ identity, label });
  },
);

export const revokeLiveWriter = spacetimedb.reducer({ identity: t.identity() }, (ctx, { identity }) => {
  requireOwner(ctx);
  if (!ctx.db.cpLiveWriter.identity.delete(identity)) throw new SenderError('unknown live writer');
});

export const ping = spacetimedb.reducer({}, (ctx) => requireLiveWriter(ctx));

export const publishLiveDirective = spacetimedb.reducer(
  {
    directive_id: t.string(),
    session_id: t.string(),
    sequence: t.u64(),
    body_hash: t.string(),
    queued_at_ms: t.u64(),
    expires_at_ms: t.u64(),
  },
  (ctx, row) => publishDirective(ctx, row),
);

export const advanceLiveDirective = spacetimedb.reducer(
  { directive_id: t.string(), state: t.string() },
  (ctx, { directive_id, state }) => advanceDirective(ctx, directive_id, state),
);

export const bindSessionSubscriber = spacetimedb.reducer(
  { identity: t.string(), session_id: t.string() },
  (ctx, { identity, session_id }) => bindSubscriber(ctx, identity, session_id),
);

export const publishSessionLiveness = spacetimedb.reducer(
  {
    session_id: t.string(),
    surface: t.string(),
    repo: t.string(),
    verdict: t.string(),
    observed_at_ms: t.u64(),
    lease_expires_at_ms: t.u64(),
    presence_seen_at_ms: t.u64(),
    missing: t.string(),
  },
  (ctx, row) => publishLiveness(ctx, row),
);

export const appendSessionTail = spacetimedb.reducer(
  {
    session_id: t.string(),
    receipt_id: t.string(),
    at_ms: t.u64(),
    tool: t.string(),
    outcome: t.string(),
    args_keys: t.string(),
    summary: t.string(),
  },
  (ctx, entry) => appendTail(ctx, entry),
);

export const closeSessionTail = spacetimedb.reducer({ session_id: t.string() }, (ctx, { session_id }) =>
  closeTail(ctx, session_id),
);

export const claimSeamExport = spacetimedb.reducer(
  { request_id: t.u64(), attempts_seen: t.u32() },
  (ctx, { request_id, attempts_seen }) => {
    requireOperator(ctx);
    claimExport(ctx, request_id, attempts_seen);
  },
);

export const completeSeamExport = spacetimedb.reducer({ request_id: t.u64() }, (ctx, { request_id }) => {
  requireOperator(ctx);
  completeExport(ctx, request_id);
});

export const failSeamExport = spacetimedb.reducer(
  { request_id: t.u64(), attempt: t.u32(), error: t.string() },
  (ctx, { request_id, attempt, error }) => {
    requireOperator(ctx);
    failExport(ctx, request_id, attempt, error);
  },
);

export const replaySeamExport = spacetimedb.reducer({ request_id: t.u64() }, (ctx, { request_id }) => {
  requireOperator(ctx);
  replayExport(ctx, request_id);
});

/** A subscribing client's own directives: ids and hashes; it fetches each body from the server. */
export const myLiveDirectives = spacetimedb.view(
  { name: 'my_live_directives', public: true },
  t.array(liveDirective.rowType),
  (ctx) => ownDirectives(ctx),
);

export const operatorSessionLiveness = spacetimedb.view(
  { name: 'operator_session_liveness', public: true },
  t.array(sessionLiveness.rowType),
  (ctx) => (ctx.db.cpOperator.identity.find(ctx.sender) ? [...ctx.db.sessionLiveness.iter()] : []),
);

export const operatorSessionTail = spacetimedb.view(
  { name: 'operator_session_tail', public: true },
  t.array(sessionTail.rowType),
  (ctx) => (ctx.db.cpOperator.identity.find(ctx.sender) ? [...ctx.db.sessionTail.iter()] : []),
);

export const operatorSessionTailState = spacetimedb.view(
  { name: 'operator_session_tail_state', public: true },
  t.array(sessionTailState.rowType),
  (ctx) => (ctx.db.cpOperator.identity.find(ctx.sender) ? [...ctx.db.sessionTailState.iter()] : []),
);

/** Steering command metadata for the server's lifecycle view; no payload, no issuer. */
export const liveSteeringCommands = spacetimedb.view(
  { name: 'live_steering_commands', public: true },
  t.array(
    t.row('LiveSteeringCommand', {
      command_id: t.string(),
      target_session_id: t.string(),
      kind: t.string(),
      state: t.string(),
      created_at_ms: t.u64(),
    }),
  ),
  (ctx) =>
    isLiveWriter(ctx)
      ? [...ctx.db.cpSteeringCommand.iter()].map((row) => ({
          command_id: row.command_id,
          target_session_id: row.target_session_id,
          kind: row.kind,
          state: row.state,
          created_at_ms: row.created_at.microsSinceUnixEpoch / 1000n,
        }))
      : [],
);

export const liveBoardSessions = spacetimedb.view(
  { name: 'live_board_sessions', public: true },
  t.array(t.row('LiveBoardSession', { session_id: t.string(), state: t.string(), last_seen_ms: t.u64() })),
  (ctx) =>
    isLiveWriter(ctx)
      ? [...ctx.db.cpSession.iter()].map((row) => ({
          session_id: row.session_id,
          state: row.state,
          last_seen_ms: row.last_seen_at.microsSinceUnixEpoch / 1000n,
        }))
      : [],
);

export const operatorSeamExports = spacetimedb.view(
  { name: 'operator_seam_exports', public: true },
  t.array(
    t.row('SeamExport', {
      request_id: t.u64(),
      payload: t.string(),
      state: t.string(),
      attempts: t.u32(),
      updated_at_ms: t.u64(),
      last_error: t.string(),
    }),
  ),
  (ctx) =>
    ctx.db.cpOperator.identity.find(ctx.sender)
      ? [...ctx.db.cpSeamRequest.iter()]
          .filter((row) => row.kind === EXPORT_KIND)
          .map((row) => ({
            request_id: row.request_id,
            payload: row.payload,
            state: row.state,
            attempts: row.attempts,
            updated_at_ms: row.updated_at.microsSinceUnixEpoch / 1000n,
            last_error: row.last_error,
          }))
      : [],
);

/** Queues the durable copy of a steering change: ids and states only, never the command's payload. */
function enqueueExport(
  ctx: Pick<Ctx, 'db' | 'timestamp'>,
  change: 'directive' | 'ack',
  command: { command_id: string; target_session_id: string; kind: string; state: string },
) {
  const { command_id, target_session_id, kind, state } = command;
  enqueue(
    ctx,
    EXPORT_KIND,
    JSON.stringify({ export: change, command_id, target_session_id, command_kind: kind, state }),
    `export:${command_id}`,
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mustDispatch(ctx: Pick<Ctx, 'db'>, dispatchId: string) {
  const row = ctx.db.cpDispatch.dispatch_id.find(dispatchId);
  if (!row) throw new SenderError(`unknown dispatch: ${dispatchId}`);
  return row;
}

function mustTransition(row: { state: string }, from: string[], to: string, dispatchId: string) {
  if (!from.includes(row.state)) {
    throw new SenderError(
      `illegal dispatch transition ${row.state} -> ${to} for ${dispatchId}`,
    );
  }
}

function mustOpenSession(ctx: Pick<Ctx, 'db'>, sessionId: string) {
  const row = ctx.db.cpSession.session_id.find(sessionId);
  if (!row) throw new SenderError(`unknown session: ${sessionId}`);
  if (row.state !== 'open') throw new SenderError(`session ${sessionId} is ${row.state}`);
  return row;
}

const REF = /^[a-z][a-z0-9+.-]*:\/\/\S{1,500}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;

/** What a row holds instead of words: where the data plane keeps them, and their hash. */
function reference(what: string, ref: string, hash: string): string {
  if (!REF.test(ref)) throw new SenderError(`${what} needs a reference (scheme://...)`);
  if (!HASH.test(hash)) throw new SenderError(`${what} needs a sha256:<hex> hash`);
  return JSON.stringify({ ref, hash });
}

/** A stored {@link reference} as `{<prefix>_ref, <prefix>_hash}`; empty strings for "" and for a fixed word. */
function referenceFields(prefix: 'question' | 'outcome' | 'payload', stored: string) {
  const { ref = '', hash = '' }: { ref?: string; hash?: string } = stored.startsWith('{') ? JSON.parse(stored) : {};
  return { [`${prefix}_ref`]: ref, [`${prefix}_hash`]: hash };
}

const hitlPayload = (dispatchId: string, stored: string) => JSON.stringify({ dispatch_id: dispatchId, ...referenceFields('question', stored) });

/** Queues the durable copy of a finished dispatch: ids, state and the outcome's reference and hash. */
function enqueueDispatchExport(
  ctx: Pick<Ctx, 'db' | 'timestamp'>,
  dispatch: { dispatch_id: string; session_id: string; surface: string; state: string; outcome: string },
) {
  const { dispatch_id, session_id, surface, state, outcome } = dispatch;
  enqueue(
    ctx,
    EXPORT_KIND,
    JSON.stringify({ export: 'dispatch', dispatch_id, session_id, surface, state, ...referenceFields('outcome', outcome) }),
    `export:${dispatch_id}`,
  );
}

function setConfig(ctx: Pick<Ctx, 'db'>, key: string, value: string) {
  if (ctx.db.cpConfig.key.find(key)) ctx.db.cpConfig.key.update({ key, value });
  else ctx.db.cpConfig.insert({ key, value });
}

// ---------------------------------------------------------------------------
// The seam
// ---------------------------------------------------------------------------

const SEAM_KINDS = ['plane.publish', 'ledger.append', 'anchor.submit', 'thread.project', 'hitl.question'];
const MAX_ATTEMPTS = 5;
/** A claim this old was abandoned (the drain stopped before recording an outcome). */
const LEASE_MICROS = 5n * 60n * 1_000_000n;
/** Seconds 2^attempts, at most the lease. */
const backoffMicros = (attempts: number) => {
  const micros = 2n ** BigInt(attempts) * 1_000_000n;
  return micros < LEASE_MICROS ? micros : LEASE_MICROS;
};

function enqueue(ctx: Pick<Ctx, 'db' | 'timestamp'>, kind: string, payload: string, ref: string) {
  ctx.db.cpSeamRequest.insert({
    request_id: 0n,
    kind,
    payload,
    ref,
    state: 'pending',
    attempts: 0,
    last_error: '',
    created_at: ctx.timestamp,
    updated_at: ctx.timestamp,
  });
}

/** Why a request must no longer be sent, or undefined while its intent still holds. */
function supersededBy(ctx: Pick<Ctx, 'db'>, request: { ref: string; payload: string }): string | undefined {
  const [type, id] = [request.ref.slice(0, request.ref.indexOf(':')), request.ref.slice(request.ref.indexOf(':') + 1)];
  if (type === 'steering') {
    const state = ctx.db.cpSteeringCommand.command_id.find(id)?.state;
    return state === 'queued' ? undefined : `superseded: steering command ${state ?? 'missing'}`;
  }
  if (type === 'hitl') {
    const dispatch = ctx.db.cpDispatch.dispatch_id.find(id);
    const open =
      dispatch?.state === 'hitl_wait' &&
      request.payload === hitlPayload(id, dispatch.hitl_question);
    return open ? undefined : 'superseded: the question is no longer open';
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Reducers — sessions
// ---------------------------------------------------------------------------

export const registerSession = spacetimedb.reducer(
  { session_id: t.string(), principal: t.string(), surface: t.string() },
  (ctx, { session_id, principal, surface }) => {
    requireOperator(ctx);
    const existing = ctx.db.cpSession.session_id.find(session_id);
    if (existing) {
      // Re-registering keeps an open session alive; it cannot reopen a closed one or hand it to someone else.
      if (existing.state !== 'open') throw new SenderError(`session ${session_id} is ${existing.state}; register a new id`);
      if (existing.principal !== principal || existing.surface !== surface) {
        throw new SenderError(`session ${session_id} belongs to ${existing.principal} on ${existing.surface}`);
      }
      ctx.db.cpSession.session_id.update({ ...existing, last_seen_at: ctx.timestamp });
      return;
    }
    ctx.db.cpSession.insert({
      session_id,
      principal,
      surface,
      state: 'open',
      created_at: ctx.timestamp,
      last_seen_at: ctx.timestamp,
    });
  },
);

export const closeSession = spacetimedb.reducer(
  { session_id: t.string() },
  (ctx, { session_id }) => {
    requireOperator(ctx);
    const existing = ctx.db.cpSession.session_id.find(session_id);
    if (!existing) throw new SenderError(`unknown session: ${session_id}`);
    ctx.db.cpSession.session_id.update({
      ...existing,
      state: 'closed',
      last_seen_at: ctx.timestamp,
    });
  },
);

// ---------------------------------------------------------------------------
// Reducers — dispatches (transition table enforced; mirrors dispatch.machine)
// ---------------------------------------------------------------------------

export const openDispatch = spacetimedb.reducer(
  {
    dispatch_id: t.string(),
    session_id: t.string(),
    surface: t.string(),
    payload_ref: t.string(),
    payload_hash: t.string(),
  },
  (ctx, { dispatch_id, session_id, surface, payload_ref, payload_hash }) => {
    requireOperator(ctx);
    const session = mustOpenSession(ctx, session_id);
    if (session.surface !== surface) {
      throw new SenderError(`session ${session_id} runs on ${session.surface}, not ${surface}`);
    }
    ctx.db.cpDispatch.insert({
      dispatch_id,
      session_id,
      surface,
      state: 'queued',
      claimed_by: '',
      payload_ref,
      payload_hash,
      hitl_question: '',
      outcome: '',
      created_by: ctx.sender,
      created_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
  },
);

export const claimDispatch = spacetimedb.reducer(
  { dispatch_id: t.string(), claimed_by: t.string() },
  (ctx, { dispatch_id, claimed_by }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['queued'], 'claimed', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'claimed',
      claimed_by,
      updated_at: ctx.timestamp,
    });
  },
);

export const startDispatch = spacetimedb.reducer(
  { dispatch_id: t.string() },
  (ctx, { dispatch_id }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['claimed'], 'running', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({ ...row, state: 'running', updated_at: ctx.timestamp });
  },
);

export const askHitl = spacetimedb.reducer(
  { dispatch_id: t.string(), question_ref: t.string(), question_hash: t.string() },
  (ctx, { dispatch_id, question_ref, question_hash }) => {
    requireOperator(ctx);
    const question = reference('a HITL question', question_ref, question_hash);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running'], 'hitl_wait', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'hitl_wait',
      hitl_question: question,
      updated_at: ctx.timestamp,
    });
    // The reference is delivered across the seam by the drain procedure; the bridge reads the question itself.
    enqueue(ctx, 'hitl.question', hitlPayload(dispatch_id, question), `hitl:${dispatch_id}`);
  },
);

export const answerHitl = spacetimedb.reducer(
  { dispatch_id: t.string() },
  (ctx, { dispatch_id }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['hitl_wait'], 'running', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'running',
      hitl_question: '',
      updated_at: ctx.timestamp,
    });
  },
);

export const completeDispatch = spacetimedb.reducer(
  { dispatch_id: t.string(), outcome_ref: t.string(), outcome_hash: t.string() },
  (ctx, { dispatch_id, outcome_ref, outcome_hash }) => {
    requireOperator(ctx);
    const outcome = reference('a completion', outcome_ref, outcome_hash);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running'], 'completed', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'completed',
      outcome,
      updated_at: ctx.timestamp,
    });
    enqueueDispatchExport(ctx, { ...row, state: 'completed', outcome });
  },
);

export const failDispatch = spacetimedb.reducer(
  { dispatch_id: t.string(), reason_ref: t.string(), reason_hash: t.string() },
  (ctx, { dispatch_id, reason_ref, reason_hash }) => {
    requireOperator(ctx);
    const reason = reference('a failure', reason_ref, reason_hash);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running', 'hitl_wait'], 'failed', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'failed',
      outcome: reason,
      hitl_question: '',
      updated_at: ctx.timestamp,
    });
    enqueueDispatchExport(ctx, { ...row, state: 'failed', outcome: reason });
  },
);

export const cancelDispatch = spacetimedb.reducer(
  { dispatch_id: t.string() },
  (ctx, { dispatch_id }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['queued', 'claimed', 'running', 'hitl_wait'], 'cancelled', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'cancelled',
      outcome: 'cancelled',
      hitl_question: '',
      updated_at: ctx.timestamp,
    });
    enqueueDispatchExport(ctx, { ...row, state: 'cancelled', outcome: 'cancelled' });
  },
);

// ---------------------------------------------------------------------------
// Reducers — steering commands
// ---------------------------------------------------------------------------

export const issueSteering = spacetimedb.reducer(
  {
    command_id: t.string(),
    target_session_id: t.string(),
    kind: t.string(),
    payload_ref: t.string(),
    payload_hash: t.string(),
  },
  (ctx, { command_id, target_session_id, kind, payload_ref, payload_hash }) => {
    requireOperator(ctx);
    const payload = reference('a steering command', payload_ref, payload_hash);
    mustOpenSession(ctx, target_session_id);
    ctx.db.cpSteeringCommand.insert({
      command_id,
      target_session_id,
      kind,
      payload,
      state: 'queued',
      issued_by: ctx.sender,
      created_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
    enqueue(
      ctx,
      'plane.publish',
      JSON.stringify({ subject: `kb.steering.${target_session_id}`, command_id, kind, payload_ref, payload_hash }),
      `steering:${command_id}`,
    );
    enqueueExport(ctx, 'directive', { command_id, target_session_id, kind, state: 'queued' });
  },
);

export const decideSteering = spacetimedb.reducer(
  { command_id: t.string(), decision: t.string() },
  (ctx, { command_id, decision }) => {
    requireOperator(ctx);
    if (!['applied', 'expired', 'rejected'].includes(decision)) {
      throw new SenderError(`invalid steering decision: ${decision}`);
    }
    const row = ctx.db.cpSteeringCommand.command_id.find(command_id);
    if (!row) throw new SenderError(`unknown steering command: ${command_id}`);
    if (row.state !== 'queued') {
      throw new SenderError(`steering command ${command_id} already decided (${row.state})`);
    }
    ctx.db.cpSteeringCommand.command_id.update({
      ...row,
      state: decision,
      updated_at: ctx.timestamp,
    });
    enqueueExport(ctx, 'ack', { ...row, state: decision });
  },
);

// ---------------------------------------------------------------------------
// Reducers — connector bindings
// ---------------------------------------------------------------------------

export const bindConnector = spacetimedb.reducer(
  {
    binding_id: t.string(),
    connector: t.string(),
    source: t.string(),
    external_id: t.string(),
    thread_id: t.string(),
  },
  (ctx, { binding_id, connector, source, external_id, thread_id }) => {
    requireOperator(ctx);
    const existing = ctx.db.cpConnectorBinding.binding_id.find(binding_id);
    // A live binding may gain its thread, but points elsewhere only after unbind.
    if (
      existing?.state === 'bound' &&
      (existing.connector !== connector ||
        existing.source !== source ||
        existing.external_id !== external_id ||
        (existing.thread_id !== '' && existing.thread_id !== thread_id))
    ) {
      throw new SenderError(`binding ${binding_id} is bound; unbind it first`);
    }
    if (existing) {
      ctx.db.cpConnectorBinding.binding_id.update({
        ...existing,
        connector,
        source,
        external_id,
        thread_id,
        state: 'bound',
        // A rebind after unbind is a new binding.
        bound_at: existing.state === 'unbound' ? ctx.timestamp : existing.bound_at,
        updated_at: ctx.timestamp,
      });
      return;
    }
    ctx.db.cpConnectorBinding.insert({
      binding_id,
      connector,
      source,
      external_id,
      thread_id,
      state: 'bound',
      bound_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
  },
);

export const unbindConnector = spacetimedb.reducer(
  { binding_id: t.string() },
  (ctx, { binding_id }) => {
    requireOperator(ctx);
    const row = ctx.db.cpConnectorBinding.binding_id.find(binding_id);
    if (!row) throw new SenderError(`unknown binding: ${binding_id}`);
    ctx.db.cpConnectorBinding.binding_id.update({
      ...row,
      state: 'unbound',
      updated_at: ctx.timestamp,
    });
  },
);

// ---------------------------------------------------------------------------
// Reducers — the async seam (enqueue side; delivery is the procedure below)
// ---------------------------------------------------------------------------

export const enqueueSeamRequest = spacetimedb.reducer(
  { kind: t.string(), payload: t.string() },
  (ctx, { kind, payload }) => {
    requireOperator(ctx);
    if (!SEAM_KINDS.includes(kind)) throw new SenderError(`unknown seam kind: ${kind}`);
    enqueue(ctx, kind, payload, '');
  },
);
// Procedure — the async seam (delivery side)
//
// Reducers cannot call out; procedures can. An operator calls this procedure;
// it claims due seam requests in a short transaction, POSTs each to the bridge
// URL the owner configured (bearer token, also owner-set), and records the
// outcome in a second transaction per request. Delivery is at least once: the
// bridge must de-duplicate on `request_id`. A request whose intent no longer
// holds (steering already decided, question already answered) is not sent. A
// failure returns the row to `pending` with backoff; a claim older than the
// lease is taken again; after MAX_ATTEMPTS the row is `failed` with the error.
//
// Open before publishing (see README): a Maincloud-hosted procedure cannot
// reach a private-network endpoint.
// ---------------------------------------------------------------------------

export const drainSeamRequests = spacetimedb.procedure(
  { limit: t.u32() },
  t.u32(),
  (ctx, { limit }) => {
    // Claim under one transaction: the caller must be an operator, and only the owner-set URL is ever called.
    const { bridgeUrl, bridgeToken, claimed } = ctx.withTx((tx) => {
      requireOperator(tx);
      const bridgeUrl = tx.db.cpConfig.key.find('bridge_url')?.value;
      if (!bridgeUrl) throw new SenderError('no bridge URL: the owner sets it with set_bridge_url');
      const bridgeToken = tx.db.cpConfig.key.find('bridge_token')?.value;
      if (!bridgeToken) throw new SenderError('no bridge token: the owner sets it with set_bridge_token');
      const now = tx.timestamp.microsSinceUnixEpoch;
      const claimed: { request_id: bigint; attempts: number; kind: string; payload: string }[] = [];
      // Materialised first: the update moves a row out of the index being read.
      const open = [...tx.db.cpSeamRequest.state.filter('pending'), ...tx.db.cpSeamRequest.state.filter('dispatched')];
      for (const row of open) {
        if (claimed.length >= Math.min(limit, 100)) break;
        const age = now - row.updated_at.microsSinceUnixEpoch;
        const due =
          row.state === 'pending' ? row.attempts === 0 || age >= backoffMicros(row.attempts) : age >= LEASE_MICROS;
        // Export rows are the exporter's to claim (seam-export.ts), never the bridge's.
        if (!due || row.kind === EXPORT_KIND) continue;
        const dropped = supersededBy(tx, row) ?? (row.attempts >= MAX_ATTEMPTS ? 'abandoned' : undefined);
        if (dropped !== undefined) {
          tx.db.cpSeamRequest.request_id.update({
            ...row,
            state: 'failed',
            last_error: row.last_error === '' ? dropped : `${dropped}: ${row.last_error}`,
            updated_at: tx.timestamp,
          });
          continue;
        }
        const attempts = row.attempts + 1;
        tx.db.cpSeamRequest.request_id.update({ ...row, state: 'dispatched', attempts, updated_at: tx.timestamp });
        claimed.push({ request_id: row.request_id, attempts, kind: row.kind, payload: row.payload });
      }
      return { bridgeUrl, bridgeToken, claimed };
    });

    let delivered = 0;
    for (const req of claimed) {
      let ok = false;
      let error = '';
      try {
        const headers = new Headers();
        headers.set('content-type', 'application/json');
        headers.set('authorization', `Bearer ${bridgeToken}`);
        const response = ctx.http.fetch(bridgeUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ request_id: String(req.request_id), kind: req.kind, payload: req.payload }),
        });
        ok = response.status >= 200 && response.status < 300;
        if (!ok) error = `bridge HTTP ${response.status}`;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      ctx.withTx((tx) => {
        const row = tx.db.cpSeamRequest.request_id.find(req.request_id);
        if (!row) return;
        // A failure from a claim another drain has since taken over says nothing about that newer attempt.
        if (!ok && (row.state !== 'dispatched' || row.attempts !== req.attempts)) return;
        tx.db.cpSeamRequest.request_id.update({
          ...row,
          state: ok ? 'done' : req.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          last_error: ok ? '' : error,
          updated_at: tx.timestamp,
        });
      });
      if (ok) delivered++;
    }
    return delivered;
  },
);
