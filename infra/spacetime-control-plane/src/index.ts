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
 * State strings mirror the estate dispatch machine (test/dispatch.machine.ts:
 * queued/claimed/running/hitl_wait/completed/failed/cancelled); a parity test
 * holds these reducers to the same transition table.
 *
 * Module version: 0.2.0. NOT published: publishing is the owner's step (README).
 */
import { table, t, schema, SenderError, Headers, type InferSchema, type ReducerCtx } from 'spacetimedb/server';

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
    /** Open HITL question while in hitl_wait; "" otherwise. */
    hitl_question: t.string(),
    /** Terminal outcome summary / failure reason; "" until terminal. */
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
    /** JSON payload for the command (small, control-grade only). */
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
    /** plane.publish | ledger.append | anchor.submit | thread.project | hitl.question */
    kind: t.string(),
    /** JSON body the drain procedure delivers to the plane bridge. */
    payload: t.string(),
    /** pending | dispatched | done | failed */
    state: t.string().index(),
    attempts: t.u32(),
    last_error: t.string(),
    created_at: t.timestamp(),
    updated_at: t.timestamp(),
  },
);

const cpOperator = table(
  { name: 'cp_operator' },
  { identity: t.identity().primaryKey(), label: t.string(), is_owner: t.bool() },
);

const cpConfig = table({ name: 'cp_config' }, { key: t.string().primaryKey(), value: t.string() });

const spacetimedb = schema({
  cpOperator,
  cpConfig,
  cpSession,
  cpDispatch,
  cpSteeringCommand,
  cpConnectorBinding,
  cpSeamRequest,
});
export default spacetimedb;

// ---------------------------------------------------------------------------
// Access control
//
// SpacetimeDB lets any client call any reducer or procedure unless the module
// checks ctx.sender. Every one here requires an operator identity. The owner
// (whoever publishes, recorded by init) manages operators and the bridge URL.
// Tables are private; operators read what they act on through the views.
// ---------------------------------------------------------------------------

type Ctx = ReducerCtx<InferSchema<typeof spacetimedb>>;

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
  if (!url.startsWith('https://')) throw new SenderError('the bridge URL must be https');
  const existing = ctx.db.cpConfig.key.find('bridge_url');
  if (existing) ctx.db.cpConfig.key.update({ key: 'bridge_url', value: url });
  else ctx.db.cpConfig.insert({ key: 'bridge_url', value: url });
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

// ---------------------------------------------------------------------------
// Reducers — sessions
// ---------------------------------------------------------------------------

export const registerSession = spacetimedb.reducer(
  { session_id: t.string(), principal: t.string(), surface: t.string() },
  (ctx, { session_id, principal, surface }) => {
    requireOperator(ctx);
    const existing = ctx.db.cpSession.session_id.find(session_id);
    if (existing) {
      ctx.db.cpSession.session_id.update({
        ...existing,
        principal,
        surface,
        state: 'open',
        last_seen_at: ctx.timestamp,
      });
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
    if (!ctx.db.cpSession.session_id.find(session_id)) {
      throw new SenderError(`unknown session: ${session_id}`);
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
  { dispatch_id: t.string(), question: t.string() },
  (ctx, { dispatch_id, question }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running'], 'hitl_wait', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'hitl_wait',
      hitl_question: question,
      updated_at: ctx.timestamp,
    });
    // The question itself is delivered across the seam by the drain procedure.
    ctx.db.cpSeamRequest.insert({
      request_id: 0n,
      kind: 'hitl.question',
      payload: JSON.stringify({ dispatch_id, question }),
      state: 'pending',
      attempts: 0,
      last_error: '',
      created_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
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
  { dispatch_id: t.string(), outcome: t.string() },
  (ctx, { dispatch_id, outcome }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running'], 'completed', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'completed',
      outcome,
      updated_at: ctx.timestamp,
    });
  },
);

export const failDispatch = spacetimedb.reducer(
  { dispatch_id: t.string(), reason: t.string() },
  (ctx, { dispatch_id, reason }) => {
    requireOperator(ctx);
    const row = mustDispatch(ctx, dispatch_id);
    mustTransition(row, ['running', 'hitl_wait'], 'failed', dispatch_id);
    ctx.db.cpDispatch.dispatch_id.update({
      ...row,
      state: 'failed',
      outcome: reason,
      updated_at: ctx.timestamp,
    });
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
      updated_at: ctx.timestamp,
    });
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
    payload: t.string(),
  },
  (ctx, { command_id, target_session_id, kind, payload }) => {
    requireOperator(ctx);
    if (!ctx.db.cpSession.session_id.find(target_session_id)) {
      throw new SenderError(`unknown session: ${target_session_id}`);
    }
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
    ctx.db.cpSeamRequest.insert({
      request_id: 0n,
      kind: 'plane.publish',
      payload: JSON.stringify({
        subject: `kb.steering.${target_session_id}`,
        command_id,
        kind,
        payload,
      }),
      state: 'pending',
      attempts: 0,
      last_error: '',
      created_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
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
    if (existing) {
      ctx.db.cpConnectorBinding.binding_id.update({
        ...existing,
        connector,
        source,
        external_id,
        thread_id,
        state: 'bound',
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
    ctx.db.cpSeamRequest.insert({
      request_id: 0n,
      kind,
      payload,
      state: 'pending',
      attempts: 0,
      last_error: '',
      created_at: ctx.timestamp,
      updated_at: ctx.timestamp,
    });
  },
);
// Procedure — the async seam (delivery side)
//
// Reducers cannot call out; procedures can. An operator calls this procedure;
// it claims pending seam requests in a short transaction, POSTs each to the
// bridge URL the owner configured, and records the outcome in a second
// transaction per request. Delivery failure never loses the request: the row
// returns to `pending` with attempts+1 and last_error set.
//
// Open before publishing (see README): the bridge must authenticate the call,
// and a Maincloud-hosted procedure cannot reach a private-network endpoint.
// ---------------------------------------------------------------------------

export const drainSeamRequests = spacetimedb.procedure(
  { limit: t.u32() },
  t.u32(),
  (ctx, { limit }) => {
    // Claim under one transaction: the caller must be an operator, and only the owner-set URL is ever called.
    const { bridgeUrl, claimed } = ctx.withTx((tx) => {
      requireOperator(tx);
      const bridgeUrl = tx.db.cpConfig.key.find('bridge_url')?.value;
      if (!bridgeUrl) throw new SenderError('no bridge URL: the owner sets it with set_bridge_url');
      const claimed: { request_id: bigint; kind: string; payload: string }[] = [];
      // Materialised first: the update moves a row out of the index being read.
      for (const row of [...tx.db.cpSeamRequest.state.filter('pending')].slice(0, Math.min(limit, 100))) {
        tx.db.cpSeamRequest.request_id.update({
          ...row,
          state: 'dispatched',
          attempts: row.attempts + 1,
          updated_at: tx.timestamp,
        });
        claimed.push({ request_id: row.request_id, kind: row.kind, payload: row.payload });
      }
      return { bridgeUrl, claimed };
    });

    let delivered = 0;
    for (const req of claimed) {
      let ok = false;
      let error = '';
      try {
        const headers = new Headers();
        headers.set('content-type', 'application/json');
        const response = ctx.http.fetch(bridgeUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ kind: req.kind, payload: req.payload }),
        });
        ok = response.status >= 200 && response.status < 300;
        if (!ok) error = `bridge HTTP ${response.status}`;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      ctx.withTx((tx) => {
        const row = tx.db.cpSeamRequest.request_id.find(req.request_id);
        if (!row) return;
        tx.db.cpSeamRequest.request_id.update({
          ...row,
          state: ok ? 'done' : 'pending',
          last_error: ok ? '' : error,
          updated_at: tx.timestamp,
        });
      });
      if (ok) delivered++;
    }
    return delivered;
  },
);
