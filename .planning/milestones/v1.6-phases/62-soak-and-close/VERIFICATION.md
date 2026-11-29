---
phase: 62-soak-and-close
verified: 2026-11-28
status: passed
score: 3 of 3 success criteria MET in the repository (criterion 1 with fakes; the soak is a simulation, and the milestone is not completed by operator decision)
verified_on: main at cafc58e6 (files read; nothing was run)
---

# 62-VERIFICATION: Soak, runbooks and v1.6 close

## Gates

Not run by the author of this record. The full gate (frozen install, tsc with the strict flags, blocking Biome lint, the full bun test suite against a scratch Postgres, the Python suites, the repo locks) runs in CI on main, and the orchestrator records the run in `.planning/STATE.md`. This record's evidence is file paths and test titles read on main at cafc58e6; nothing was executed. No test counts or CI numbers are invented here.

## Refresh note (2026-11-28)

Report-only refresh of the 2026-10-28 record (verified_on main at 31a9bb36). All resolution checks re-run on main at cafc58e6: soak pins 8752578 and 901c58f are ancestors of HEAD; ADR merge a8346f7 is an ancestor of HEAD; planning baseline a37a805 is an ancestor of HEAD; PR #130 merge record present in `.planning/ROADMAP.md`. Two deviations from the carried evidence are cited below (neither changes the verdict): (a) post-merge commit ea2c802b (2026-11-20) touched `soak-multiday.test.ts` (+54/-1: default timeout 300 s → 900 s, two new describes for parked-event settle and shutdown drain-tick); (b) the milestone audit is now the 238-line superseding audit of 2026-10-28 (status gaps_found), so the old "104-line file" pointer is updated. Commit f8c319cc (2026-10-28, +11 lines to `packages/cli/src/session/soak.test.ts`) predates the PR #130 merge and belongs to the merged stack, not a deviation.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | A simulated multi-day run with injected clocks shows bounded memory and handle counts and a clean resume after a restart and after a store failover | MET (with fakes) | Server soak `packages/mcp-server/src/soak-multiday.test.ts` over `packages/mcp-server/src/soak.testkit.ts` (`CAPS`, `SoakClock`, `SoakLedger` over `FakeLedger`, `SoakIndex` over `FakeIndex`, `SoakRedis`, `SoakRpc`/`SoakChain`): `describe("a 72 hour session on injected clocks")` > `test("stays bounded, leaves no handle, and resumes cleanly after restarts and a ledger failover", ...)` (caps checked after every simulated hour, six rebuilds over the same stores, a ledger outage), plus `describe("the retain outbox over 72 hours")` > `test("a plane outage fills it only to its bound, every parked event lands exactly once", ...)`; CLI soak `packages/cli/src/session/soak.test.ts` covers the session resume path. Post-merge delta (ea2c802b, cited not re-verified by execution): timeout raised to 900 s with the comment that the CPU-bound 72-hour simulation takes about 280 s on that host, plus `describe("a parked event lands before a later checkpoint reads the chain")` and `describe("a service stopped while an event is parked")`. The simulation caveat stands: injected clocks and fakes throughout; outage-not-replica-switch failover. |
| 2 | Runbooks exist for migration rehearsal, LightRAG hosting, a chain outage and a devnet reset, rollback, and signer key rotation, and decision records exist for store roles, rollback semantics and memo-only anchoring | MET | Runbooks, each substantive (real procedures, re-resolved 2026-11-28): `docs/runbooks/index-migration-rehearsal.md`, `lightrag-storage-topology.md`, `anchor-chain-outage.md`, `devnet-reset-and-reanchor.md`, `session-rollback.md`, `anchor-signer-rotation.md` (plus `consistency-verify.md`, `memory-capsules.md`). Decision records: `docs/adr/0004-store-roles.md`, `0005-rollback-semantics.md`, `0006-memo-only-anchoring.md`, `0007-checkpoint-triggers-and-sibling-hooks.md`, all listed in `docs/adr/README.md`, plus `docs/ussr-integration.md`. ADR merge commit a8346f7 confirmed ancestor of HEAD. |
| 3 | `STATE.md` and `ROADMAP.md` reflect every phase, and the milestone audit is written | MET | `.planning/ROADMAP.md`: Phase 62 section (goal, status, dependencies, SOTA-18, the three success criteria, merged as PR #130 on 2026-10-28) and the progress-table row; v1.6 phases 55-62 rows present. `.planning/STATE.md`: v1.6 definition and outcome recorded (Run 8: built on `gsd/v16-int`, shipped as PRs #127-#130 and #137; per-phase outcomes; open operator decisions), and the merged-stack record (PRs #127-#130, #132-#137 merged; #109-#111, #131 closed with pointers). `.planning/milestones/v1.6-MILESTONE-AUDIT.md` exists (now 238 lines: the 2026-10-28 superseding audit, status gaps_found, explicitly superseding the 2026-10-26 audit that was written when the work was five unmerged draft PRs). |

## Residual risks

- The soak simulates days on injected clocks and fakes; it proves bounded structures and clean resume in-process. It does not prove production behaviour under real clocks, real stores or real load.
- The soak tests are long (the file comment now cites about 280 s for the 72-hour simulation on that host, with a 900 s default timeout since ea2c802b) and raise the default timeout in their files; a slow CI host could time them out.
- The soak covers the stores going down and returning. A failover between two instances of a store was not simulated.
- Post-merge commit ea2c802b (2026-11-20) added soak coverage (parked-event settle, shutdown drain-tick) and raised the timeout after the phase-62 merge; it is cited here from its diff, not executed, and the phase-62 verdict does not depend on it.
- ADRs 0004 to 0007 and `docs/ussr-integration.md` describe sibling repositories from reading them; no sibling was edited and nothing there was run. ADR 0007's post-phase extensions (#147, #148) belong to phases 58 and 61 respectively; they strengthen the record phase 62 cites but do not change what phase 62 itself delivered.
- The 2026-10-26 audit's header described the v1.6 work as five unmerged draft PRs; the 2026-10-28 superseding audit (238 lines, gaps_found) records the merge to main (PRs #127-#130, #137) and explicitly supersedes that language. Read the audit for its per-requirement evidence, not for merge status. Recorded as accepted debt per D62-C2 without rewriting history.
- ROADMAP and STATE statuses are the authors' reading of the evidence at the time; gap closure for the v1.6 partial criteria of phases 58, 59 and 61 is in progress elsewhere and does not affect this phase's criteria.

## Operator-gated

Completing and archiving the milestone (irreversible); merging any branch; every live step listed in `.planning/milestones/v1.6-MILESTONE-AUDIT.md` (a LightRAG deploy, anchor funding and the anchor timer, any devnet send, production migrations). None is required by this phase's goal: the phase deliberately ships a simulation, documents, and an audit, and leaves completion to the operator. No live or operator-gated step was executed in this refresh.
