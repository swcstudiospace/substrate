---
phase: 25-docs-search-and-ingest-ragflow
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 3/3 code-verifiable truths closed (1 shape verified + scope overridden, 2 verified in code, 3 registry/retention verified + layout decided); live G1–G4 + skills-sync evidence remain operator-gated
covered_files: [".planning/milestones/v1.8-phases/25-docs-search-and-ingest-ragflow/25-PLAN.md", ".planning/milestones/v1.8-phases/25-docs-search-and-ingest-ragflow/25-CONTEXT.md", ".planning/milestones/v1.8-phases/25-docs-search-and-ingest-ragflow/SUMMARY.md", "docs/data-planes.md", "packages/mcp-server/src/docs-search.ts", "packages/mcp-server/src/docs-ingest.ts", "packages/mcp-server/src/docs-datasets.ts", "packages/mcp-server/src/planes/lightrag.ts", "packages/mcp-server/src/planes/ragflow.ts", "packages/cli/src/docs.ts", "packages/mcp-server/src/server.ts"]
behavior_unverified: 0
overrides_applied: 1
overrides:
  - must_have: "docs_search queries explicit dataset ids (criterion-1 dataset-scope clause)"
    reason: "Superseded by the LightRAG single-knowledge-base design (owner decision, Phase 25 CONTEXT 2026-11-28): the RAGFlow path that scoped on explicit ids was removed 2026-10-25 (Phase 46 re-scope); the live plane accepts datasetIds and ignores them on the wire (planes/lightrag.ts retrieveForSearch, `void datasetIds`). The ids key pins and the note payload only."
    accepted_by: "project owner"
    accepted_at: "2026-11-28"
gaps: []
deferred: []
advisory:
  - file: "docs/docs-search-ingest.md"
    line: 56
    note: "'each retrieved over explicit dataset_ids' still describes the retired RAGFlow wire; live-plane truth is accepted-and-ignored (same file line 133 already says so). Out of scope for Phase 25 (PLAN names only docs-search.ts, data-planes.md, the override record, VERIFICATION.md); flagged for the docs owner, not a gap."
behavior_unverified_items: []
coincidental_reliance_items: []
human_verification:
  - test: "G1 to G4 live gates from docs/runbooks/docs-proof.md: reachability and version probe, dataset discovery, a real ingest of one page, and a real docs_search served to a headless session"
    expected: "Each gate's proof read in the runbook passes against the deployed plane; a real docs_search reply carries untrusted framing, at most 10 citations with snippets of at most 1,200 characters, and a note event listing the URLs"
    why_human: "Requires the deployed LightRAG service and an operator-approved window; the codebase cannot reach it"
  - test: "Agent-skills refresh evidence: confirm the substrate-skills-sync fast-forward is live and that the merge trigger records a new agent-skills version"
    expected: "With sync evidence, the version is recorded; without it, the pinned version serves with degradation (degradedDatasets / pin-aged path)"
    why_human: "Depends on the live skills-sync unit on the VPS; the degraded path is verified only by code and tests"
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 25: Docs search and ingest (RAGFlow) — Verification Report

**Phase Goal:** Agents answer docs questions from RAGFlow with citations, through the substrate only, and no secret or unsourced page is ingested.
**Verified:** 2026-11-28T00:00:00Z
**Status:** human_needed (all three code gaps closed below; G1–G4 live gates + skills-sync evidence remain operator-gated)
**Re-verification:** Yes — gap-closure refresh of the 2026-11-18 v1.8 record at HEAD `cafc58e6`, per 25-PLAN.md Steps 1–6. The phase's own rehearsal record is archived at `.planning/milestones/v1.3-phases/25-docs-search-and-ingest-ragflow/25-VERIFICATION.md` and was not used as evidence.

**Scope note on the goal.** The goal names RAGFlow as the answer source. RAGFlow was deleted on 2026-10-25 and LightRAG has been the only docs plane since the 2026-10-28 cutover (ROADMAP Phase 46 operator re-scope; `docs/data-planes.md`). The RAGFlow code is still present and selected only when `LIGHTRAG_URL` is unset. This report checks each criterion against the code as it runs in production (LightRAG).

## Gap closure (25-PLAN.md Steps 1–6, HEAD cafc58e6)

| Step | Action | Evidence | Status |
| ---- | ------ | -------- | ------ |
| 1 | Criterion-1 override recorded | Frontmatter `overrides` entry above: scope clause superseded by the single-KB design; wire proof `planes/lightrag.ts:498-510` (`datasetIds` accepted-ignored, `void datasetIds`) | ✓ CLOSED |
| 2 | Note-event `dataset_ids` wording fixed | `docs-search.ts:5-9` header now states the ids are accepted-ignored labels, not wire scope; `docs-search.ts:1049-1052` emit-site comment states the payload lists requested dataset labels, not proof of scoped retrieval. Key name kept (no consumer reads it; `event-sources.ts:311` sample unchanged) | ✓ CLOSED |
| 3 | Criterion-3 LightRAG layout decided | `docs/data-planes.md:78`: "LightRAG dataset layout decided (Phase 25, 2026-11-28): one shared workspace — LightRAG keeps one workspace and sends no workspace on the wire; the names are labels." No per-dataset workspace build-out exists and none is required | ✓ CLOSED |
| 4 | Registry/triggers/retention re-verified | `docs-datasets.ts:88` `DATASET_VERSION_RETENTION = 5`, `recordVersion` at `:109-110`, trigger retention at `:225`; `server.ts:2249` `POST /docs/merge-trigger` route intact. Refactor noted: the `DATASET_TRIGGERS` literal is superseded by `planningDatasetRegistry`/`knownDatasets` (`:43-84`) + `SKILLS_DATASET` (`:35`); the `skills-sync-not-live` literal is superseded by the `degradedDatasets`/pin-aged path — wiring intact, names changed | ✓ CLOSED |
| 5 | Targeted tests re-run | `bun test packages/mcp-server/src/docs-ingest.test.ts packages/mcp-server/src/docs-datasets.test.ts packages/mcp-server/src/docs-search.test.ts` → **180 pass, 1 skip, 0 fail, 756 expect() calls** (trio grew from 166 pass since the 11-18 record; substance unchanged) | ✓ CLOSED |
| 6 | Human gates carried over | G1–G4 + agent-skills merge-trigger evidence + live skills-sync recorded under Human Verification below, not executed | → human_needed |

## Goal Achievement

### Observable Truths

| #   | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | `docs_search` (MCP and `POST /docs/search`) returns at most 10 results with title, source URL, heading path, commit, redacted snippet of at most 1,200 characters, score and ids; the reply is marked untrusted; one event lists the returned URLs; an error yields an empty result with a reason. Explicit dataset-id scoping holds only on the retired RAGFlow path | ✓ VERIFIED (shape) + scope OVERRIDDEN | `SNIPPET_CAP = 1200` with `redactValue(...).slice(0, SNIPPET_CAP)` (`docs-search.ts`); `slice(0, 10)` on the LightRAG path (`:1012`); `UNTRUSTED_DOCS_NOTICE` in the reply; `note` event with `urls`, `count`, requested `dataset_ids` (`:1041-1058`); `failed()` empty-result path. Scope: `lightrag.ts:498-510` accepts-and-ignores `datasetIds` by single-KB design — covered by the override above, not a failure |
| 2 | `docs_ingest` (MCP, `POST /docs/ingest`, `substrate docs ingest`) redacts before upload, strips remote images, is idempotent by content hash, and refuses a page without a source URL, outside the roots, over the size caps, or from an unauthenticated caller | ✓ VERIFIED (code) — live G3 operator-gated | Six refusals `no-source-url`, `outside-roots`, `page-too-large`, `call-too-large`, `secret-findings`, `unauthenticated` (`docs-ingest.ts` ~706-716, ~828; caps 1_000_000 / 5_000_000 at ~77-79). Remote-image strip via `stripRemoteImages` from `@substrate/corpus`. Shared gate before both backends (~844-862). Ingest trio green (Step 5) |
| 3 | The datasets in `docs/data-planes.md` exist and refresh as stated, keeping the last five versions; LightRAG layout is one shared workspace | ✓ VERIFIED (code) — live skills-sync operator-gated | `planningDatasetRegistry`/`knownDatasets` + `SKILLS_DATASET`/`CORPUS_DATASET` (`docs-datasets.ts:35-84`); retention 5 (`:88`, `:109-110`); merge-trigger route (`server.ts:2249`); trigger retention 20 (`docs-datasets.ts:225`). Layout decided in `docs/data-planes.md:78`. Live skills-sync evidence: human-gated (see below) |

**Score:** 3/3 code-verifiable truths closed (criterion-1 scope clause overridden, not met on the live plane by design).
**Behavior-unverified truths:** 0. Live G1–G4 + skills-sync evidence are operator-gated human verification, not gaps.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/docs-search.ts` | Substrate-only search, cited shape, untrusted framing, 10-result cap, 1,200 snippet cap, honest scope wording | ✓ VERIFIED | Wording fixed at `:5-9` and `:1049-1052`; shape + caps + `failed()` unchanged; trio green |
| `packages/mcp-server/src/docs-ingest.ts` | Six refusals, redaction, remote-image strip, hash idempotency | ✓ VERIFIED | Unchanged; trio green |
| `packages/mcp-server/src/docs-datasets.ts` | Name resolve, triggers, five-version retention, skills-sync degradation | ✓ VERIFIED (code) | Refactored names (`planningDatasetRegistry`, `degradedDatasets`); retention 5 intact; trio green |
| `packages/mcp-server/src/planes/lightrag.ts` | Live docs plane client | ✓ VERIFIED (wiring) | Dataset ids accepted-ignored by design (`:498-510`); override recorded |
| `packages/mcp-server/src/planes/ragflow.ts` | RAGFlow client (retired plane) | ⚠️ RETIRED | Untouched per PLAN; selected only when `LIGHTRAG_URL` is unset; fails closed via `ragflow-not-configured` |
| `packages/cli/src/docs.ts` | `substrate docs ingest` HTTP client | ✓ VERIFIED | Unchanged |
| `docs/data-planes.md` | Dataset list, refresh triggers, decided LightRAG layout | ✓ VERIFIED | Layout decided at `:78`; historical RAGFlow notes unchanged |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | --- | --- | ------ | ------- |
| `mcp.ts` `docs_search` | `searchDocs` (`docs-search.ts`) | `scopedDocsRefusal` → search | ✓ WIRED | Unchanged |
| `server.ts` `POST /docs/search` | `searchDocs` | route handler | ✓ WIRED | Unchanged |
| `searchDocsLightrag` | LightRAG retriever with dataset ids | `retrieve(lightrag, q, ids, fetch)` | ⚠️ ACCEPTED-IGNORED (override) | Ids accepted-ignored in `planes/lightrag.ts:498-510`; override recorded |
| `docs_ingest` / `POST /docs/ingest` | `checkIngestPage` gates | `docs-ingest.ts` ~844-862 | ✓ WIRED | Gates before backend branch |
| `POST /docs/merge-trigger` | dataset refresh + version record | `docs-datasets.ts` `recordVersion` | ✓ WIRED | Route `server.ts:2249`; `recordVersion` `:109-110` |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Search, ingest, and dataset gates pass their targeted tests | `bun test packages/mcp-server/src/docs-ingest.test.ts packages/mcp-server/src/docs-datasets.test.ts packages/mcp-server/src/docs-search.test.ts` | 180 pass, 1 skip, 0 fail, 756 expect() calls | ✓ PASS |
| Dataset scope is a no-op on the live plane | Static read of `planes/lightrag.ts:498-510` | `datasetIds` accepted-ignored; `void datasetIds` | ✓ AS DESIGNED (override recorded) |
| Registry/retention/trigger wiring intact | `grep` Step 4 (see table) | Retention 5, trigger store, merge-trigger route all present | ✓ PASS |

### Probe Execution

No `scripts/*/tests/probe-*.sh` files exist in this repository. Step 7c: SKIPPED (no probes declared or discovered).

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `packages/mcp-server/src/docs-search.ts` | ~1049 | Payload key `dataset_ids` could imply scoped retrieval | ✅ FIXED | Clarifying comment added: requested labels, not proof of scope |
| `docs/docs-search-ingest.md` | 56 | "each retrieved over explicit `dataset_ids`" describes the retired wire | ℹ️ Advisory | Out of Phase-25 scope; line 133 already states accepted-and-ignored. Flagged for the docs owner |
| `packages/mcp-server/src/planes/ragflow.ts` | — | Retired plane code kept and selectable | ℹ️ Info | Untouched per PLAN; fails closed via `ragflow-not-configured` |

### Human Verification Required

#### 1. G1 to G4 live gates

**Test:** Run each gate in `docs/runbooks/docs-proof.md` against the deployed LightRAG plane in an approved window: reachability and version probe, dataset discovery, one real ingest, one real docs_search served to a headless session.
**Expected:** Each gate's proof read passes; a real docs_search reply has the untrusted framing, at most 10 citations, snippets of at most 1,200 characters, and a note event listing the URLs.
**Why human:** Needs the deployed LightRAG service and operator approval. Not run here.

#### 2. Agent-skills refresh

**Test:** Confirm the substrate-skills-sync fast-forward is live and that the next merge trigger records a new `agent-skills` version.
**Expected:** With sync evidence, the version is recorded; without it, the pinned version serves degraded (pin-aged/`degradedDatasets` path).
**Why human:** Depends on the live VPS skills-sync unit.

## Gaps Summary

**Closed (criterion 1, dataset scope).** The explicit-scope clause is superseded by the LightRAG single-knowledge-base design (override recorded above). Output-shape clauses (SNIPPET_CAP, 10-cap, untrusted notice, note URLs, `failed()` empty result) verified in code and green in the trio. The note event's `dataset_ids` no longer reads as proof of scoped retrieval (comments at `docs-search.ts:5-9`, `:1049-1052`).

**Closed (criterion 3, dataset layout).** Layout decided and recorded: one shared LightRAG workspace; dataset names are labels (`docs/data-planes.md:78`). Registry, triggers, and five-version retention verified in code; trio green. Live skills-sync evidence stays operator-gated (human verification, not a gap).

**Not a gap (live proof).** G1 to G4 are operator-gated by the phase's own proof plan and the Phase 46 approvals. They are listed under human verification, not as gaps.

---

_Verified: 2026-11-28T00:00:00Z_
_Verifier: Claude (gsd-executor, Phase 25 gap-closure)_
_HEAD: cafc58e6_
_TSC/lint/format: union gate (orchestrator) — not run here_
