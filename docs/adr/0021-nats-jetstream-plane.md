# ADR 0021: NATS JetStream as the durable event plane (FABRIC stream)

- **Status:** Accepted (decision recorded; Phase 112 MF1–MF5 implement it behind a flag whose default is `off`; no deploy, no live service changed by this ADR)
- **Date:** 2026-12-15
- **Tickets:** Phase 112 (v1.17 dataplane foundations), items MF1–MF5 in `V117-CATALOG.md`
- **Deciders:** Operator decision of 2026-09-26 (Dragonfly is a cache, not a queue) and the v1.17 locked decisions (flags default off, fail-open read paths with a deadline on every network call, Greptime is the single ledger writer, no dual-write from the Timescale outbox)
- **Affects:** a new NATS server with a JetStream stream `FABRIC` on subjects `fabric.>`, durable pull consumers, and a publisher that drains the Timescale outbox. `packages/mcp-server/src/event-bus.ts` keeps its role as Dragonfly pub/sub wake-up hints and is not replaced by this ADR.
- **Supersedes:** nothing. Extends ADR 0004 (store roles: DragonflyDB is cache only) by naming the durable transport that the store-role decision left unassigned. ADR 0003 (memory nexus record identity) and ADR 0005 (rollback semantics) stand unchanged.

## Context

The substrate has one ledger and several derived planes, and they need to
exchange events. Today the exchange runs on `packages/mcp-server/src/event-bus.ts`,
a best-effort pub/sub over Dragonfly. That module says it plainly: a hint
wakes a reader, it is never the event, and `publish` is fail-open and resolves
to a boolean. A missed hint costs latency, not data, because the readers poll
the ledger. That design is correct for wake-ups. It is not a delivery
mechanism: Dragonfly pub/sub has no persistence, no acknowledgement, no
replay and no consumer position. A subscriber that is offline when an event
is published never sees it.

The operator decided on 2026-09-26 that Dragonfly is a cache, not a queue. So
durable fan-out cannot be built on the cache's pub/sub or on its stream
commands without turning a cache into a store. Three facts drive the choice:

1. Events that originate in the Timescale coordination index (the outbox
   rows) must reach downstream consumers exactly once in effect, including
   after a consumer restart or a plane outage. Best-effort pub/sub cannot
   guarantee that.
2. The ledger must stay authoritative. Greptime is the single ledger writer;
   the Timescale outbox must never write the ledger directly, otherwise two
   writers disagree during an outage.
3. The host is tight on disk: the root filesystem is 98% full. Any new
   stateful service must be sized and placed with explicit headroom, and it
   cannot be deployed without an operator gate.

## Decision

1. **A durable transport, separate from the cache.** NATS with JetStream is
   the durable event plane. Dragonfly keeps its role as a cache and as the
   wake-up hint channel of `event-bus.ts`. No event is carried by Dragonfly
   pub/sub or streams.

2. **One stream, `FABRIC`, on subjects `fabric.>`.** A single stream is the
   unit of retention, replication and monitoring. Subject hierarchy below
   `fabric.` names the producing surface and event kind; the exact tree is
   fixed in MF1 and recorded in the contract, not in this ADR. Retention is
   limits-based. The maximum age and maximum bytes are operator-set at deploy
   and must fit the disk headroom in the consequences section.

3. **Durable pull consumers, explicitly acknowledged.** Each consumer is a
   durable pull consumer with explicit acknowledgement. A consumer acks only
   after its side effect is committed. A message that exhausts its maximum
   delivery count is reported as a failure and never dropped silently.
   Consumers do not share a position; each durable consumer owns its own.

4. **`Nats-Msg-Id` equals the event's dedupe key.** The publisher sets the
   `Nats-Msg-Id` header to the same dedupe key the event already carries. The
   stream's duplicate window then rejects a republished event inside that
   window. The window is finite, so consumers must also be idempotent on the
   same key: a duplicate that arrives after the window is applied once, by
   the consumer, not by the transport.

5. **The Timescale outbox is the source of truth for Timescale-originated
   events.** A publisher drains outbox rows into `FABRIC`. JetStream is a
   delivery mechanism, not the record. An outbox row is retained until the
   existing retention policy removes it, so a stream loss or a rollback never
   loses the event.

6. **Greptime remains the single ledger writer; no dual-write.** A consumer
   that needs to record an event in the ledger writes it through the existing
   Greptime writer path. The outbox publisher never writes the ledger, and no
   event is written to both the outbox-derived path and the ledger by two
   independent writers.

7. **Flags and fail-open reads.** Every publisher and consumer sits behind a
   flag whose default is `off`. Every network call has a deadline. A read path
   that cannot reach the plane falls back to the ledger, as `event-bus.ts`
   already does, and reports the fallback rather than failing.

8. **Lease announcements are written in the lease transaction.** Each lease
   change enqueues one `fabric.lease.*` message in the same transaction as its
   `graph_nodes` UPDATE, so the announcement commits exactly when the change
   does and a zero-row UPDATE (a lost compare-and-swap, or an expiry of a node
   with no holder) enqueues nothing. The actions are `claim`, `heartbeat`,
   `release`, `reap`, `review` and `expire`, on subjects `fabric.lease.<action>`.
   The normative contract:
   - `dedupeKey` is `lease:<graphId>:<nodeId>:<epoch>:<action>`. The graph id is
     part of the key because `graph_nodes` is keyed on `(graph_id, node_id)`:
     two graphs may each hold a node with the same name.
   - `payload` is `{ graph_id, node_id, epoch, holder }`, where `holder` is the
     holder's surface only. It never carries a session id, a lease id or a secret.
   - A heartbeat announces once per lease epoch: `heartbeat` names the epoch in
     which the holder is alive. Later heartbeats in the same epoch carry the same
     dedupe key and are absorbed. Expiry timing is ledger data, not part of the
     event.
   - The announcement is produced by the index store only when the store was
     given a lease outbox. Without one, the lease statements run alone and their
     SQL is unchanged.
   - An expiry reads the holder under a row lock inside the same transaction, so
     the epoch and holder it announces are the ones it moved.

## Consequences

- **Positive:** a consumer that is offline or restarting resumes from its
  durable position and receives every event that was published while it was
  away, within the stream's retention. Events are durable without giving the
  cache a durability role.
- **Positive:** the ledger writer count stays at one. The outbox cannot
  disagree with the ledger during an outage, because it never writes it.
- **Negative:** a new stateful service must be deployed. That is an
  operator-gated change and is not part of this ADR.
- **Negative:** the root disk is 98% full. The stream's byte cap and the
  NATS store directory must be placed on storage with explicit headroom, and
  the MF1 deploy must not proceed until that headroom is confirmed. A stream
  that fills the disk stops the host, not only the plane.
- **Negative:** the duplicate window and the consumer idempotency are two
  mechanisms that must both be correct. Relying on the window alone is a
  defect.
- **Neutral:** `event-bus.ts` and its hint semantics are unchanged. Readers
  still poll the ledger when no hint arrives.

## Rollback

Rollback is a flag change, not a data operation.

1. Turn the publisher and consumer flags off. Publishing stops; consumers
   stop advancing. Nothing else in the substrate changes.
2. The Timescale outbox is intact. Its rows were never removed by the
   plane, so when the flag is turned back on the publisher drains the
   backlog again.
3. The `FABRIC` stream may be left in place or deleted by the operator. A
   deleted stream loses only transport state; the outbox and the ledger still
   hold every event.
4. The ledger is never rewritten by rollback. Events already written through
   Greptime stay written.

## Security

- No NATS credential variable is read in this phase. The only connection input is
  `SUBSTRATE_NATS_URL`. Any credential in it sits in the URL's userinfo and is never
  echoed. Named credential variables (a creds file, or a user and password) are future work.
  No credential value appears in code, logs, configuration committed to the
  repository, or tests.
- TLS is required for every connection that leaves loopback. A plaintext
  listener is permitted only on `127.0.0.1` or a Unix socket. `config.ts`
  (`natsUrlFrom`) enforces this rule: plaintext `nats://` is accepted only for
  loopback hosts (`localhost`, `127.x.x.x`, `[::1]`); every non-loopback host
  must use `tls://`. A non-loopback `nats://` URL is refused at boot.
- Subject-level permissions restrict each publisher to its own `fabric.`
  subtree and each consumer to the subjects it reads.
- Event payloads follow the existing redaction rules of the event hints; a
  payload that cannot be redacted is not published.

## Rejected alternatives

- **Dragonfly streams (`XADD`/consumer groups) — rejected.** The operator
  decision makes Dragonfly a cache. Using its stream commands would give the
  cache a durability role it was not chosen for, and would put the event
  plane's failure domain on the cache's memory budget and eviction policy.
- **Kafka or Redpanda — rejected.** Both provide durable logs with consumer
  groups, but each brings a heavier operational footprint (cluster sizing,
  controllers or brokers, a larger disk and memory budget) than the volume
  here justifies, on a host whose root disk is already 98% full. JetStream
  gives the required durability, acknowledgement and replay inside one small
  server.
- **Postgres `LISTEN`/`NOTIFY` — rejected.** Notifications are not persisted:
  a listener that is disconnected when a notification is sent never receives
  it, there is no acknowledgement and no replay, and the default payload limit
  is small. It would also tie event fan-out to the coordination database's
  connection pool, so a database connection problem becomes an event problem.
  It is a wake-up mechanism at best, which `event-bus.ts` already provides.

## Operator gates

Nothing in this ADR crosses these gates; each one needs an explicit operator
decision and is recorded where it is taken.

- Deploying the NATS server, creating the `FABRIC` stream, or changing any
  flag from `off` to `on` in a live environment.
- Setting the stream's maximum age and maximum bytes against the measured disk
  headroom.
- Any change to the Greptime writer role or to the Timescale outbox retention
  policy.
