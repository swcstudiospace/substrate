# ADR 0030: SpacetimeDB holds a live board, a derived mirror of presence and huddles

- **Status:** Accepted (`SUBSTRATE_SPACETIME` defaults to `off`; the module is published by the operator)
- **Date:** 2026-12-24
- **Deciders:** Owner request: better use of SpacetimeDB as a live board
- **Amends:** ADR 0027 point 6 (SpacetimeDB absent from every server path). The rest of ADR 0027 stands.

## Context

ADR 0027 kept SpacetimeDB out of the server: the presence spike (XFD-26) was a no-go with latency and cost unmeasured. The
owner now hosts SpacetimeDB and wants to watch agents work live. That needs a copy to subscribe to, not a new store of
record.

## Decision

1. **A write-only mirror.** Presence publishes and clears, room posts, and huddle open, turns and close are written through to
   the `infra/spacetime-live-board` module. The substrate never reads it back. Presence placement is unchanged: the local
   board and cache answer every read.
2. **Separate database.** The module is not part of `substrate-control-plane` and does not touch it.
3. **No secrets or ledger data.** Only the fields the module declares are sent, redacted by the server and again at the
   adapter. No ledger events, memory, tokens or credentials. A task whose memory scope is registered has restricted readers,
   so none of its room or huddle words are mirrored.
   Presence names no task, so while any memory scope is registered none of it is mirrored, neither publishes nor clears.
4. **Never in the caller's way.** Writes are queued, sent in order under a deadline and a breaker, and dropped when the queue
   is full. A failure shows in the plane metrics and nowhere else.
5. **Access.** Tables are private; the board reducers accept only a writer identity that the publisher names. The server holds
   that identity's token, never the database owner's.
6. **The XFD-26 spike is retired.** It recorded that no live adapter existed. Its latency and cost criteria stay unmeasured.

## Consequences

- The mirror can lag or miss rows. It is for watching, never for deciding.
- Redacted intent, file paths and message text leave the host when the flag is on; leave it off where residency forbids that.
- Rollback: set the flag to `off` and restart. The hosted database can be deleted with no loss.
