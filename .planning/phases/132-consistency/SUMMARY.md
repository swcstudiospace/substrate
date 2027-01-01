# Phase 132 — Cross-resource consistency and reconciliation (XFD-31…40) — SUMMARY

Implemented on `gsd/v119-p132-consistency` (SWC-711…SWC-720). Everything is report-only or off by default. The one write is an operator's `backfill --apply`.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-31 (SWC-711) | `bun run check:resources verify`: one UTC day's event hashes in Greptime, Timescale, Databend and Iceberg, a verdict per store, counts and hashes only (`fabric/manifest.ts`) | `fabric/manifest.test.ts`: one injected mismatch per store |
| XFD-32 (SWC-712) | `lag` rows in `fabric_status`, one per configured derived plane against its own budget (`fabric/lag.ts`); output unchanged with every plane off | `fabric/lag.test.ts`: ok, stale, unknown, skewed |
| XFD-33 (SWC-713) | `scripts/dedupe-key-scan.ts`: resolves every publish call with the type checker and names a site without a key by file and line | `scripts/dedupe-key-scan.test.ts`: six planted violations; the tree passes |
| XFD-34 (SWC-714) | The daily cross-layer reconcile prints a row per plane (count, dead letters, oldest lag). A plane it could not read is an event and exit 1 (`fabric/reconcile-rows.ts`) | `fabric/reconcile-rows.test.ts`: report shape over fake planes |
| XFD-35 (SWC-715) | `check:resources parity`: a repeatable sample of ids against Qdrant, LightRAG and Anda, drift events by id (`fabric/presence.ts`) | `fabric/presence.test.ts`: a drifted fake |
| XFD-36 (SWC-716) | `check:resources triple`: heads and counts of three legs; the diverging leg is named, the ledger included | `fabric/manifest.test.ts`, `cross-resource-run.test.ts`: the single command, agreement and disagreement |
| XFD-37 (SWC-717) | `fabric/clock-skew.ts`: a source clock more than 30 s off, or a stamp from the future, is `degraded-skew`. Used by the lag rows, the reconcile rows, the manifests and the plane clocks | `fabric/clock-skew.test.ts` |
| XFD-38 (SWC-718) | `check:resources forget --id`: every derived plane must answer "absent"; survivors are listed by id; a plane that cannot answer is never confirmed | `fabric/presence.test.ts`: fake planes and the real Qdrant client |
| XFD-39 (SWC-719) | `check:resources backfill`: bounded, dry run by default, cursor saved after each write, content hash checked before it. Databend and Qdrant | `fabric/backfill.test.ts`, `cross-resource-run.test.ts`: killed between write and cursor, resumed, no hash twice |
| XFD-40 (SWC-720) | `consistency` rows on `GET /slo`: budget remaining and burn per data class, beside the plane's availability; never folded into `breached` | `consistency-slo.test.ts`, `fabric/consistency-tally.test.ts` |

New flag: `SUBSTRATE_CONSISTENCY_EVENTS` (default off) appends the findings to the ledger. No new event kind: a finding is a `warning` with `payload.action` `consistency.finding`.

## Parked (do not build here)

| Item | Why parked |
| --- | --- |
| XFD-31 and XFD-36 Iceberg leg | No Iceberg plane exists (phase 130). `readManifests` takes its reader; until then the leg is `off` and `triple` is `partial` at best |
| XFD-35 and XFD-38 Anda leg | The pinned Nexus has no read by entry id (MF16, owner-held). It answers `unsupported`, so a forget with Anda configured stays `incomplete` |
| XFD-39 ClickHouse and Iceberg legs | ClickHouse's only source is the Redpanda topic, and the plane port cannot seek one; Iceberg has no plane. The engine is proven for all four |

## Checked against real stores

Run once by hand on scratch containers (Postgres, Greptime v1.1.4, Databend, Qdrant v1.16.0, ClickHouse 25.8), then removed: 1,300 ledger events, 20 of them mirrored. `verify` and `triple` named Databend; a dry run listed 1,280 missing rows; two applies with a stop between them wrote 1,280; `verify` then matched all 1,290 rows of the day. It found two faults that the fakes had not, both fixed: the chain view flags every sessionless event as broken, and the ClickHouse guard refuses the word `system`.

## Found, not changed here

- A forget leaves the entry's Qdrant point and its `wh_memory` row in place. XFD-38 reports them; deleting them is a change to the forget path.
- The live Redpanda port cuts a poll to its batch size after the proxy has moved past the whole response, so records beyond the batch can be skipped.

## Proof commands (this branch)

- `bunx tsc --noEmit`, `bun test`, `bun run lint`, `bun run check:phase-close`
- `SUBSTRATE_TEST_PG_URL=… bun test consistency-live.pg` (skips without a database)
- `bun scripts/config-reference.ts --check`, `bun scripts/xfd-milestone-audit.ts --check`, `bun run check:dedupe-keys`
