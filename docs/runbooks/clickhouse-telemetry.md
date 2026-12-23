# ClickHouse recall telemetry (v1.18 phase 122)

The substrate never runs DDL against ClickHouse. The operator creates the table once; the sink then inserts into it.

## Create the table (migration `0001-recall-events`)

Run against the ClickHouse HTTP interface with an operator account, before turning `SUBSTRATE_TELEMETRY_SINK` on:

```sql
CREATE TABLE IF NOT EXISTS substrate_recall_events (
	event_id String,
	at DateTime64(3, 'UTC'),
	surface LowCardinality(String),
	query_hash FixedString(16),
	scope_kind LowCardinality(String),
	entries UInt16,
	derived UInt16,
	degraded UInt8,
	latency_ms UInt32,
	hybrid LowCardinality(String)
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (surface, event_id)
TTL toDateTime(at) + INTERVAL 90 DAY
```

The same statement is `RECALL_EVENTS_DDL` in `packages/mcp-server/src/recall-telemetry.ts`, and the `up` of `0001-recall-events` in
`packages/mcp-server/src/clickhouse-migrations.ts`. Its `down`, which drops the rows with the table:

```sql
DROP TABLE IF EXISTS substrate_recall_events
```

## Change the schema later

A change is a new pair in `clickhouse-migrations.ts`, added to this page and applied by hand:

1. **Expand.** Add the column or index only. The running release keeps working, and the `down` returns the `SHOW CREATE TABLE` text
   byte for byte. Release the code that uses it.
2. **Contract.** In a later release, remove what no release reads any more. Its `down` restores the schema, not the removed data.

`clickhouse-twin.test.ts` checks the rules and this page always, and proves the round trip on a scratch ClickHouse
(`docs/ci.md`, "Live twin tests"). The plane client itself sends no DDL: it refuses it, and the server refuses it under `readonly=1`.

## Create the topic

The HTTP Proxy creates no topic, and a produce to a missing one fails (it is counted, the search is not affected). Print the
create lines and the consumer lag against its limit; this only reads:

The script accepts an `https://` metrics URL anywhere, or `http://` only on a loopback host, so tunnel a remote admin API first (for example `ssh -L 9644:<broker>:9644 <host>`), then:

```sh
bun scripts/redpanda-topics.ts --dry-run --metrics-url http://127.0.0.1:9644
```

**OPERATOR ONLY:** run the printed `rpk topic create` lines.

## Flags

| Flag | Needs | Effect |
|---|---|---|
| `SUBSTRATE_RECALL_TELEMETRY=on` | `SUBSTRATE_REDPANDA` not `off` | each memory search publishes one event to `fabric-telemetry.recall` |
| `SUBSTRATE_TELEMETRY_SINK=on` | Redpanda and ClickHouse not `off`, the table above | a 5 s loop inserts events and commits an offset only after the rows are flushed |

An event holds a hash of the query (16 hex characters), the surface, the scope kind, entry and derived counts, a degraded flag,
the latency in ms and the hybrid mode. It never holds query text or entry text.

## Behavior to know

- Duplicates are absorbed twice: the sink drops a dedupe key it already applied, and the table is a `ReplacingMergeTree`
  on `(surface, event_id)`. Read it `FINAL`.
- A restart of the substrate or of the HTTP Proxy replays the topic from its oldest retained record: the proxy starts a new consumer there and ignores the
  committed offset. The rows are the same rows, so counts do not change, but the lag row reads high until the sink has caught up.
- ClickHouse down: the batch is not committed, so the records stay on the topic and are redelivered. The in-process buffer is
  capped at 5000 rows per table; beyond that the oldest rows are dropped and counted (`sink.dropped` in the fabric `analytics` block).
- `recall attribution` and `slo burn forecast` read this table. With the plane off or failing they answer `unavailable`, never zeros.
  The forecast answers `unknown` below 6 five-minute buckets or 50 requests.

## Rollback

Set `SUBSTRATE_TELEMETRY_SINK` and `SUBSTRATE_RECALL_TELEMETRY` to `off` and restart. The table and topic may be dropped; nothing depends on them.
