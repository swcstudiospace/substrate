# Phase 133 — Observability: OpenTelemetry and Apache Superset (XFD-41…50) — SUMMARY

Implemented on `gsd/v119-p133-observability` (SWC-721…SWC-727; XFD-48, 49 and 50 have no Linear issue), on top of phase 132. Owner's decision: build it switched off, provision nothing. Nothing is deployed. With no OTLP endpoint and `SUBSTRATE_SUPERSET` off, no plane span or gauge exists and nothing is sent to Superset.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-41 (SWC-721) | One client span per plane call: plane, op class, outcome. Covers the gated planes, and NATS, Qdrant, Redpanda, ClickHouse and Superset. A child of the request that made it (`observability/plane-telemetry.ts`) | `plane-telemetry.test.ts`: span shape and the encoded bytes; `superset/routes.test.ts`: through the running server |
| XFD-42 (SWC-722) | Gauges `substrate.plane.breaker_state`, `substrate.plane.sync_lag_seconds`, `substrate.fabric.outbox.depth`, read before each export and on `/metrics`. Lag is phase 132's rows | `plane-telemetry.test.ts`: metric shape, 5,000 unknown names stay out of the label |
| XFD-43 (SWC-723) | `TRACE_ID_MIGRATION` on the Timescale mirror of `agent_events`: one nullable column. The writer works with and without it | `timescale-ledger.pg.test.ts`: before, up twice, down, on a scratch Postgres |
| XFD-44 (SWC-724) | `infra/superset`: compose record, image by digest, settings, reader grants, bootstrap. `planes/superset.ts`, `SUBSTRATE_SUPERSET` | `scripts/superset-assets.test.ts`, `bun run smoke:superset`; review checklist in the runbook |
| XFD-45 (SWC-725) | Eleven datasets over `wh_v_*` views | `scripts/superset-assets.test.ts`: names, columns and metrics against `buildSchemaSql` |
| XFD-46 (SWC-726) | Three dashboards and nine charts; `bun run dashboards:diff` lists drift and imports nothing | The same file, over a fake Superset: seven kinds of drift, only the sign-in is posted |
| XFD-47 (SWC-727) | Two viewer roles and a service role (`superset/roles.ts`, `roles.json`, `reader-grants.sql`) | `superset/roles.test.ts`: role matrix, deny cases, the three files agree |
| XFD-48 | `POST /superset/alert` publishes one `fabric.alert.superset` with numbers only | `superset/alert-bridge.test.ts`: webhook to publish over a fake port, retries included |
| XFD-49 | `GET /superset/view`: the API's bearer, a five-minute guest token in the caller's name, a polite status line | `superset/routes.test.ts`; accessibility record in the runbook |
| XFD-50 | The query smoke runs in `bun test`, so in `verify`; `SUBSTRATE_TEST_SUPERSET` is on the skip list | `scripts/superset-smoke.test.ts`: both ways |

The runbook is `docs/runbooks/superset-twin.md`.

## Checked against a real twin

Run by hand on scratch containers (Superset 6.1.0, Databend, Postgres 17), then removed. The warehouse was built from the sync DDL and given a few rows.

- The warehouse user read the granted views. Databend refused it `wh_events`, `wh_v_steering`, an insert, a create and a drop.
- The bootstrap imported every asset and ran again over itself without error. The smoke passed, and the diff found no drift.
- As `substrate_aggregate` and as a guest: aggregate views answered 200, `wh_v_graph_progress` 403. Anonymous was 401.
- The embedded page opened two dashboards in headless Chromium, and their six chart queries answered 200.

This found one fault, now fixed: `wh_v_memory_health` reads `wh_v_contradictions`, which has a row per memory, so a grant on it would have needed a grant on that. It has no dataset.

## Parked (do not build here)

| Item | Why parked |
| --- | --- |
| XFD-42 dead-letter depth | The dead-letter subjects arrive with phase 129. The depth gauge counts `fabric_outbox`, which is on this base |
| XFD-44 live twin | Needs the owner's go-ahead, a warehouse user and the secrets |
| XFD-46 import mode | The dry run is the only mode. Importing is the bootstrap, run by an operator on the twin |
| XFD-48 live alerts | Superset sends webhooks with no auth header, so a proxy must add the bearer; its alert worker needs Celery and Redis. Neither is in the record |
| XFD-49 browser sign-in | The page needs the API's bearer, which a browser does not send by itself |

## For the merge

- Phase 129 adds a subject registry (`fabric/subjects.ts`). `fabric.alert.superset` must be added to it. Phase 129 also edits `planes/nats.ts`, where this phase added an observer.
- The alert bridge publishes straight to NATS. If alerts must survive a broker outage longer than Superset's retries, they should go through the outbox once 129 is in.
- The mirror's production writer is not in this repository. Run the expand statement before pointing a writer of this release at it, or after; both work.

## Proof commands (this branch)

- `bunx tsc --noEmit`, `bun test`, `bun run lint`, `bun run check:phase-close`
- `SUBSTRATE_TEST_PG_URL=… bun test timescale-ledger.pg` (skips without a database)
- `bun scripts/config-reference.ts --check`, `bun scripts/xfd-milestone-audit.ts --check`, `bun run check:dedupe-keys`
