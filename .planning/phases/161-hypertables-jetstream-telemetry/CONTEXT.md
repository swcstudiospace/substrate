# Phase 161: Hypertables, JetStream and telemetry

Milestone v1.23 Continuum data plane v2. Wave 2. Run scope: pilot of the hypertable part only; code in substrate #652.

## Goal

Append-only runtime records become Timescale hypertables; receipts are published on JetStream and telemetry is exported fail-open.

## Context

The production host runs TimescaleDB 2.32.0 with 0 hypertables. A hypertable unique index must include the time column, so current-state tables with CAS and leases (graph_*, memory_*, leases, HITL) stay plain tables. This run pilots the hypertable part only; JetStream and OTLP are specified here and built later.

## Contracts

### Hypertables

```sql
CREATE TABLE IF NOT EXISTS tool_call_receipts (
  started_at   timestamptz NOT NULL,
  receipt_id   text NOT NULL,
  surface      text NOT NULL,
  session_id   text NOT NULL,
  member       text,
  tool         text NOT NULL,
  outcome      text NOT NULL,
  duration_ms  double precision NOT NULL,
  args_digest  text NOT NULL,
  args_keys    text[] NOT NULL,
  result_digest text,
  summary      text,
  event_id     text NOT NULL,
  event_hash   text NOT NULL,
  PRIMARY KEY (receipt_id, started_at)
);
SELECT create_hypertable('tool_call_receipts', by_range('started_at'), if_not_exists => TRUE);
```

### Subjects and telemetry

```ts
fabric.ledger.event.tool.call        // existing fabric.ledger.event.<kind> catalogue entry
OTEL_EXPORTER_OTLP_ENDPOINT          // metrics and traces to GreptimeDB, derived
```

## Requirements and acceptance

### CDP-161-01: Receipt hypertable migration

Additive opt-in migration; a retried receipt inserts one row.

- Given the same receipt inserted twice, When counted, Then there is one row
- Given Postgres without TimescaleDB, When migrated, Then the table is created plain and the fact is reported

```sql
INSERT INTO tool_call_receipts (...) VALUES (...) ON CONFLICT (receipt_id, started_at) DO NOTHING;
```

### CDP-161-02: Retention and compression policy (proposed)

Policies are written down and applied only by an operator.

- Given a fresh migration, When inspected, Then no drop policy exists

```sql
SELECT add_compression_policy('tool_call_receipts', INTERVAL '7 days');  -- operator step
```

### CDP-161-03: Actor transition hypertable

Statechart transitions append to their own hypertable.

- Given two transitions of one actor, When read by seq, Then order is preserved

```sql
CREATE TABLE IF NOT EXISTS actor_transitions (at timestamptz NOT NULL, actor_id text NOT NULL, seq bigint NOT NULL, machine text NOT NULL, event text NOT NULL, from_state jsonb, to_state jsonb, PRIMARY KEY (actor_id, seq, at));
SELECT create_hypertable('actor_transitions', by_range('at'), if_not_exists => TRUE);
```

### CDP-161-04: Fix unwired hypertable code

The loop clock DDL is defined but never applied and has no writer; wire it or delete it.

- Given the flag that names the clock is on, When a transition happens, Then a row exists or the flag no longer exists

```sql
-- loop_transitions, loop_transitions_phase_daily: apply or remove
```

### CDP-161-05: JetStream publish of receipts

Through the existing outbox, flag off; broker down never affects capture.

- Given NATS is off, When a receipt is stored, Then nothing is queued for publish

```ts
outbox.enqueue({ subject: "fabric.ledger.event.tool.call", id: receipt.receipt_id, body: receipt })
```

### CDP-161-06: OTLP metrics for capture

Counters for captured, duplicate, refused and dropped receipts.

- Given a dropped receipt, When metrics are read, Then the drop counter has increased

```ts
substrate.receipts.{captured,duplicate,refused,dropped}
```

## Dependencies

phase 156

## Operator-gated steps

- Apply the migration on the production database
- Choose compression and retention intervals
- Provision NATS and an OTLP collector

## Out of scope

- Converting current-state tables to hypertables
- Moving ledger authority off GreptimeDB

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
