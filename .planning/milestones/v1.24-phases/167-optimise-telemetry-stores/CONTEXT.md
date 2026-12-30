# Phase 167: Optimise ClickHouse and Redpanda; memory-fabric dashboard

Milestone v1.24. Owner, 2026-12-29: keep both (Langfuse requires ClickHouse); optimise them.

## Measured (2026-12-29, production host)

- `substrate-prod-clickhouse`: 87-157% CPU for one real table (`substrate_recall_events`, 259 rows). `system.trace_log`
  31M rows, `asynchronous_metric_log` 43M, `text_log` 1.1M; no config override. The repo unit is not installed.
- `continuum-langfuse-clickhouse` already removes those logs (`/data/continuum/langfuse/clickhouse-system-logs.xml`), ~18% CPU.
  It holds 500k+ Substrate `plane <name>` spans (OTLP) — real memory-fabric latency data.
- Redpanda: ~1% CPU, topic retention 7 days. Fine.
- Live Superset (`continuum-superset`, host network) has `clickhouse-connect`; repo dashboards are not imported.

## Requirements

- **DM-167-01** Substrate ClickHouse stops writing noisy system logs, keeps `query_log` 7 days, turns query profiling off, has memory/CPU limits; a runbook applies it and truncates the old logs once.
- **DM-167-02** With `SUBSTRATE_TOOL_TELEMETRY=on`, every MCP tool call publishes a tool event (no arguments, no text) to Redpanda and the sink writes `substrate_tool_events`.
- **DM-167-03** `SERVED_TOOL_NAMES` lists every registered tool; a test pins it (metrics and telemetry no longer say `unrecognized`).
- **DM-167-04** Dashboard-as-code `memory-fabric`: recall p50/p95 and degraded rate per surface; tool calls, error rate and p95 per tool/surface; plane p95/call volume/errors from Langfuse spans; bootstrap wires database URIs from env and skips unset ones.
- **DM-167-05** The tool topic is declared in topics-as-code with 7-day retention.

## Contracts

```ts
// packages/mcp-server/src/tool-telemetry.ts
export const TOOL_TELEMETRY_TOPIC = "fabric-telemetry.tool";
export const TOOL_EVENTS_TABLE = "substrate_tool_events";
export interface ToolTelemetryEvent { eventId: string; at: string; surface: string; tool: string; outcome: "ok" | "error" | "denied"; latencyMs: number }
```

```sql
CREATE TABLE IF NOT EXISTS substrate_tool_events (
  event_id String, at DateTime64(3,'UTC'), surface LowCardinality(String), tool LowCardinality(String),
  outcome LowCardinality(String), latency_ms UInt32
) ENGINE = ReplacingMergeTree PARTITION BY toYYYYMM(at) ORDER BY (surface, tool, event_id)
TTL toDateTime(at) + INTERVAL 30 DAY
```

`substrate_recall_events` keeps its DDL (recall-telemetry.ts). Langfuse source: table `observations` (`type`, `name`,
`start_time`, `end_time`, `level`), spans named `plane <name>` and `POST /mcp`.

## Acceptance

```bash
bunx tsc --noEmit && bun run lint
bun test packages/mcp-server/src scripts
```
