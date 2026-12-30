# Phase 164: Lakehouse, analytics and tracing

Milestone v1.23 Continuum data plane v2. Wave 3. Run scope: designed only, not built this run.

## Goal

Receipts and transitions become queryable in Databend over Iceberg, Superset and Langfuse, all derived and fail-open.

## Context

Databend is live as a derived warehouse. Iceberg, Superset and OTLP are dark; no bucket or catalog is provisioned. Default: self-hosted catalog in a twin first.

## Contracts

### Warehouse view

```sql
CREATE OR REPLACE VIEW wh_v_tool_calls_daily AS
SELECT to_date(started_at) AS day, surface, member, tool,
       count(*) AS calls, sum(if(outcome = 'error', 1, 0)) AS errors
FROM wh_tool_call_receipts GROUP BY day, surface, member, tool;
```

## Requirements and acceptance

### CDP-164-01: Receipt sync to Databend

Incremental, idempotent by receipt_id.

- Given a re-run sync, When counted, Then no duplicates exist

```bash
bun scripts/databend-sync.ts   # adds wh_tool_call_receipts
```

### CDP-164-02: Iceberg archive tables

Self-hosted catalog in a test twin before production.

- Given the flag is off, When maintenance runs, Then nothing is written

```bash
SUBSTRATE_ICEBERG=off   # default
```

### CDP-164-03: Superset read-only dashboards

Authenticated by substrate principals.

- Given a write attempt through Superset, When executed, Then it is refused

```sql
GRANT SELECT ON substrate_warehouse.* TO ROLE superset_ro;
```

### CDP-164-04: Langfuse traces for LLM calls

Redacted spans, fail-open.

- Given Langfuse is down, When an attempt runs, Then it completes

```bash
LANGFUSE_HOST=... LANGFUSE_PUBLIC_KEY=... LANGFUSE_SECRET_KEY=...
```

## Dependencies

phase 161

## Operator-gated steps

- Provision object storage and catalog
- Deploy Superset
- Confirm Langfuse deployment

## Out of scope

- Treating any derived store as authoritative

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
