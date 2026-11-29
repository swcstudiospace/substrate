---
phase: 46-lightrag-hybrid
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 1/6 success criteria verified in the repository (criterion 1). Criteria 2, 4 (live gate) and 5 (live approvals) remain operator-gated. Criterion 3 live part not re-checked. Criterion 6 is a standing rule with no new approval recorded for T6 to T8.
behavior_unverified: 0
overrides_applied: 0
covered_files:
  - .planning/milestones/v1.5-phases/46-lightrag-hybrid/46-PLAN.md
  - .planning/milestones/v1.5-phases/46-lightrag-hybrid/46-CONTEXT.md
  - .planning/milestones/v1.5-phases/46-lightrag-hybrid/CONTEXT.md
  - .planning/milestones/v1.5-phases/46-lightrag-hybrid/PLAN.md
  - packages/mcp-server/src/planes/lightrag.ts
  - packages/mcp-server/src/service.ts
  - packages/mcp-server/src/docs-search.ts
  - packages/mcp-server/src/docs-search.test.ts
  - packages/mcp-server/src/parity-gate.ts
  - packages/mcp-server/src/parity-run.ts
  - packages/mcp-server/src/docs-migrate.ts
  - docs/skills-propose.md
re_verification:
  previous_status: human_needed
  previous_score: 1 of 6 (verified 2026-11-18 against HEAD 357d6b15)
  gaps_closed: []
  gaps_remaining:
    - "Criterion 2: RAGFlow dataset archive with verified checksum (T5) not recorded; STATE.md T5 BLOCKED on access"
    - "Criterion 4: comparator now exists in repo (parity-gate.ts, parity-run.ts, docs-migrate.ts) but the live T7 PARITY_GATE run remains operator-gated"
    - "Criterion 5: RAGFlow backend code removed from tree (ab1fc338) but cutover/removal approvals, dependent-phase confirm and storage deletion remain operator-gated"
  regressions: []
  notes: "Criterion 1 re-run this session: `bun test packages/mcp-server/src/docs-search.test.ts -t \"docs_search context uses issued live authority\"` gave 24 pass, 0 fail (68 filtered out, 156 expect() calls). Code pins moved since 2026-11-18: lightrag.ts:57 (was :59), service.ts:6774 (was :6294), docs-search.ts:231 searchReplyStorable (was :242) and :860 lightragFallback (was :1005). Comparator expectation changed: 2026-11-18 recorded no comparator; parity-gate.ts/parity-run.ts/docs-migrate.ts now exist (STATE.md line 826 cites 0d230e18, 2ef45b0b, 22370c55, 214ca51a). ragflow.ts expectation changed: 2026-11-18 recorded it present; it is now removed (ab1fc338)."
human_verification:
  - test: "Run T5: archive the RAGFlow dataset and record its checksum, with RAGFLOW_API_KEY, RAGFLOW_URL and RAGFLOW_DATASET_ID supplied in the environment (never in a file)."
    expected: "An archive with a recorded SHA-256 checksum, matched on re-read, before any deletion."
    why_human: "Live step against RAGFlow; approval is per run (STATE.md: 'Approved: T5 archive only, subject to access'). T5 BLOCKED on access (STATE.md line 572)."
  - test: "Run the live migration job and gate (T7) with the approved sample (ten queries, Q8 amended per PLAN T3) after the comparator review."
    expected: "Zero dataset, source URL and version mismatches; all ten sampled queries return citations from the same source documents (rate 100 percent, fail closed)."
    why_human: "Live gate needs per-run approval; T7 HARD_STOP. In-repo comparator exists but the live run is not performed here."
  - test: "Re-run the timed health probe against production LightRAG (`lightrag-smoke-run --confirm-live`) and confirm `/healthz` lists the lightrag plane."
    expected: "Six checks pass in naive mode, probe timing recorded."
    why_human: "Live production probe. Run 11 recorded a pass on 2026-10-28; this record does not re-check it."
  - test: "Choose the LLM route for LightRAG graph and hybrid retrieval, then run one hybrid query."
    expected: "A hybrid or graph answer with citations, not the naive fallback."
    why_human: "Operator decision on an LLM provider. Production currently runs naive mode on the bypass LLM (infra/railway/lightrag-llm-bypass.ts)."
  - test: "Confirm the RAG-dependent phase list before cutover removal: 25, 40, 42 and 51 (candidates from PLAN T8), plus any other phase whose VERIFICATION names a live RAGFlow call. Phase 25 has no folder in this worktree."
    expected: "Each listed phase's VERIFICATION passes, or the operator accepts its status as debt."
    why_human: "Depends on other phases' live evidence outside this repository."
  - test: "Approve each per-run live step (T5 archive, T6 deploy, T7 ingestion, T8 cutover and RAGFlow code removal, storage deletion) in writing before it runs."
    expected: "A recorded approval per run; none carries over."
    why_human: "Criterion 6 is an operator control. No approval for T6 to T8 is recorded."
---

# 46-VERIFICATION: LightRAG hybrid RAG and the RAGFlow migration (gap-closure re-check)

**Phase Goal:** Docs answers come from LightRAG with hybrid search and Hindsight context. The RAGFlow to LightRAG migration runs inside this phase: archive, LightRAG deploy, migration job, parity gate, cutover, then RAGFlow removal after the RAG-dependent phases pass. Each live step needs the operator's approval for that run.
**Verified:** 2026-11-28
**Status:** human_needed
**Re-verification:** Yes, after the 2026-11-18 record (human_needed, 1 of 6)
**Checked against:** branch state at HEAD `cafc58e6`
**Mode:** gap-closure; no product code changed; no live RAGFlow/LightRAG call executed.

## Method and classification

- Source of criteria: ROADMAP.md Phase 46 block (verbatim in PLAN.md).
- Prior VERIFICATION.md (2026-11-18) was not treated as evidence; each criterion was re-checked against code, tests, docs and STATE.md records at the current HEAD.
- Criterion 1 re-confirmed read-only at current line numbers; the pinned lines moved since 2026-11-18 (recorded below).
- Criterion 2: still NOT MET / human_needed. No archive file and no checksum is recorded in the repository (`grep -rn "RAGFlow.*archive\|archive.*checksum\|SHA-256"` over the phase dir returns only PLAN/CONTEXT prose, no recorded checksum). STATE.md lines 571-572: T5 "Approved: T5 archive only, subject to access" and "BLOCKED on access (P2). RAGFLOW_API_KEY, RAGFLOW_URL and RAGFLOW_DATASET_ID are not set in this shell."
- Criterion 4: in-repo part advanced since 2026-11-18. The comparator now exists (`packages/mcp-server/src/parity-gate.ts`, `parity-run.ts`, `docs-migrate.ts`, `scripts/parity-gate.ts`; STATE.md line 826 cites builds 0d230e18, 2ef45b0b, 22370c55, 214ca51a). T3 amended Q8 pairing confirmed read-only: `docs/skills-propose.md:60` ("What is checked, and in what order") and `:66` ("Duplicates") both exist and match the amended Q8 wording ("What does the skills propose flow check before it opens a pull request?"). The live T7 gate remains NOT run / human_needed (HARD_STOP, per-run approval required).
- Criterion 5: tree state changed since 2026-11-18. `packages/mcp-server/src/planes/ragflow.ts` no longer exists (removed by `ab1fc338 fix(docs): remove the RAGFlow backend`; only `packages/mcp-server/src/parity-gate.test.ts` still names "ragflow" among `packages/mcp-server/src/*.ts`). No cutover, removal approval, dependent-phase confirmation, or storage deletion was run in this plan; those remain operator-gated, so the criterion stays human_needed.
- No live step was run. The only test command executed is the targeted check listed under criterion 1.

## Success criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | docs_search answers from LightRAG with hybrid search and Hindsight context, with tests | ✓ VERIFIED | `packages/mcp-server/src/planes/lightrag.ts:57` `DEFAULT_QUERY_MODE: LightragQueryMode = "hybrid"`. `packages/mcp-server/src/service.ts:6774` `input.context === true ? { ...chunks, context: ... } : chunks` (context opt-in per call). `packages/mcp-server/src/docs-search.ts:231` `searchReplyStorable` (refuses a reply with a context key) and `:860` `lightragFallback` (Hindsight recall on LightRAG failure). Tests: `bun test packages/mcp-server/src/docs-search.test.ts -t "docs_search context uses issued live authority"` → 24 pass, 68 filtered out, 0 fail, 156 expect() calls. |
| 2 | The RAGFlow dataset is archived, with a verified checksum, before any deletion | ✗ NOT MET (operator-gated) | No archive file and no checksum recorded in the repository. STATE.md: T5 approved subject to access; T5 BLOCKED on access (RAGFLOW_API_KEY/RAGFLOW_URL/RAGFLOW_DATASET_ID not set in shell; names only, never values). |
| 3 | LightRAG is deployed to Agent Substrate production and passes a timed health probe | ⚠ PARTIAL, live part not re-checked (human_needed) | Carried over from 2026-11-18: Run 11 (2026-10-28) `lightrag-smoke-run --confirm-live` passed six checks in naive mode; graph/hybrid need a real LLM route (bypass LLM in `infra/railway/lightrag-llm-bypass.ts`). Not re-run in this record. |
| 4 | Migration job and parity comparator pass PARITY_GATE before any ingestion | ⚠ PARTIAL in repo / NOT MET live (operator-gated) | In repo: `parity-gate.ts` (Part A record mapping + Part B sample, 100 percent fail-closed), `parity-run.ts`, `docs-migrate.ts` (refuses ingestion on gate failure), `scripts/parity-gate.ts` CLI. T3 sample: ten queries, Q8 amended wording confirmed against `docs/skills-propose.md:60` and `:66`. Live T7 gate not run (HARD_STOP, per-run approval required). |
| 5 | Cutover is a logged, reversible switch with a delta pass; RAGFlow code and service removed only after 1-4, the RAG-dependent phases, and storage approval | ⚠ PARTIAL (operator-gated) | Tree: `planes/ragflow.ts` absent (removed `ab1fc338`); cutover served from LightRAG per Run 11 record. Still gated: per-run removal/cutover approvals, RAG-dependent list confirm (candidates 25, 40, 42, 51 per PLAN T8; phase 25 has no folder in this worktree), storage service deletion approval. No cutover/removal/deletion run here. |
| 6 | Every live step (deploy, ingestion, cutover, storage deletion) runs only after operator approval for that run | ⚠ STANDING RULE, no approval for T6-T8 recorded | Approvals on record: T5 archive only, subject to access. No approval for T6 deploy, T7 ingestion, T8 cutover/removal or storage deletion. |

**Score:** 1/6 success criteria verified in the repository. Criterion 3 is partly live (naive mode, Run 11), not re-checked here. Criterion 4 in-repo comparator exists; its live gate is operator-gated.

## Required artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/mcp-server/src/planes/lightrag.ts` | Default hybrid mode | ✓ VERIFIED | Line 57 `DEFAULT_QUERY_MODE = "hybrid"` (moved from :59 cited 2026-11-18). |
| `packages/mcp-server/src/docs-search.test.ts` | Success-path context tests | ✓ VERIFIED | describe `docs_search context uses issued live authority`; 24 pass, 0 fail this session. |
| `docs/docs-plane.md`, `docs/docs-search-ingest.md` | LightRAG hybrid and context docs | ✓ VERIFIED | Carried over from 2026-11-18 (not re-read; docs-only, unchanged by this plan). |
| `packages/mcp-server/src/planes/ragflow.ts` | Removed only after criterion 5 | ⚠ REMOVED, approvals still gated | Absent at HEAD (removed `ab1fc338`). Cutover/removal approvals and storage deletion still operator-gated. |
| PARITY_GATE comparator and migration job | Built and run before ingestion | ⚠ BUILT, live run gated | `parity-gate.ts`, `parity-run.ts`, `docs-migrate.ts` present; live T7 gate not run. |
| Archive file with SHA-256 checksum (T5) | Recorded before deletion | ✗ MISSING | Not in repository; T5 blocked on access (STATE.md). |

## Key link verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `service.ts` searchDocs | `docs-search.ts` context path | `input.context === true` (line 6774) | ✓ WIRED | Context attached only when the caller opts in. |
| `docs-search.ts` `lightragFallback` | Hindsight recall | fallback when LightRAG plane fails | ✓ WIRED | Line 860; covered by context tests. |
| LightRAG query | `hybrid` mode | `DEFAULT_QUERY_MODE` (`lightrag.ts:57`) | ✓ WIRED | Test asserts upstream `mode === "hybrid"`. |
| Comparator | Migration gate | PARITY_GATE | ⚠ IN REPO, live gate not run | `parity-gate.ts` + `docs-migrate.ts:316` refuse ingestion on gate failure; T7 run operator-gated. |

## Requirements coverage

| Requirement | Source | Status | Evidence |
|-------------|--------|--------|----------|
| SOTA-02 | ROADMAP Phase 46 | ✗ UNSATISFIED | Criteria 2, 4 (live), 5 (approvals) not met; criterion 3 graph/hybrid modes and criterion 6 open. |

## Human verification required

See the frontmatter `human_verification` list. Summary:

1. T5 archive with a recorded SHA-256 checksum (criterion 2), with access supplied in the environment.
2. Live T7 PARITY_GATE run after comparator review (criterion 4).
3. Re-run of the timed production health probe (criterion 3).
4. LLM route for LightRAG graph and hybrid modes (criterion 3 remainder).
5. RAG-dependent phase list confirmed before removal (criterion 5).
6. Per-run approvals for T6 to T8 and storage deletion (criterion 6).

## Residual risks

- Naive mode only: no graph is built, and hybrid and graph modes are unproven live.
- Comparator exists but its live gate (T7) is unrun; a fixture-passing comparator does not prove parity against the real dataset.
- RAGFlow backend code is removed from the tree; rollback now means restoring from the T5 archive (which is itself ungated/unrecorded).
- Recalled memories improving answers is unproven; only the plumbing and caps are tested.
