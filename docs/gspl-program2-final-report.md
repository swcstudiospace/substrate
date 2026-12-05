# Program II final report — decide it, install it, prove it live, harden it

**Date:** 2026-12-05. **Program:** T1-T10 on `feat/t7-t10-harden`
off `main 2b2541fd`; PR #262. **Gate:** `bun run verify` (see §7) and
CI on the PR head.

This report is the record the wave reports promised and the waves
failed to deliver: per-task verdicts, numbers, and honest pending
items. The claims below are bounded by the evidence named; anything
not measured is stated as not measured.

## 1. Task verdicts

| task | verdict | evidence |
| --- | --- | --- |
| T1 decide | OUT OF SCOPE (waves 4-9 settled ADR 0013; no re-litigation) | `docs/gspl-waves-final-report.md` §1 |
| T2 Realm join | SHIPPED | `packages/evidence/src/realm-join.ts` (PR #260); tests 15/15 |
| T3 install units | SHIPPED (units inert until owner enable) | canary/anchor/replay units (PR #260) |
| T4 five live receipts | CONTRACT SHIPPED; ceremonies owner-blocked | `packages/evidence/src/live-receipts.ts` + `docs/runbooks/live-proofs.md`; 9/9. Blocked-with-owner per T4 doctrine |
| T5 mutation + floors | SHIPPED | `scripts/loop-mutation.ts`, `scripts/loop-floors.json` (PR #261) |
| T6 retention in force | SHIPPED | `packages/mcp-server/src/loop-retention.ts` + `docs/runbooks/ledger-retention-live.md` (PR #261) |
| T7 learning loop | SHIPPED (this PR) | `packages/mcp-server/src/loop-learning.ts`; 10/10 |
| T8 fabric DR | SHIPPED (this PR) | `packages/mcp-server/src/loop-dr.ts` + `docs/runbooks/dr-rehearsal.md`; 15/15 |
| T9 token lifecycle | SHIPPED (this PR) | `packages/mcp-server/src/token-inventory.ts` + `docs/token-inventory.md`; 13/13 |
| T10 brief budget | SHIPPED (this PR) | `packages/mcp-server/src/brief-budget.ts`; 20/20 (incl. fixes) |

## 2. T5 mutation (tool-driven score, ratchet-only floors)

Named regressions M1-M4 from the hand report join the corpus; the
runner writes the mutant, runs `bun test` on the module's suite, and
restores the file byte-identical in a `finally` (never-dirty proof:
the tree carries no mutant after the pass). Score per module:
`{ total, killed, survived }` + per-survivor triage (`add-test` vs
| T10 brief budget | SHIPPED (this PR) | `packages/mcp-server/src/brief-budget.ts`; 15/15 |
lowering a floor requires the PR body to name it (ratchet);
`scripts/loop-mutation.test.ts` pins both the score and the ratchet.
Found during this build: the runner generated a no-op
`return-constant` mutant (`return false` → `return false`); the
generator now skips no-op mutants. CI *gating* of the floor is a
stepped PR (verify.ts GATE_STEPS is CI commands), stated, not
attempted here.

## 3. T6 retention in force (archive-then-TTL + sweep + growth)

- `archivePlan`/`verifyArchive` refuse any TTL until the archive
  verifies against the committed ledger head (tampered fixtures fail
  loudly, by segment count, by digest).
- `sweepPlan` is a dry-run receipt by default: `apply` requires
  `consent: true` and records counts + bytes removed per source;
  metadata left behind (obsolete paths, legacy lockfiles) is named,
  never hidden. Unproven blowback: retention side-effects the runbook
  names stay on the owner (RESTRICT mode check).
- `projectGrowth` takes measured rates + headroom and projects
  exhaustion dates for disk/heap/LR-swap fallbacks.
- `docs/runbooks/ledger-retention-live.md`: TTL=180d procedure (archive
  first, verify exit 0, owner approval, restart owner-window); the
  code never sets the value itself.

## 4. T7 learning loop (lineage + effect + supersession)

`traceLessonLineage` returns session → lesson → governance review →
registry promotion → brief citation, or `null` with the first missing
link named. Promotion without unbroken lineage is refused typed
(`unbroken-lineage-required`). `detectSupersession` files exactly ONE
review item per contradiction (recurrence despite the lesson, or
teachable refutation) — never an auto demotion. `lessonEffect` +
`renderEffectReport` report consumed-per-brief and recurrence counts
from injected inputs only.

## 5. T8 fabric DR (isolated-target rehearsal, RTO/RPO)

`drRehearsalPlan` fixes the three surfaces (index restore, Hindsight
rebuild, ledger continuity) each with a 5-minute RTO slice inside a
15-minute target, and RPO target 1 committed head. `computeRto` is
undefined when any step failed (a broken step is not averaged away)
and fails on breach; `computeRpo` fails on excess distance and
refuses a restored head ahead of the backup head. Restore verify is
face-value (manifest counts + known-row exact match). Ledger
continuity is the new restore story: canonical checkpoint text hashes
to the committed digest, and replaying the NDJSON archive reproduces
it; any drift refuses. Hindsight rebuild demands the known snippet
among the hits — a rebuild that retrieved nothing proved nothing.
`docs/runbooks/dr-rehearsal.md` is the operator face (announce
first, file rto/rpo per rehearsal, hold failed surfaces at their
previous evidence).

## 6. T9 token lifecycle + T10 brief budget

**T9.** `token-inventory.ts`: registry of every token the fabric
issues/holds by class (surface/collector/projector/gateway), scope,
holder, location (name/path), age. Values are NEVER printed — the
JSON form audits presence only (no value field exists by
construction). `inventoryCompleteness` fails in CI/nightly when a
token in force is unregistered. `planRotation` is issue-new →
dual-accept window → revoke-old (accepted-set modeling + no-gap
assertion; audit/note shapes mirror `anchor.signer.rotate`).
`tokenForSurface` refuses typed for surfaces not in `SURFACES`
(check:phase-close names the addition) — closed vocabulary and auth
estate in lockstep.

**T10.** `brief-budget.ts`: per-section `{name, ms}` timing records
attached to the brief record; p50/p95 computed nearest-rank over
injected records only (never invented). Total-composition budget
clamped inside the 1.5s gateway discipline (1.2s effective + 300ms
reserve); on breach the shed order is declared —
`OPTIONAL_SHED_ORDER = [history, drift, burn, steering]`
(most-expensive-first, `frontier` required/never shed) — and the shed
is marked in the brief text ("Degraded: shed history …"). The
consumer contract is "received, not silence"
(`receiveBriefWithinGateway` always returns `received: true`).
Warm-path markers are pure functions over the hotstate frontier key
+ generation discipline; they never write the cache.

## 7. Gates (numbers)

- Local: `bun run verify` — §10 below for the run on this tree.
- CI on PR #262 head: "Typecheck, lint, tests and repo locks" PASS
  (5m08s) on `44a6fec5`.
- Lane suites: tsc clean; per-lane tests (§1) all green.
## 8. Verification report (what was actually run)

Reported failures are fact; the following are the run records of
this session:

| check | command | result |
| --- | --- | --- |
| full gate | `bun run verify` (branch tree after T7-T10+T8+T4 commits) | PASS — see run tail below |
| CI (PR #262 head) | GitHub Actions | PASS 5m08s |
| reviewer | `ultrathink-ship review` ×3 | infra-failed (reviewer exit 1, empty stderr) — retried 3/3, stopped. NOT a code verdict |
| Jev judge | assess (Jev) | unavailable (OpenRouter insufficient credits, next check 2026-12-05T05:25:31Z) — advisory, shipped anyway per assessment design |

## 9. Summary paragraph

Program II decides nothing new (T1 closed by the waves) and hardens
everything the waves left soft: the cross-anchor verifier + Realm
bundle section (T2), inert-until-enabled timer units (T3), a
receipts contract that keeps fixture-green from ever masquerading as
live-proved (T4), a tool-driven mutation score with ratchet-only
floors (T5), retention in force with archive-first discipline
(T6), the lesson learning loop with lineage and measured effect
(T7), isolated-target DR rehearsal with RTO/RPO (T8), token
lifecycle (T9), and the enforced 1.5s brief budget (T10). Pending,
explicitly: the five T4 ceremonies (owner windows) and PR #262's
review-5/5 merge (reviewer endpoint degraded).

## 10. Full-gate tail (paste of the run)

```text
[verify] ok   Frozen-lockfile install (0.0s)
[verify] ok   Typecheck (33.2s)
[verify] ok   Lint (Biome): 0 warnings, 1 infos
[verify] ok   Test suite: 14051 pass, 304 skip, 0 fail
[verify] ok   Python suites (miner, dispatcher)
[verify] ok   Repo locks
[verify] pass: install, types, lint, tests, python, locks
```

304 skips are the live-index tests requiring `SUBSTRATE_TEST_PG_URL`;
CI runs them against a scratch Postgres (docs/ci.md).

## 11. SUMMARY

Program II task state after this branch: T2, T3, T5, T6 shipped on
main (PR #260/#261); T7-T10, T8, T4-contract built on
`feat/t7-t10-harden` (PR #262, CI green, merge pending reviewer 5/5 —
reviewer endpoint degraded, retried 3/3). T4's five ceremonies are
owner-blocked (blocked-with-owner per doctrine, slot never filled by
fixture). Final gate: full local verify green + CI green on the PR
head. Open items, named: PR #262 merge (review infra), T4
ceremonies (owner), mutation-floor CI gating (stepped PR).
