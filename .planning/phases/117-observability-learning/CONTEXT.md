# Phase 117 CONTEXT — v1.17 Observability and self-learning evaluation

- **Status:** Code and tests complete as library modules behind flags. **Not wired** into the service composition root or the live planes; see Open items.
- **Milestone:** v1.17 — Memory fabric intelligence. This phase delivers **MF27, MF28, MF29 and MF30**.
- **Branch:** `gsd/v117-p117-observability-learning`, from `origin/main` `1b4313fd` (phases 112 through 116 merged).
- **Worktree:** `/root/src/worktrees/as-v117-p117`
- **Source of truth:** `local://V117-CATALOG.md` §"Phase 117"
- **Plan:** `.planning/phases/117-observability-learning/PLAN.md`

## Flags (all off by default)

| Flag | Item | Kind | Effect when on |
|---|---|---|---|
| `SUBSTRATE_MEMORY_HEALTH` | MF27 | toggle | The scorecard reads its inputs through a port. Off reads nothing and reports `disabled`. |
| `SUBSTRATE_CANARY_GOLDEN` | MF28 | mode off/on | A canary run compares golden rows across planes and publishes one `fabric.alert.recall` per run with at least one regression. |
| `SUBSTRATE_ANOMALY_DETECT` | MF29 | toggle | The anomaly scan reads series and publishes `fabric.alert.anomaly` for each fired series. |
| `SUBSTRATE_LESSONS` | MF30 | mode off/shadow/enforce | Off reads and writes nothing. Shadow distills and decides, and writes nothing. Enforce writes. |

## What each item delivers

- **MF27 scorecard.** Pure `scoreBank` over plain inputs. A zero denominator gives `null` for that rate, and an empty bank gives `state: no-data`, never zero. Databend view `wh_v_memory_health`, and a dashboard text panel.
- **MF28 canary.** `compareCanary` counts a regression per (golden row, plane) pair whose expected ids are absent from the top K. A plane failure is unavailable, not a regression. `runCanary` publishes one alert per run through the MF1 NATS publish path.
- **MF29 anomaly.** EWMA mean and variance per source and metric, warm-up of 20 samples, alert at |z| >= 4, hysteresis re-arm below 2. A sustained spike alerts once. `errorBurnRate` is added to the observability package.
- **MF30 lessons.** `distillLessons` turns session outcomes into candidates. `writeLesson` refuses a candidate without provenance (`provenance-missing`), scores it through MF24, and supersedes a contradicting active lesson instead of duplicating it. The governance gate gets an opt-in `supersedingSubjects` hint, which is unset for every other caller.

## Open items (must be closed before these count as end-to-end)

- **Wiring.** None of the four is called from `service.ts` or a boot path. There is no live port adapter for Hindsight, LightRAG, Anda (MF27, MF28), or for the Timescale aggregate `fabric_source_metrics_5m` (MF29). No timer is started (MF28 `startCanaryTimer`).
- **MF27 Greptime metrics** are not implemented. Only the Databend view and a text panel exist. Its `hit_rate`, `utility` and `write_rejection_rate` are NULL in the warehouse, because the warehouse has no per-bank feedback or admission source. `staleness_days` uses `now()` at query time, so the view is not reproducible across time; `scoreBank` is reproducible because its clock is an input.
- **MF29 aggregate** `fabric_source_metrics_5m` is named in code and not created. No migration was added in this phase.
- **MF29 publish** failures are counted and not retried. The message id is stable, so a future retry can dedupe.
- **MF30 storage.** `experience` is not in `MEMORY_KINDS`. Lessons are stored as kind `fact` with the text prefix `experience:` and the sorted source ids, because no tag field exists. The Hindsight `lessons` bank is expressed as the subject namespace `lessons:<lane>:<outcome>` and is not wired to the Hindsight bank.
- **MF30 contradiction scope.** A new `done` lesson for a lane supersedes the previous `done` lesson for that lane (MF11 same-subject rule). This is per (lane, outcome), not per topic. Owner confirmation is needed if a per-topic key is wanted.
- **MF30 F19 tally** is not read live: the Nexus port has no exact read, so `distillLessons` takes a tally snapshot and records only `tally_ref`.
- **Greptile** is unavailable; the gate is Muse Review.

## Rollback

No migration. Every flag defaults off, and no code path is reached while the flags are off. The `governMemoryWrite` `supersedingSubjects` hint is unset for every caller except `writeLesson`.
