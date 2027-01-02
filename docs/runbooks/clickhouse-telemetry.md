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

## Create the tool-events table (migration `0002-tool-events`)

One row per MCP tool call: surface, tool, outcome and latency. No arguments and no text. Create the table and the
`fabric-telemetry.tool` topic **before** setting `SUBSTRATE_TOOL_TELEMETRY=on`: one sink drains both topics, and a missing
table stops it committing, which also stalls recall telemetry.

```sql
CREATE TABLE IF NOT EXISTS substrate_tool_events (
	event_id String,
	at DateTime64(3, 'UTC'),
	surface LowCardinality(String),
	tool LowCardinality(String),
	outcome LowCardinality(String),
	latency_ms UInt32
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (surface, tool, event_id)
TTL toDateTime(at) + INTERVAL 30 DAY
```

The same statement is `TOOL_EVENTS_DDL` in `packages/mcp-server/src/tool-telemetry.ts`. Its `down`:

```sql
DROP TABLE IF EXISTS substrate_tool_events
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
| `SUBSTRATE_TOOL_TELEMETRY=on` | `SUBSTRATE_REDPANDA` not `off`, the `fabric-telemetry.tool` topic and `substrate_tool_events` table | each MCP tool call publishes one event to `fabric-telemetry.tool`; the sink drains that topic too |
| `SUBSTRATE_TELEMETRY_SINK=on` | Redpanda and ClickHouse not `off`, the tables above | a 5 s loop inserts up to 1000 events per round and commits an offset only after the rows are flushed |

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

## Tune the server (DM-167-01)

`infra/vps/substrate-prod-clickhouse.service` mounts three files from the release, read-only:

| File in `infra/vps/clickhouse/` | Mounted in `/etc/clickhouse-server/` | Sets |
|---|---|---|
| `system-logs.xml` | `config.d/` | trace, text, OpenTelemetry span, asynchronous metric, processor profile, metric, query metric and part logs off; `query_log` kept 7 days |
| `limits.xml` | `config.d/` | server memory 0.75 of the 2 GiB limit, smaller caches and background pools, merges up to 1 GiB |
| `users-profile.xml` | `users.d/` | query and memory profilers off; 2 threads and 1 GiB per query |

The container also gets 1.5 CPUs and 2 GiB with no swap.

### Install and restart

**OPERATOR ONLY**, after the release that holds these files is `current`. The restart removes the running container (also one
started by hand) and keeps its volumes. While it is down the sink commits nothing, so no event is lost.

```sh
ls /opt/agent-substrate/current/infra/vps/clickhouse/
install -m 0644 /opt/agent-substrate/current/infra/vps/substrate-prod-clickhouse.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable substrate-prod-clickhouse.service
systemctl restart substrate-prod-clickhouse.service
docker inspect -f '{{.State.Health.Status}}' substrate-prod-clickhouse
```

### Drop the old log tables, once

Turning a log off leaves its table and rows on disk. The new `query_log` TTL changes that table's definition, so the server
renames the old one to `query_log_0` and starts a new one at the first flush. Run after the restart:

```sh
docker exec -i substrate-prod-clickhouse sh -c 'CLICKHOUSE_PASSWORD="$(cat /run/substrate-secret/password)" clickhouse-client --user substrate --multiquery' <<'SQL'
DROP TABLE IF EXISTS system.trace_log SYNC;
DROP TABLE IF EXISTS system.text_log SYNC;
DROP TABLE IF EXISTS system.opentelemetry_span_log SYNC;
DROP TABLE IF EXISTS system.asynchronous_metric_log SYNC;
DROP TABLE IF EXISTS system.processors_profile_log SYNC;
DROP TABLE IF EXISTS system.metric_log SYNC;
DROP TABLE IF EXISTS system.query_metric_log SYNC;
DROP TABLE IF EXISTS system.part_log SYNC;
DROP TABLE IF EXISTS system.query_log_0 SYNC;
TRUNCATE TABLE IF EXISTS system.query_log;
SQL
```

An image upgrade can have left more numbered copies (`trace_log_0`, `metric_log_1`). List them, then drop each with the same
`DROP TABLE IF EXISTS system.<name> SYNC`:

```sql
SELECT name FROM system.tables WHERE database = 'system' AND match(name, '_log_[0-9]+$')
```

### Verify

After ten minutes, CPU should be far below the 87-157% measured before, and memory under 2 GiB:

```sh
docker stats --no-stream substrate-prod-clickhouse
```

No dropped log table is listed again, and `substrate_recall_events` is still there:

```sql
SELECT database, table, sum(rows) AS rows, formatReadableSize(sum(bytes_on_disk)) AS size
FROM system.parts
WHERE active
GROUP BY database, table
ORDER BY sum(bytes_on_disk) DESC
```

The settings are in force (expect `4`, `8`, and `0` twice):

```sql
SELECT name, value FROM system.server_settings WHERE name IN ('background_pool_size', 'background_merges_mutations_concurrency_ratio')
UNION ALL
SELECT name, value FROM system.settings WHERE name IN ('query_profiler_real_time_period_ns', 'query_profiler_cpu_time_period_ns')
```

To undo the tuning, install the unit file of the previous release and restart. Dropped log rows are not restored.

## Rollback

Set `SUBSTRATE_TELEMETRY_SINK`, `SUBSTRATE_RECALL_TELEMETRY` and `SUBSTRATE_TOOL_TELEMETRY` to `off` and restart. The tables and topics may be dropped; nothing depends on them.
