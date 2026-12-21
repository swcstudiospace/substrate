# J-wave — Substrate 40 Phase 6 joint items: .planning record

Landed 2026-12-20/21 by the orchestrated `/gsd-poteto` run, continuing `PHASE456-RECORD.md` in this directory. The joint items were built as designed in that record: **Substrate measures and advises; the Core runner halts and acts.** Anything Core must trust is a reserved, service-written ledger note Core cannot forge. Every feature ships dark behind a default-off env flag, no migration, one PR per feature.

Merge discipline: Substrate merges on CI job `Typecheck, lint, tests and repo locks` green, on the owner's confirmed ruling (HITL 2026-12-20: keep merging on green CI, skip Muse review; no 5/5 claimed anywhere below except where the check itself passed). Core (gsd-pstack) merges on green `foundation`; its `Ultrathink Muse Review` required check was temporarily removed for the merge window on the same ruling and restored on 2026-12-21 (verified: `foundation` + `Ultrathink Muse Review`, strict off). Tracking was Linear-only in this wave: the Notion workspace was suspended (payment failed), so no Notion rows exist for J items; Linear issues were updated per PR.

## Substrate side (swcstudiospace/substrate)

| Item | Linear | PR | Merge | Flag(s), default off |
| --- | --- | --- | --- | --- |
| J1 loop health (F10+F25+F40) | SPE-51538, SPE-51543, SPE-51558 | #430 | `017400d1` | `SUBSTRATE_LOOP_HEALTH`, `_MAX_ITERATIONS`, `_CHURN_LIMIT`, `_STALL_S` |
| J2 loop budget (F35) | SPE-51553 | #431 | `38e16e7d` | `SUBSTRATE_LOOP_BUDGET` |
| J3 loop replay (F29) | SPE-51547 | #432 | (squash) | `SUBSTRATE_LOOP_REPLAY` |
| J4 verdict graph (F26) | SPE-51544 | #433 | (squash) | `SUBSTRATE_VERDICTS` |
| J5 gate precedent (F30) | SPE-51548 | #434 | (squash) | `SUBSTRATE_GATE_PRECEDENT` |
| J6 diff-risk memory (F33) | SPE-51551 | #435 | `5cbf0ea1` | `SUBSTRATE_DIFF_RISK` |
| J7 failure-mode library (F32) | SPE-51550 | #436 | `b4cbd277` | `SUBSTRATE_FAILURE_MODES` |
| J8 phase entry (F31) | SPE-51549 | #438 | `b6e956fe` | `SUBSTRATE_PHASE_ENTRY` |
| J9 cross-loop dependencies (F28) | SPE-51546 | #437 | `13fa5c39` | `SUBSTRATE_LOOP_DEPENDENCIES` (off\|shadow\|enforce) |
| J10 programme graph (F27) | SPE-51545 | #439 | `f0464960` | `SUBSTRATE_PROGRAMME_GRAPH` |
| J11 subgraph library (F38) | SPE-51556 | #440 | `608f7fe4` | `SUBSTRATE_SUBGRAPH_LIBRARY` |

Per-feature limits are stated in each PR body and its `docs/<feature>.md`: paged ledger reads refuse rather than judge on a prefix (2,500 events); folds are re-checked defensively so forged or racing notes cannot corrupt state; repository scope filters every trace, list and frontier; J1 spend counts only events carrying usage; J3 replays transitions only; J4 has no auto-detection; J5 binds only exact-shape, unanimous, recent rulings and never answers for a human; J11 publishes only converged graphs and only the source prefix is rewritten on instantiate.

**PR #440 merge note.** The Muse review workflow entered a non-converging fix loop on this PR: 10 pushed fix commits (`muse-code-review[bot]`, "address muse review findings") over ~65 minutes, each push cancelling the in-flight CI and Muse runs (concurrency cancel-in-progress), one round completing CI as FAILURE. No run on any head reached a verdict. The branch was reset to the locally verified head (`91293a05`: full local `tsc` exit 0, tests and lock subset green) and merged directly on the ruling above. The bot's discarded fix commits were not reviewed and are not landed. No 5/5 is claimed. (Contrast Phases 4–6 above, where bot fix commits were adopted before merging when the loop converged.)

## Core side (swcstudiospace/gsd-pstack)

All consumers use the merged `omp-plugin/scripts/substrate_client.py` (C1, #116), call Substrate as the existing `omp` surface, degrade to proceed on any Substrate failure, and are default-off behind their own env flags.

| Item | PR | Consumer |
| --- | --- | --- |
| C1 substrate client | #116 | `substrate_client.py` (degrading MCP-over-HTTP client) |
| C1b health/budget at seams | #117 | `substrate_health.py`: halt through HITL at all four seams (`continue` passes once, `hold` re-checks) |
| C2a verdicts | #118 | `substrate_verdicts.py`: review-gate shortfalls recorded as findings |
| C2b phase entry | #119 | `substrate_phase_entry.py`: brief recorded at pre-discuss/post-plan |
| C2e failures | #120 | `substrate_failures.py`: pre-flight at pre-discuss; failures recorded on halts and attachment failures |
| C2d diff-risk | #121 | `substrate_diff_risk.py`: advice at post-execute; audit outcome recorded |
| C2c replay | #122 | `substrate_replay.py`: digest compare at phase-audit against `.gsd/substrate-replay.json` |
| C3 programme | #123 | `substrate_dependencies.py` (declare + HITL holds), `substrate_programme.py` (frontier summary), `substrate_subgraph.py` (compose once) |

## Not built / remaining

- **F30 Core consult (blocked, owner decision needed):** substrate-side gate precedent landed (J5), but Core's HITL questions are not mirrored to the Substrate HTIL bus, so there is nothing for precedent to match against. Needs a decision: mirror Core questions to the bus, or drop the consult.
- **F26 fix recording:** `review_gate` records shortfalls as findings only; it does not record fixes or re-reviews, so findings stay `open` in the verdict graph.
- **F33 strictness routing:** diff-risk advice is recorded at dispatch; routing gate strictness from it is not built.
- **F35 node budgets in Core:** the budget governor supports node scopes substrate-side; the Core consumer consults loop-level budgets only.
- **Nothing is enabled:** every flag above defaults off on both sides; enabling any of them (env seed and restart, both repositories) is a separate operator act. Nothing in this wave was exercised against a live NATS/Postgres/Dragonfly/Greptime deployment.

Linear state at close (2026-12-21): F10, F25, F27, F28, F29, F31, F32, F38, F40 Done (both sides landed). F26, F33, F35 In Progress for the single outstanding pieces above. F30 In Progress (blocked). Parent SPE-52817 stays open until those close.
