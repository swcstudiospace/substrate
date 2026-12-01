# GSPL Final Report — Phases 1–8

| | |
| --- | --- |
| Program | GSPL loop event model, branch `feat/gspl-loop-event-model` |
| Scope | Phases 1–7 committed on this branch; Phase 8 is this report plus `docs/runbooks/loop-rollback.md` (uncommitted docs, no code) |
| Method | Every claim below cites a commit hash, a file, or a test count from the commit body. Anything not observed is stated as not done. |

## Phase results (GSD terms)

| Phase | Commit | What landed (commit evidence) | Modules | Test evidence |
| --- | --- | --- | --- | --- |
| 1 — event model | `f4bd26ff` | loop.transition schema, single ingest, idempotent ordering; `docs/event-vocabulary.md` +25 lines | `loop-event.ts`, `event-buffer.ts`, `event.ts` | 106 tests green (commit body); 3 test files: `event-buffer.test.ts`, `event.test.ts`, `loop-event.test.ts` |
| 2 — graph frontier + MCP queries | `f88d89b2` | projection, frontier/blocked-by/health, drift; MCP wiring in `mcp.ts` | `loop-graph.ts`, `loop-graph-query.ts`, `packages/graph/src/frontier.ts` | 26 tests green (commit body); 3 test files |
| 3 — clock, firehose, board | `df20e429` | Timescale hypertable + aggregates (`loop-clock.ts`), Greptime correlation-id ingest (`loop-firehose.ts`), API-only board (`loop-board.ts`); commit body notes: span/log ingest unsupported (see Open items) | 3 modules + `docs/dashboards.md` | 32 tests green (commit body); 3 test files |
| 4 — hot state + truth | `250c74ef` | frontier cache, gate/presence TTL keys, hint-with-age truth discipline, steering revalidation | `loop-hotstate.ts`, `loop-truth.ts` | 19 tests green (commit body); 2 test files |
| 5 — devnet anchors + reset discipline | `dae384e0` | gate batches, prove-in/out, ship citation, re-anchor runbook, anchor economics | `loop-notary.ts`, `loop-anchor-verify.ts`, `loop-anchor-economics.ts`, `docs/runbooks/loop-reanchor.md` | Tests green (commit body, no count given); 3 test files |
| 6 — recall + write-back + eval | `c2df2746` | recall packs, ship-checklist write-back via shared redact, pre-registered blinded eval | `loop-recall.ts`, `loop-writeback.ts`, `packages/corpus/src/eval-loop.ts` | 18 tests green (commit body); 3 test files |
| 7 — control (admission, stuck, replay) | `67a2bfd5` | record-only degradation, stuck/SLA escalation packs, replay reconstruction with diffs | `loop-admission.ts`, `loop-stuck.ts`, `loop-replay.ts` | 34 tests green (commit body); 3 test files |
| 8 — exit (this unit) | — | rollback runbook + this final report | 0 modules (docs only, no code) | No verification run claimed — orchestrator verifies |

Totals on this branch through Phase 7: 16 `loop-*.ts` modules with 16
matching `*.test.ts` files, plus `event-buffer`, `event-bus`, `frontier`,
`eval-loop`, and `devnet-reset` support.

## Role-assignment scorecard (per store, per ADR 0004)

| Store (ADR 0004 role) | Measurable GSPL work |
| --- | --- |
| GreptimeDB — authoritative append-only ledger | Phases 1/5: transition events and anchor rows are ledger notes; Phase 3 metric records (`recordMetricSamples`) ingested under correlation id; Phase 7 replay diffs read from the ledger only |
| TimescaleDB — plain-Postgres coordination index | Phase 3: `loop_transitions` hypertable DDL + pure `aggregateClock` (nearest-rank percentiles); historical rows remain queryable after rollback |
| DragonflyDB — cache only | Phase 4: frontier cache, gate/presence TTL keys, hint-with-age serving; cold cache after rollback is expected, never a fault |
| Hindsight — derived memory | Phase 6: recall packs and redacted write-back (index row is the record, documents rebuildable) |
| LightRAG — derived docs graph | Phase 6 blinded eval (`eval-loop.ts`, seeded/offline) is the measurable docs-side artifact; no LightRAG deployment by this program |
| Solana devnet — memo evidence only | Phase 5: gate batches, prove-in/out, ship citations, reset discipline (`devnet-reset.ts`, `loop-reanchor.md`); remotes health: loop `ok`-class evidence per fabric baseline (below) |

## Coverage

- Loop coverage numbers live in `docs/loop-coverage-baseline.json`
  (sibling Phase 8 unit U1, captured 2026-12-01; ratchet-only, re-run
  with `bun scripts/loop-coverage-check.ts`). At capture: all 17
  loop modules at 100% function coverage except
  `loop-graph-query.ts` (95.45% funcs, 84.81% lines);
  `loop-anchor-verify.ts` 96.77% lines, `loop-hotstate.ts` 94.12%
  lines, `loop-truth.ts` 98.0% lines, `loop-graph.ts` 98.5% lines,
  everything else 100% funcs and 100% lines.
- The committed fabric baseline is `docs/fabric-coverage-baseline.json`
  (captured 2026-11-30 by `phase-99-wave-1`): ok 2, degraded 1,
  unavailable 4, unconfigured 1 — including `dragonfly: unavailable`,
  `greptime: unavailable` (cold-boot write verdict unread), `tei:

- The canary receipt contract is `scripts/gspl-canary.ts` (sibling
  Phase 8 unit U2; schedule and stance in `docs/gspl-canary.md`): one
  JSON receipt on stdout every run —
  `{ steps: [{ name, ok, durationMs }], stores: { hindsight, lightrag,
  timescale, greptime, dragonfly, devnet }, verdict: green|red,
  failedStore }`, exit 0 green / 1 red. The devnet leg is
  skipped-with-reason unless `SUBSTRATE_DEVNET=1`.
- No canary outcome is claimed in this report: the script was not run
  here (orchestrator verifies), and no nightly timer is installed —
  `docs/gspl-canary.md` states the schedule is documented-only until
  ops installs the timer. Until a receipt is filed, canary status is
  **unknown**, not green.

## Open items by name (honest gaps)

- **Live devnet anchor** — not done. A live end-to-end anchor cycle
  against a live devnet cluster (emit → batch → sign → read back) has
  not been run in this program; Phase 5's reset discipline and economics
  are implemented and tested, but no live memo has been observed.
- **Timescale live writes** — not done. `loop_transitions` DDL and
  `aggregateClock` are implemented (Phase 3, 32 tests green), but no
  live write against a production Timescale has been proven; the
  fabric baseline lists `timescaledb-index` as `ok` from an earlier
  capture, not from a GSPL write.
- **Greptime span/log unsupported** — known and recorded. Phase 3 maps
  spans and logs under correlation id but the Greptime client only
  exposes `recordMetricSamples`; span/log records are counted as
  unsupported rather than forced into `agent_events`. Closing this
  needs a client ingest method, not a mapper change.
- **Nightly timer enablement** — not done. No nightly backup/canary
  timer for the loop has been enabled; enabling is an operator action.
- **Greptile trial** — not done. No Greptile trial run is recorded in
  this program; repository history references Greptile reviews on
  earlier PRs (e.g. phase 71 PRs), but none covers the loop branch.

## What was not done

- No feature flags: loop modules have no `SUBSTRATE_LOOP_*` switch;
  disabling is by ceasing emission/consumption plus the record-only
  admission fallback (`docs/runbooks/loop-rollback.md`).
- No live writes or live anchors for GSPL yet — each is an
  operator-gated step; the canary receipt contract exists but no
  outcome is claimed in this report (see Canary results above).
- No code changes in Phase 8: `loop-rollback.md` and this report are
  docs only.
