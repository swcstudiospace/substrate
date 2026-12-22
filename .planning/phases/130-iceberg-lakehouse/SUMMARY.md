# Phase 130 — Lakehouse: Apache Iceberg over Cloudflare R2 (XFD-11…20) — SUMMARY

Implemented on `gsd/v119-p130-iceberg` (SWC-672 phase scope), stacked on `gsd/v119-p135-derived-planes`. The owner's answer of 2026-12-22 set the bound:
build it switched off. No account, bucket or cloud call exists; every flag defaults to off or unset, and live hookup waits for the accounts.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-11 (SWC-691) | `r2.ts`: `SUBSTRATE_R2_ENDPOINT` with its keys puts the archive bucket on R2 through the existing `S3Like` port. Unset, Bun's S3 environment applies as before. A bad endpoint or a missing key refuses boot by name; a failed call keeps only its error code | `r2.test.ts` (an R2-shaped HTTP server, sentinel keys), `ledger-period-archive-live.test.ts` unchanged |
| XFD-12 (SWC-692) | ADR 0026 picks R2 Data Catalog behind the open REST protocol. `infra/iceberg-twin` runs the Apache reference catalog, an S3 bucket, ClickHouse and Databend on loopback. `iceberg-lakehouse.ts health` asks both | `iceberg-lakehouse.twin.test.ts` (skips when unset), `planes/iceberg.test.ts` |
| XFD-13 (SWC-693) | `write-period DAY`: a re-verified period becomes one snapshot of `ledger_periods` (chain head, count, blob SHA-256) and one of `ledger_events` (hash chain, no content). Repeats are no-ops | `iceberg-lakehouse.test.ts`, twin |
| XFD-14 (SWC-694) | `schemaDiffProblem` against `fixtures/iceberg-schemas.json`; the writer applies it to the live table too | `planes/iceberg-schema.test.ts` |
| XFD-15 (SWC-695) | `maintain --dry-run` lists expiring snapshots, compactions and unreferenced objects and changes nothing; `--apply` needs `enforce` and never deletes an object. `substrate-iceberg-maintain.service` and `.timer` are staged and only ever dry-run | `planes/iceberg.test.ts`, `scripts/doctor-units.test.ts`, twin |
| XFD-16 (SWC-696) | `chain-parity DAY`: the `wh_v_ledger_chain` SQL (now one function) over `wh_events` and over `ledger_events` in Databend, with row counts and hashes | twin (match, and an edited hash found) |
| XFD-17 (SWC-697) | `export-recall DAY` and `attribution DAY`: recall telemetry in Iceberg, read by ClickHouse through the same read-only guard | `iceberg-lakehouse.test.ts` (nine DDL/DML forms refused unsent), twin (same aggregates as the live table; the server refuses too) |
| XFD-18 (SWC-698) | On R2 the TTL gate also needs an active bucket lock rule that holds the manifest and the events blob; unreadable rules refuse. A bucket not on R2 is gated as before | `r2.test.ts` |
| XFD-19 (SWC-699) | `SUBSTRATE_R2_BUDGET_ALERT=on`: an `r2` row in `fabric_status` with class A and B counts, the free allowance and `degraded` from 80 percent. Report only | `r2.test.ts` (sentinel keys, bucket and account) |
| XFD-20 (SWC-700) | `drill`: the manifest index is rebuilt from the catalog, every period verifies from the bucket, and the Iceberg events match, timed | `iceberg-lakehouse.test.ts`, twin, `docs/iceberg-restore-drill-timings.md` (twin, 10 made-up days) |

XFD-68's table port is live too (`ledgerPeriodsPort`): anchored hours go in as `hour` rows. No command runs it yet.

## Decisions to know

- **Our own Avro and Parquet code** (`planes/iceberg-format.ts`), because no dependency may be added. It covers what these tables need and refuses the rest by name.
  The reference catalog, ClickHouse and Databend all accept the result.
- **`ledger_events` is an addition.** The chain view checks events, so XFD-16 cannot be met from `ledger_periods` alone.
- **Managed compaction in R2 Data Catalog must stay off** for these tables: our reader reads only our files.
- **Counters are per process.** The server's row does not include the operator commands' calls. It is a floor, not a bill.
- **ADR 0024 retires the ClickHouse plane.** XFD-17 was in scope, so it is built; it goes when that plane goes.
- **ADR 0025 is taken** by the phase 134 branch, so this one is 0026.

## Parked (do not build here)

| Item | Why parked |
| --- | --- |
| XFD-11, XFD-12, XFD-18 against real R2, R2 Data Catalog and the lock API | Needs the owner's Cloudflare account, bucket and tokens |
| XFD-13 altering a live table for a new nullable column | No column to add yet; the writer refuses a mismatch instead |
| XFD-68 command that writes anchored hours | Outside this phase; the port and its test are here |

## Proof commands (this branch)

- `bunx tsc --noEmit`, `bun run lint`, `bun test`, `bun run check:phase-close`
- `bun test scripts/xfd-milestone-audit.test.ts` and `bun scripts/config-reference.ts --check`
- The twin: [the runbook](../../../docs/runbooks/iceberg-lakehouse.md), "Twin"
