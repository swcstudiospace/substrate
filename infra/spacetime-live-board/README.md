# SpacetimeDB live board

A derived mirror of what agents are doing, for watching live (ADR 0030). The substrate writes it when `SUBSTRATE_SPACETIME`
is `shadow` or `on`; it never reads it. It is a separate database from `substrate-control-plane`: do not publish this module
over that one.

| Table | Holds |
|---|---|
| `agent_presence` | one row per surface and session, swept after its TTL |
| `huddle` | one row per huddle: question, participants, state (`active`, `held` or `landed`, as the ledger's huddle), summary |
| `huddle_message` | huddle turns and room posts (`huddle_id` empty), bodies capped at 4000 characters |

Messages and huddles are removed after 24 hours. The module caps every string at 4000 characters, every list at 50 entries and
every TTL at 24 hours. While any memory scope is registered on the server, no presence is mirrored.

Rows an earlier module version left as `open` or `closed` are renamed to `active` and `landed` by the sweep. A module
published before it had the `huddle_hold` reducer keeps working for every other write; publish again to mirror holds.

## Publish (operator)

```sh
cd infra/spacetime-live-board
bun install
bun run typecheck
spacetime login
spacetime publish substrate-live-board --server maincloud --module-path .
```

## Create the writer (operator)

The server writes with its own identity, never the publisher's. Create one, then name it as the board's writer while logged
in as the publisher:

```sh
curl -sX POST https://maincloud.spacetimedb.com/v1/identity   # returns {"identity": ..., "token": ...}
spacetime call substrate-live-board set_writer "\"<identity>\"" --server maincloud
```

The `token` is the value for `SUBSTRATE_SPACETIME_TOKEN`; keep it out of logs and files in the repository. To rotate it,
create another identity and call `set_writer` again: the old one is refused from then on. Do that at once if the token may have
leaked: its holder can write forged rows that look like the server's.

Then set `SUBSTRATE_SPACETIME=shadow` (or `on`), `SUBSTRATE_SPACETIME_DB=substrate-live-board` and
`SUBSTRATE_SPACETIME_TOKEN`, and restart the server. A module published before it had the `ping` reducer must be published
again, or the server's probe reports the board down.

## Access

The board's reducers accept only the writer named by `set_writer`, which only the publisher may call. Every table is private:
only the database owner (the publisher) can query or subscribe, so the server's token can write the board and nothing else.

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
