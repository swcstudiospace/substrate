# Phase 135 — Derived planes promotion and devnet ledger events (XFD-61…70) — SUMMARY

Implemented on `gsd/v119-p135-derived-planes` (SWC-677 phase scope), from `origin/main` at `d5d90201`. Everything is default-off or
report-only. Nothing was sent to any chain, deployed, installed or provisioned.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-61 | A recall event goes producer, Redpanda, sink, ClickHouse and back through the attribution query, against real brokers. That run exposed five defects in the live Redpanda adapter that the fakes hid, fixed in `planes/redpanda.ts`: consumer calls were refused with 415 (wrong media type); a produce refused inside a 200 reply read as published; a batch whose handler failed was skipped, not redelivered; records past the poll size were lost; a consumer the proxy forgot failed every later poll | `clickhouse-twin.test.ts` (XFD-61), `planes/redpanda.test.ts`, `planes/redpanda.twin.test.ts` |
| XFD-62 | One create, upsert, search and refusal contract runs on the fake and on a live Qdrant. The fake now refuses a wrong dimension on upsert and search, as the server does | `planes/qdrant.twin.test.ts` |
| XFD-63 | `redpanda-topics.ts` declares the `fabric-*` topics, retention and lag limits; `scripts/redpanda-topics.ts --dry-run` diffs them against a broker with GET requests only and prints the `rpk` lines. There is no apply | `redpanda-topics.test.ts` |
| XFD-64 | `clickhouse-migrations.ts` holds up/down pairs with a rule check (an expand only adds); the runbook carries the statements | `clickhouse-twin.test.ts` (XFD-64: `SHOW CREATE TABLE` byte-identical, guard checked at each step) |
| XFD-65 | With `SUBSTRATE_DATAPLANE_ROUTER=on`, `memory_search` skips a derived store whose state is unavailable, unconfigured or unknown and names it in `skipped_stores`; the index always answers. An answer that missed a store for an outage enters no cache | `dataplane-router.test.ts` (all-down case), `anda/recall-compose.test.ts`, `anda-wiring.service.test.ts` |
| XFD-66 | The anchor job publishes one `fabric.ledger.anchor.sent` or `.failed` per hour with hour, root, count and signature only. NATS off: nothing is opened and the run is unchanged. A bus failure never changes an anchor result | `anchor.test.ts` (XFD-66) |
| XFD-67 | `fabric_status` has an `anchor` row with the gap in hours; that read publishes `fabric.alert.anchor.gap` once per gap, counts only. `anchor-gap-plan-run.ts` prints the backfill plan and imports nothing that can send | `loop-anchor-economics.test.ts`, `reanchor-plan.test.ts`, `anchor-gap.service.test.ts`, `anchor-gap-plan-run.test.ts` |
| XFD-68 (rows only) | `planes/iceberg-ledger-periods.ts` joins periods with anchors into rows with signature, `cluster=devnet` and verdict, behind the devnet URL guard. `SUBSTRATE_ICEBERG` accepts only `off` | `planes/iceberg-ledger-periods.test.ts`, `planes/plane-settings.test.ts` |
| XFD-69 | A decision ledgered on devnet is read back once; `fabric.anda.decision.ledgered` follows only when the memo and signer match, else `.failed` with a closed reason. No path sends twice | `anda/decision-events.test.ts`, `anda/wiring.test.ts` |
| XFD-70 | The v1.18 audit has a phase 135 addendum. It carries NF21 as open: XFD-61 proves the telemetry path (NF22), and NF21's verdict joiner and replay runner are still unbuilt | `.planning/milestones/v1.18-MILESTONE-AUDIT.md` |

## Decisions to know

- **Failure dedupe key.** XFD-66 says the key is the hour root. `sent` uses it bare; `failed` uses `failed:` and the root. With one key for
  both, an hour that failed and anchored on the next tick could have its `sent` dropped as a repeat.
- **No outbox.** The new events go straight to the NATS plane (the anchor job has no outbox). An envelope the broker did not take is lost;
  the ledger rows are the record. Phase 129's backbone (unmerged) supplies the stream configuration and consumers; nothing here needs its code.
- **Redpanda replays on restart.** The HTTP Proxy (v25.2.1) starts a new consumer at the oldest record and ignores the committed offset. The
  sink absorbs repeats. Avoiding the replay needs a Kafka client, a dependency decision v1.18 already left open.
- **Qdrant batches are not atomic.** A batch with one bad vector is refused, yet its good points may be stored; the retry overwrites them.

## Parked (do not build here)

| Item | Why parked |
| --- | --- |
| XFD-68 Iceberg write and twin read-back query | Needs the phase 130 catalog and table, which wait on the owner's R2 answer; only the rows are proven, over fixtures |
| XFD-66 host record of the first anchored hour after restore | Operator step: the anchor timer is not restored here, and no transaction was sent |
| XFD-67 plan output for the real gap | Operator step: the runner reads the production ledger; the test uses the gap recorded on 2026-12-21 |

## Proof commands (this branch)

- `bunx tsc --noEmit`, `bun test`, `bun run lint`, `bun run check:phase-close`
- `bun test scripts/xfd-milestone-audit.test.ts` and `bun scripts/config-reference.ts --check`
- Live twins, scratch containers only: `SUBSTRATE_TEST_QDRANT_URL=… SUBSTRATE_TEST_CLICKHOUSE_URL=… SUBSTRATE_TEST_REDPANDA_PROXY_URL=… bun test packages/mcp-server/src/clickhouse-twin.test.ts packages/mcp-server/src/planes/`

## Results on the Forge server (2026-12-22)

- One full `bun run verify` with scratch Postgres, Qdrant, ClickHouse and Redpanda: 17118 pass, 37 skip, 41 fail. Verify stops at the suite, so its
  Python and later steps did not run.
- 40 of the 41 are `infra/vps/deploy-release.test.ts`; the same 40 fail on an untouched `origin/main` worktree on this host. The other was a missing
  `.env.example` line, now added; its test file passes.
- The suite was not run again after the last edits (`planes/redpanda.ts` commit and null-record handling, `.env.example`). The tests of those files,
  `tsc`, lint, phase-close and the audit test pass on the final tree.
