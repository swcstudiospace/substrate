# Phase 62: Soak, runbooks and v1.6 close - Plan

**Goal:** Refresh VERIFICATION.md as a report-only update confirming the merged soak/runbook/ADR record still resolves on main, carrying forward all simulation caveats with no code changes.

**Mode:** refresh

**Scope:** Default — only `.planning/milestones/v1.6-phases/62-soak-and-close/VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.6-phases/62-soak-and-close/`; NO product code (no behaviour change, no re-completion, no live steps).

## Steps

1. Re-resolve the soak test pins on main: `ls packages/mcp-server/src/soak-multiday.test.ts packages/mcp-server/src/soak.testkit.ts packages/cli/src/session/soak.test.ts` and `git log --oneline -3 -- packages/mcp-server/src/soak-multiday.test.ts`; confirm commits 8752578 (soak) and 901c58f (`stopRetainDrain` timer-leak fix) are ancestors via `git merge-base --is-ancestor 8752578 HEAD && git merge-base --is-ancestor 901c58f HEAD`.
2. Re-resolve the runbook set: `ls docs/runbooks/index-migration-rehearsal.md docs/runbooks/lightrag-storage-topology.md docs/runbooks/anchor-chain-outage.md docs/runbooks/devnet-reset-and-reanchor.md docs/runbooks/session-rollback.md docs/runbooks/anchor-signer-rotation.md docs/runbooks/consistency-verify.md docs/runbooks/memory-capsules.md`; note any missing/renamed file as stale-pointer wording in the report only.
3. Re-resolve the decision records: `ls docs/adr/0004-store-roles.md docs/adr/0005-rollback-semantics.md docs/adr/0006-memo-only-anchoring.md docs/adr/0007-checkpoint-triggers-and-sibling-hooks.md docs/adr/README.md docs/ussr-integration.md` and `git merge-base --is-ancestor a8346f7 HEAD`; confirm ADR commit a8346f7 merged.
4. Re-resolve the planning record: `ls .planning/milestones/v1.6-ROADMAP.md .planning/milestones/v1.6-MILESTONE-AUDIT.md 2>/dev/null || ls .planning/milestones/v1.6-*`; confirm PR #130 merge record and the audit-header staleness (five unmerged draft PRs language) still present, and record it as accepted debt per D62-C2 without rewriting history.
5. Confirm no-behaviour-change surface: `git log --oneline a37a805..HEAD -- packages/mcp-server/src/soak-multiday.test.ts packages/cli/src/session/soak.test.ts | head -20`; any post-merge change to the soak files must be cited in the report as a deviation from the carried evidence.
6. Rewrite `VERIFICATION.md` in place: new verified date, `status: passed`, `score: 3/3`, `verified_on: main at <current-SHA> (files read; nothing was run)`; carry forward explicitly — criterion 1 MET-with-fakes caveat (injected clocks/fakes, outage-not-replica-switch failover, ~65 s suite), residual risks (timeout/file-header, audit-header staleness as accepted debt per D62-C2), operator-gated live steps (LightRAG deploy, anchor funding/timer, devnet sends, production migrations) as not required; gap closure of phases 58/59/61 noted as belonging elsewhere.

## Acceptance

- Gates: steps 1–5 file-resolution checks all pass on main (pins 8752578/a8346f7/a37a805/901c58f ancestors of HEAD, PR #130 merge record present, audit 104-line file present); step 6 report rewritten with honest `status: passed` 3/3 carrying the MET-with-fakes caveat and no invented test counts or CI numbers; `git status` shows changes only inside `.planning/milestones/v1.6-phases/62-soak-and-close/`; no live/operator-gated step executed.

## AI-SPEC verdict

N/A — no new AI integration; this phase refreshes verification of merged soak simulations, runbooks, and ADRs.

## Research note

Re-verification must confirm the merged record (soak 8752578, ADRs a8346f7, planning a37a805, timer fix 901c58f, PR #130 merge 2026-10-28) still resolves on main at the current SHA and that no post-merge edit silently changed the cited evidence; simulation limits and audit-header staleness stay as stated caveats/accepted debt.

## Patterns note

Closest analog: the 2026-10-28 VERIFICATION.md itself — a read-only file-path/title record (nothing executed, no counts invented) with explicit residual-risk and operator-gated sections; no new code patterns.
