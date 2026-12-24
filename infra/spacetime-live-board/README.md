# SpacetimeDB live board

A derived mirror of what agents are doing, for watching live (ADR 0030). The substrate writes it when `SUBSTRATE_SPACETIME`
is `shadow` or `on`; it never reads it. It is a separate database from `substrate-control-plane`: do not publish this module
over that one.

| Table | Holds |
|---|---|
| `agent_presence` | one row per surface and session, swept after its TTL |
| `huddle` | one row per huddle: question, participants, state, summary |
| `huddle_message` | huddle turns and room posts (`huddle_id` empty), bodies capped at 4000 characters |

Messages and huddles are removed after 24 hours.

## Publish (operator)

```sh
cd infra/spacetime-live-board
bun install
bun run typecheck
spacetime login
spacetime publish substrate-live-board --server maincloud --module-path .
spacetime login show --token   # the value for SUBSTRATE_SPACETIME_TOKEN; keep it out of logs and files in the repository
```

Then set `SUBSTRATE_SPACETIME=shadow` (or `on`), `SUBSTRATE_SPACETIME_DB=substrate-live-board` and
`SUBSTRATE_SPACETIME_TOKEN`, and restart the server.

## Access

The identity that first publishes the module is the only one its reducers accept, so the server's token must be that
identity's. Every table is private: only the database owner can query or subscribe.

## Watch live

Logged in as the publisher:

```sh
spacetime subscribe substrate-live-board --server maincloud \
  "SELECT * FROM agent_presence" \
  "SELECT * FROM huddle" \
  "SELECT * FROM huddle_message"
```

One task only:

```sql
SELECT * FROM huddle WHERE graph_id = 'GRAPH_ID'
SELECT * FROM huddle_message WHERE graph_id = 'GRAPH_ID'
```
