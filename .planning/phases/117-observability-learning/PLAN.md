# Phase 117 PLAN — Observability and self-learning evaluation

## Scope

| Item | Deliverable | Flag | Module |
|---|---|---|---|
| MF27 | Memory health scorecard per bank, Databend view, dashboard panel | `SUBSTRATE_MEMORY_HEALTH` | `memory-health.ts`, `scripts/databend-sync.ts`, `scripts/dashboards.ts` |
| MF28 | Nightly canary golden-set parity, one `fabric.alert.recall` per regressing run | `SUBSTRATE_CANARY_GOLDEN` | `canary-golden.ts` |
| MF29 | EWMA z-score anomaly detection, `fabric.alert.anomaly`, `errorBurnRate` | `SUBSTRATE_ANOMALY_DETECT` | `anomaly-ewma.ts`, `packages/observability/src/error-burn.ts` |
| MF30 | Lessons loop with provenance, MF24 admission, MF11 supersession | `SUBSTRATE_LESSONS` | `lessons.ts`, `memory-write.ts` (hint) |

## Steps

1. Lanes 117A (MF27, MF28), 117B (MF29), 117C (MF30) on the `origin/main` tip, each in its own files; shared files edited only inside `phase-117a`, `phase-117b`, `phase-117c` markers.
2. Lane work committed as a checkpoint. Integrator ran typecheck and lint.
3. Databend pins moved for the new view (32 views, 61 schema statements, 34 warehouse fetch calls). The explicit expected view list in `planes/databend.test.ts` gained the new row.
4. Config reference regenerated. Dashboards `--check` up to date. No migration, so the digest is unchanged.

## Verification

- `bunx tsc --noEmit`: clean.
- `bunx biome lint .`: no errors.
- Phase 117 suites (memory-health, canary-golden, anomaly-ewma, lessons, error-burn, memory-write, flag-registry, config, databend, databend-sync, warehouse, dashboards, migrate-contract, config-reference, policy): 524 pass, then the Databend expected-list fix and the config reference regeneration pass.
- Full suite on a fresh Postgres: 15941 pass, 4 fail. The four are the host-specific `systemd-analyze` checks (`scripts/sandbox-dropins.test.ts`), which also fail on untouched `main` on this host.

## Not verified live

- Timescale aggregate for MF29 (not created).
- Hindsight `lessons` bank writes (subject namespace only).
- Nightly timer and live alert delivery for MF28 and MF29 (no boot wiring).
- Greptime metrics for MF27.

## Rollback

Flags off restores phase 116 behavior exactly. No migration.
