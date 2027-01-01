/**
 * The substrate live board (ADR 0030): a derived, short-lived mirror of agent presence and huddle messages, written by
 * `packages/mcp-server/src/planes/spacetime.ts`. Nothing reads it back into the substrate, and it holds no secrets or ledger
 * data. Text arrives already redacted; the caps here only bound what a row can hold.
 *
 * Every table is private, so only the database owner can query or subscribe. The board's reducers accept one writer identity,
 * which the owner (the identity that first published the module) names with `set_writer` and which can do nothing else: the
 * server never holds the owner's token. The sweep runs only as the module itself.
 */
import { Identity, ScheduleAt, Timestamp } from 'spacetimedb';
import { schema, table, t, SenderError, type InferSchema, type ReducerCtx } from 'spacetimedb/server';

/** The longest string and list a row holds, and the longest life a row may ask for: bounds on what any writer, the server or not, can store. */
const TEXT_MAX = 4000;
const LIST_MAX = 50;
const TTL_MAX_S = 86_400;
const SWEEP_EVERY_MICROS = 30_000_000n;
/** How long messages and finished huddles stay. */
const RETAIN_MICROS = 24n * 60n * 60n * 1_000_000n;

const boardOwner = table({ name: 'board_owner' }, { identity: t.identity().primaryKey() });
const boardWriter = table({ name: 'board_writer' }, { identity: t.identity().primaryKey() });

const agentPresence = table(
  { name: 'agent_presence' },
  {
    /** `<surface>/<session_id>`: a surface can never overwrite another's row. */
    presence_key: t.string().primaryKey(),
    surface: t.string(),
    session_id: t.string(),
    repo: t.string(),
    files: t.array(t.string()),
    intent: t.string(),
    published_at: t.timestamp(),
    expires_at: t.timestamp(),
  },
);

const huddle = table(
  { name: 'huddle' },
  {
    /** `<graph_id>/<huddle_id>` */
    huddle_key: t.string().primaryKey(),
    graph_id: t.string(),
    huddle_id: t.string(),
    opened_by: t.string(),
    participants: t.array(t.string()),
    question: t.string(),
    /** The ledger huddle's states: active | held | landed. */
    state: t.string(),
    closed_by: t.string(),
    summary: t.string(),
    opened_at: t.timestamp(),
    deadline_at: t.timestamp(),
  },
);

const huddleMessage = table(
  { name: 'huddle_message' },
  {
    message_id: t.u64().primaryKey().autoInc(),
    graph_id: t.string(),
    /** "" for a room post outside a huddle. */
    huddle_id: t.string(),
    sender: t.string(),
    /** "room" or a surface name. */
    recipient: t.string(),
    body: t.string(),
    posted_at: t.timestamp(),
  },
);

const sweepTimer = table(
  { name: 'sweep_timer' },
  { scheduled_id: t.u64().primaryKey().autoInc(), scheduled_at: t.scheduleAt() },
);

const spacetimedb = schema({ boardOwner, boardWriter, agentPresence, huddle, huddleMessage, sweepTimer });
export default spacetimedb;

type Ctx = ReducerCtx<InferSchema<typeof spacetimedb>>;

/**
 * The writer is a bearer token: whoever holds it can write forged rows, which nothing here can tell from the server's. Accepted for a
 * view nothing decides from; the caps and TTL bound each row, and `set_writer` with a new identity shuts a leaked token out.
 */
function requireWriter(ctx: Pick<Ctx, 'db' | 'sender'>) {
  if (!ctx.db.boardWriter.identity.find(ctx.sender)) throw new SenderError('not the board writer');
}

/** What a row written before the board used the ledger's states reads as; every other state is already one of them. */
const stateOf = (state: string) => (state === 'open' ? 'active' : state === 'closed' ? 'landed' : state);
const cap = (value: string) => value.slice(0, TEXT_MAX);
const capList = (values: readonly string[]) => values.slice(0, LIST_MAX).map(cap);
/** A row key from two caller strings, each capped, so writes, updates and deletes agree on it. */
const rowKey = (first: string, second: string) => `${cap(first)}/${cap(second)}`;
const after = (from: Timestamp, seconds: number) => new Timestamp(from.microsSinceUnixEpoch + BigInt(Math.min(seconds, TTL_MAX_S)) * 1_000_000n);

export const init = spacetimedb.init((ctx) => {
  ctx.db.boardOwner.insert({ identity: ctx.sender });
  ctx.db.sweepTimer.insert({ scheduled_id: 0n, scheduled_at: ScheduleAt.interval(SWEEP_EVERY_MICROS) });
});

/** Names the one identity (hex) that may write the board, replacing any before it. Owner only, and never the owner itself. */
export const setWriter = spacetimedb.reducer({ writer: t.string() }, (ctx, { writer }) => {
  if (!ctx.db.boardOwner.identity.find(ctx.sender)) throw new SenderError('owner only');
  const identity = Identity.fromString(writer);
  if (identity.isEqual(ctx.sender)) throw new SenderError('the writer must not be the owner');
  for (const row of [...ctx.db.boardWriter.iter()]) ctx.db.boardWriter.identity.delete(row.identity);
  ctx.db.boardWriter.insert({ identity });
});

/** The server's liveness probe: succeeds only for the writer, and changes nothing. */
export const ping = spacetimedb.reducer((ctx) => {
  requireWriter(ctx);
});

export const presencePublish = spacetimedb.reducer(
  { surface: t.string(), session_id: t.string(), repo: t.string(), files: t.array(t.string()), intent: t.string(), ttl_s: t.u32() },
  (ctx, { surface, session_id, repo, files, intent, ttl_s }) => {
    requireWriter(ctx);
    const row = {
      presence_key: rowKey(surface, session_id),
      surface: cap(surface),
      session_id: cap(session_id),
      repo: cap(repo),
      files: capList(files),
      intent: cap(intent),
      published_at: ctx.timestamp,
      expires_at: after(ctx.timestamp, ttl_s),
    };
    if (ctx.db.agentPresence.presence_key.find(row.presence_key)) ctx.db.agentPresence.presence_key.update(row);
    else ctx.db.agentPresence.insert(row);
  },
);

export const presenceClear = spacetimedb.reducer(
  { surface: t.string(), session_id: t.string() },
  (ctx, { surface, session_id }) => {
    requireWriter(ctx);
    ctx.db.agentPresence.presence_key.delete(rowKey(surface, session_id));
  },
);

export const huddleOpen = spacetimedb.reducer(
  { graph_id: t.string(), huddle_id: t.string(), opened_by: t.string(), participants: t.array(t.string()), question: t.string(), ttl_s: t.u32() },
  (ctx, { graph_id, huddle_id, opened_by, participants, question, ttl_s }) => {
    requireWriter(ctx);
    const row = {
      huddle_key: rowKey(graph_id, huddle_id),
      graph_id: cap(graph_id),
      huddle_id: cap(huddle_id),
      opened_by: cap(opened_by),
      participants: capList(participants),
      question: cap(question),
      state: 'active',
      closed_by: '',
      summary: '',
      opened_at: ctx.timestamp,
      deadline_at: after(ctx.timestamp, ttl_s),
    };
    if (ctx.db.huddle.huddle_key.find(row.huddle_key)) ctx.db.huddle.huddle_key.update(row);
    else ctx.db.huddle.insert(row);
  },
);

/** A huddle past its deadline or turn limit. Only a running one can be held: a landed one stays landed. */
export const huddleHold = spacetimedb.reducer(
  { graph_id: t.string(), huddle_id: t.string() },
  (ctx, { graph_id, huddle_id }) => {
    requireWriter(ctx);
    const row = ctx.db.huddle.huddle_key.find(rowKey(graph_id, huddle_id));
    if (row && stateOf(row.state) === 'active') ctx.db.huddle.huddle_key.update({ ...row, state: 'held' });
  },
);

/** Accepts a message whose huddle it never saw: the mirror may have been switched on, or a write lost, after it opened. */
export const huddlePost = spacetimedb.reducer(
  { graph_id: t.string(), huddle_id: t.string(), sender: t.string(), recipient: t.string(), body: t.string() },
  (ctx, { graph_id, huddle_id, sender, recipient, body }) => {
    requireWriter(ctx);
    ctx.db.huddleMessage.insert({
      message_id: 0n,
      graph_id: cap(graph_id),
      huddle_id: cap(huddle_id),
      sender: cap(sender),
      recipient: cap(recipient),
      body: cap(body),
      posted_at: ctx.timestamp,
    });
  },
);

export const huddleClose = spacetimedb.reducer(
  { graph_id: t.string(), huddle_id: t.string(), closed_by: t.string(), summary: t.string() },
  (ctx, { graph_id, huddle_id, closed_by, summary }) => {
    requireWriter(ctx);
    const row = ctx.db.huddle.huddle_key.find(rowKey(graph_id, huddle_id));
    if (row) ctx.db.huddle.huddle_key.update({ ...row, state: 'landed', closed_by: cap(closed_by), summary: cap(summary) });
  },
);

/** Drops expired presence, and messages and huddles older than the retention. */
export const sweepExpired = spacetimedb.reducer(
  { onSchedule: sweepTimer },
  { timer: sweepTimer.rowType },
  (ctx) => {
    if (!ctx.sender.isEqual(ctx.databaseIdentity)) throw new SenderError('scheduled only');
    const now = ctx.timestamp.microsSinceUnixEpoch;
    // Collected first: rows are not deleted under a live iterator.
    for (const row of [...ctx.db.agentPresence.iter()]) {
      if (row.expires_at.microsSinceUnixEpoch <= now) ctx.db.agentPresence.presence_key.delete(row.presence_key);
    }
    for (const row of [...ctx.db.huddleMessage.iter()]) {
      if (row.posted_at.microsSinceUnixEpoch + RETAIN_MICROS <= now) ctx.db.huddleMessage.message_id.delete(row.message_id);
    }
    for (const row of [...ctx.db.huddle.iter()]) {
      if (row.deadline_at.microsSinceUnixEpoch + RETAIN_MICROS <= now) ctx.db.huddle.huddle_key.delete(row.huddle_key);
      else if (stateOf(row.state) !== row.state) ctx.db.huddle.huddle_key.update({ ...row, state: stateOf(row.state) });
    }
  },
);
