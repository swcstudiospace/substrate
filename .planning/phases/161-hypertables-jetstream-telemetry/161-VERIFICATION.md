---
phase: 161-hypertables-jetstream-telemetry
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "6/6 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "3/6 (release b8ec845e)"
  gaps_closed:
    - "CDP-161-01: missing TimescaleDB is reported"
    - "CDP-161-04: the unwired loop clock is deleted"
    - "CDP-161-06: receipt counters exported"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Set SUBSTRATE_TOOL_RECEIPTS=on and restart so the receipt migration applies on the production database"
    expected: "tool_call_receipts exists as a hypertable; a retried receipt is one row; substrate.receipts.captured rises on /metrics"
    why_human: "Production migration and flag"
  - test: "Choose compression and retention intervals and apply them as operator"
    expected: "Policies exist only after the operator adds them"
    why_human: "Operator decision"
  - test: "Promote NATS from shadow and provision an OTLP collector (OTEL_EXPORTER_OTLP_ENDPOINT)"
    expected: "Receipt events publish on fabric.ledger.event.tool.call and the counters export over OTLP"
    why_human: "Infrastructure"
---

# Phase 161: Hypertables, JetStream and telemetry — Verification

**Goal:** append-only runtime records become hypertables; receipts are published on JetStream and telemetry exported fail-open.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless stated.

| ID | Status | Evidence |
|---|---|---|
| CDP-161-01 receipt hypertable migration | met (#665) | `dataplane/receipts-migration.ts` (step 74, opt-in), conversion at first insert and one row per receipt (`dataplane/receipts-store.ts`); without TimescaleDB the table stays plain and one line reports it. `receipts-store.test.ts` "without TimescaleDB the table stays plain, rows are still written and it is reported once" |
| CDP-161-02 retention and compression policy | met (on main) | no `add_*_policy` in packages or scripts; removal only through operator-role paths (`dataplane/features/ledger/chunks.ts`, `dataplane/features/lakehouse/expiry.ts`). No test asserts the absence; no runbook |
| CDP-161-03 actor transition hypertable | met (on main, as `dataplane_transitions`) | `dataplane/engine/migration.ts`, appended by every statechart move and ordered by version (`engine/pg-store.ts`); `engine/pg-store.test.ts`. No table named `actor_transitions` exists |
| CDP-161-04 unwired loop clock | met by deletion (#665) | writer, its test, DDL, `SUBSTRATE_LOOP_CLOCK` registry row and canary check removed; `loop-clock.test.ts` "loop clock flag" |
| CDP-161-05 JetStream publish of receipts | met with a design deviation (on main) | the G1 outbox announces every stored event, `tool.call` included, on `fabric.ledger.event.tool.call`; no outbox when NATS is off. Body is `{v,id,kind,ts}` keyed `evt:<event id>`, not the receipt keyed `receipt_id`. `event-outbox.test.ts`, `event-outbox.service.test.ts` |
| CDP-161-06 OTLP capture metrics | met (#665) | `substrate.receipts.{captured,duplicate,refused,dropped}` with a surface label (`packages/observability/src/instruments.ts`, `observe.ts`, `service.ts`), through the existing `/metrics` and OTLP registry. `receipts-store.test.ts` "captured, duplicate, dropped and refused receipts each raise their own counter" |

## Production at verification time

`dataplane_transitions` is a live hypertable; `tool_call_receipts` did not exist (tool receipts were off); NATS was in shadow with no `tool.call` rows in the outbox.
