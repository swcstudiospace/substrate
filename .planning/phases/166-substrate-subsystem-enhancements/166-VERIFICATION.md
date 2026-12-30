---
phase: 166-substrate-subsystem-enhancements
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "4/4 requirements met in the repository"
verified_on: "origin/main 4ff4faec (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "4/4 (the CF-CORPUS-02 sweep failed in production, release b8ec845e)"
  gaps_closed:
    - "CF-CORPUS-02 sweep queries docs_document_id (substrate#662)"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Turn on the holds and gates (SUBSTRATE_LOOP_RETRY_HOLD, SUBSTRATE_LOOP_BUDGET_HOLD, SUBSTRATE_PLANNING_WRITE_GATE, SUBSTRATE_PLANNING_LANDING_GATE) in shadow, then enforce; decide SUBSTRATE_DEPLOY_FREEZE"
    expected: "Shadow reports refusals and applies the call; enforce refuses"
    why_human: "Owner switches"
  - test: "Install the alert unit and the 40-on-failure.conf drop-ins"
    expected: "A failing unit raises an alert"
    why_human: "Host change"
---

# Phase 166: Substrate subsystem enhancements — Verification

**Goal:** 200 more features on 12 further surfaces, served through the phase 165 feature engine.

## Gates

Not run by the author of this record. The code is on main: substrate#660 and substrate#662 merged with the CI typecheck, lint, tests and repo-lock job green. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `infra/`.

| ID | Status | Evidence |
|---|---|---|
| CDP-166-01 complete typed catalogue | met (on main) | 400 entries, 200 of phase 166; `dataplane/catalogue/index.test.ts` |
| CDP-166-02 one module per feature | met (on main) | `dataplane/engine/registry.ts`; `engine/conformance.test.ts` (ids, transitions, events, acceptance titles) |
| CDP-166-03 holds and gates opt-in | met (on main) | `off`/`shadow`/`enforce`, default off (`config.ts`, `service.ts`); `dataplane/features/planning/coedit.test.ts`, `dataplane/features/loops/{budget,retry}.test.ts` |
| CDP-166-04 host jobs fail open | met (on main) | `infra/vps/deploy-release.sh` (`ops_report ... \|\| true`; only `SUBSTRATE_DEPLOY_FREEZE=enforce` with an active freeze refuses); `infra/vps/deploy-release.test.ts`, `dataplane/features/operations/deploy.test.ts` |

## Fix shipped and deployed (substrate#662)

CF-CORPUS-02 queried `corpus_documents.document_id`; it now queries `docs_document_id` (`dataplane/server/corpus-host.ts`), and `dataplane/server/ports.test.ts` runs `auditSlice` against the migrated schema.

## Notes

- CF-PLANES-07 held 10 `broken` chain verdicts on older graphs ("hour holds graph events but digests empty"); for the ledger owner.
