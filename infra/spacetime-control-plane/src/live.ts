/**
 * The live layer of the steering features: push delivery rows (CF-STEERING-04), reconciled session liveness
 * (CF-STEERING-15) and the operator's live tail (CF-STEERING-16). Everything here is a derived copy the server
 * publishes: rows carry ids, hashes and redacted summaries, never directive bodies or tool arguments.
 *
 * Tables are declared here and joined to the schema in index.ts, which also declares the reducers and views; the
 * functions below are their bodies.
 */
import { table, t, SenderError } from 'spacetimedb/server';
import type { Identity } from 'spacetimedb';
import type { Ctx } from './index.js';

export const cpLiveWriter = table(
  { name: 'cp_live_writer' },
  { identity: t.identity().primaryKey(), label: t.string() },
);

export const liveDirective = table(
  { name: 'live_directive' },
  {
    directive_id: t.string().primaryKey(),
    session_id: t.string().index(),
    sequence: t.u64(),
    body_hash: t.string(),
    /** published | subscribed | delivered | retired */
    state: t.string(),
    queued_at_ms: t.u64(),
    expires_at_ms: t.u64(),
    updated_at: t.timestamp(),
  },
);

/** Which client identity may see which session's directives. */
export const sessionSubscriber = table(
  { name: 'session_subscriber' },
  {
    binding_key: t.string().primaryKey(),
    /** Hex of the subscribing client's identity. */
    identity: t.string().index(),
    session_id: t.string().index(),
    bound_at: t.timestamp(),
  },
);

export const sessionLiveness = table(
  { name: 'session_liveness' },
  {
    session_id: t.string().primaryKey(),
    surface: t.string(),
    repo: t.string(),
    /** live | quiet | lost | closed */
    verdict: t.string(),
    observed_at_ms: t.u64(),
    lease_expires_at_ms: t.u64(),
    /** 0 when presence has not been seen. */
    presence_seen_at_ms: t.u64(),
    /** Comma-separated sources that could not answer. */
    missing: t.string(),
    updated_at: t.timestamp(),
  },
);

export const sessionTail = table(
  { name: 'session_tail' },
  {
    /** "<session_id>:<receipt id>", so a redelivered receipt is one entry. */
    entry_key: t.string().primaryKey(),
    session_id: t.string().index(),
    seq: t.u64(),
    at_ms: t.u64(),
    tool: t.string(),
    outcome: t.string(),
    args_keys: t.string(),
    summary: t.string(),
  },
);

export const sessionTailState = table(
  { name: 'session_tail_state' },
  { session_id: t.string().primaryKey(), next_seq: t.u64(), dropped: t.u64() },
);

/** Entries kept per session; older ones are removed and counted. */
export const TAIL_BUFFER = 100;
const TEXT_MAX = 4_000;
const DIRECTIVE_RANK: Record<string, number> = { published: 0, subscribed: 1, delivered: 2, retired: 3 };
const VERDICTS = ['live', 'quiet', 'lost', 'closed'];

type LiveCtx = Pick<Ctx, 'db' | 'sender' | 'timestamp'>;

/** What a reducer's and a view's context both offer, so one check serves both. */
type Lookup = { identity: { find(identity: Identity): unknown } };

export const isLiveWriter = (ctx: { sender: Identity; db: { cpOperator: Lookup; cpLiveWriter: Lookup } }): boolean =>
  Boolean(ctx.db.cpOperator.identity.find(ctx.sender) ?? ctx.db.cpLiveWriter.identity.find(ctx.sender));

export function requireLiveWriter(ctx: Pick<Ctx, 'db' | 'sender'>): void {
  if (!isLiveWriter(ctx)) throw new SenderError('not a live writer');
}

export function publishDirective(
  ctx: LiveCtx,
  row: { directive_id: string; session_id: string; sequence: bigint; body_hash: string; queued_at_ms: bigint; expires_at_ms: bigint },
): void {
  requireLiveWriter(ctx);
  if (row.directive_id === '' || row.session_id === '') throw new SenderError('a directive needs an id and a session');
  const existing = ctx.db.liveDirective.directive_id.find(row.directive_id);
  if (existing) {
    if (existing.sequence !== row.sequence || existing.session_id !== row.session_id) {
      throw new SenderError(`directive ${row.directive_id} is already published as another delivery`);
    }
    return; // A replay never moves the row back.
  }
  ctx.db.liveDirective.insert({ ...row, state: 'published', updated_at: ctx.timestamp });
}

/** Forward only: a repeated or late report leaves the row where it is. */
export function advanceDirective(ctx: LiveCtx, directiveId: string, state: string): void {
  requireLiveWriter(ctx);
  const rank = DIRECTIVE_RANK[state];
  if (rank === undefined || rank === 0) throw new SenderError(`invalid directive state: ${state}`);
  const row = ctx.db.liveDirective.directive_id.find(directiveId);
  if (!row) throw new SenderError(`unknown directive: ${directiveId}`);
  if (rank <= (DIRECTIVE_RANK[row.state] ?? 0)) return;
  ctx.db.liveDirective.directive_id.update({ ...row, state, updated_at: ctx.timestamp });
}

export function bindSubscriber(ctx: LiveCtx, identity: string, sessionId: string): void {
  requireLiveWriter(ctx);
  const hex = identity.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new SenderError('a subscriber identity is 64 hex characters');
  const binding_key = `${hex}:${sessionId}`;
  if (ctx.db.sessionSubscriber.binding_key.find(binding_key)) return;
  ctx.db.sessionSubscriber.insert({ binding_key, identity: hex, session_id: sessionId, bound_at: ctx.timestamp });
}

/** The sender's own sessions' directives that are still live. */
export function ownDirectives<Row extends { state: string }>(ctx: {
  sender: Identity;
  db: {
    sessionSubscriber: { identity: { filter(identity: string): Iterable<{ session_id: string }> } };
    liveDirective: { session_id: { filter(sessionId: string): Iterable<Row> } };
  };
}): Row[] {
  const identity = ctx.sender.toHexString().toLowerCase();
  const rows: Row[] = [];
  for (const binding of ctx.db.sessionSubscriber.identity.filter(identity)) {
    for (const row of ctx.db.liveDirective.session_id.filter(binding.session_id)) {
      if (row.state !== 'retired') rows.push(row);
    }
  }
  return rows;
}

export function publishLiveness(
  ctx: LiveCtx,
  row: {
    session_id: string;
    surface: string;
    repo: string;
    verdict: string;
    observed_at_ms: bigint;
    lease_expires_at_ms: bigint;
    presence_seen_at_ms: bigint;
    missing: string;
  },
): void {
  requireLiveWriter(ctx);
  if (!VERDICTS.includes(row.verdict)) throw new SenderError(`invalid verdict: ${row.verdict}`);
  const existing = ctx.db.sessionLiveness.session_id.find(row.session_id);
  if (existing) {
    // An older or repeated observation never regresses the verdict, and closed is final.
    if (existing.verdict === 'closed' || row.observed_at_ms <= existing.observed_at_ms) return;
    const presence_seen_at_ms =
      row.presence_seen_at_ms > existing.presence_seen_at_ms ? row.presence_seen_at_ms : existing.presence_seen_at_ms;
    ctx.db.sessionLiveness.session_id.update({ ...row, presence_seen_at_ms, updated_at: ctx.timestamp });
  } else {
    ctx.db.sessionLiveness.insert({ ...row, updated_at: ctx.timestamp });
  }
  if (row.verdict === 'closed') {
    // A closed session takes no more directives, so nothing may keep listening for it.
    for (const binding of [...ctx.db.sessionSubscriber.session_id.filter(row.session_id)]) {
      ctx.db.sessionSubscriber.binding_key.delete(binding.binding_key);
    }
  }
}

export function appendTail(
  ctx: LiveCtx,
  entry: { session_id: string; receipt_id: string; at_ms: bigint; tool: string; outcome: string; args_keys: string; summary: string },
): void {
  requireLiveWriter(ctx);
  const entry_key = `${entry.session_id}:${entry.receipt_id}`;
  if (ctx.db.sessionTail.entry_key.find(entry_key)) return;
  const state = ctx.db.sessionTailState.session_id.find(entry.session_id);
  const seq = state?.next_seq ?? 0n;
  ctx.db.sessionTail.insert({
    entry_key,
    session_id: entry.session_id,
    seq,
    at_ms: entry.at_ms,
    tool: entry.tool.slice(0, 200),
    outcome: entry.outcome.slice(0, 40),
    args_keys: entry.args_keys.slice(0, TEXT_MAX),
    summary: entry.summary.slice(0, TEXT_MAX),
  });
  const rows = [...ctx.db.sessionTail.session_id.filter(entry.session_id)];
  const excess = Math.max(0, rows.length - TAIL_BUFFER);
  if (excess > 0) {
    rows.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
    for (const row of rows.slice(0, excess)) ctx.db.sessionTail.entry_key.delete(row.entry_key);
  }
  const next = { session_id: entry.session_id, next_seq: seq + 1n, dropped: (state?.dropped ?? 0n) + BigInt(excess) };
  if (state) ctx.db.sessionTailState.session_id.update(next);
  else ctx.db.sessionTailState.insert(next);
}

export function closeTail(ctx: LiveCtx, sessionId: string): void {
  requireLiveWriter(ctx);
  for (const row of [...ctx.db.sessionTail.session_id.filter(sessionId)]) ctx.db.sessionTail.entry_key.delete(row.entry_key);
  ctx.db.sessionTailState.session_id.delete(sessionId);
}
