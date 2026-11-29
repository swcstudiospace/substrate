# Phase 25: Docs search and ingest (RAG-backend) - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Docs Q&A flows through the substrate only: `docs_search` (MCP + `POST /docs/search`) cites RAG-backend answers; `docs_ingest` (MCP + `POST /docs/ingest` + `substrate docs ingest`) is fail-closed. Live plane is LightRAG (single knowledge base; RAGFlow deleted 2026-10-25, Phase 46 re-scope). Rehearsal tests run against `ragflow-fake.ts`; live G1–G4 gates need an operator-approved window per `docs/runbooks/docs-proof.md`.
</domain>

<decisions>
- Accept criterion-1 dataset-scope clause as superseded by the LightRAG single-KB design (record override/accepted debt), since scoping holds only on the removed RAGFlow path — unblocks the waiver without code.
- If scope is required live, re-scope criterion 1 to a LightRAG workspace/per-dataset design with a new test — avoids pretending the current wire is scoped.
- Keep G1–G4 live gates operator-gated human verification, not gaps — matches the phase proof plan and Phase 46 approvals.
- Fix the `note`-event `dataset_ids` wording so it is not read as proof of scoped retrieval — removes the misleading signal flagged in verification.
- Resolve the criterion-3 LightRAG dataset layout (one workspace per dataset vs one shared) and update `docs/data-planes.md` — unblocks the SC3 warning.

### Claude's Discretion
- Prefer the override/debt record over building per-dataset workspaces unless the owner demands scoping; no workspace design exists in code today.
- Leave retired `planes/ragflow.ts` fallback untouched (fails closed via `ragflow-not-configured`); removal is out of scope.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/docs-search.ts` (citation shape, `SNIPPET_CAP=1200`, 10-cap, untrusted notice, `failed()`); `docs-ingest.ts` (six refusals, redaction, `stripRemoteImages`, hash idempotency); `docs-datasets.ts` (triggers, retention 5, `skills-sync-not-live` degrade); `planes/lightrag.ts` (~466-478 accepted-ignored ids); `ragflow-fake.ts`; `packages/cli/src/docs.ts`; `server.ts` routes + `POST /docs/merge-trigger`.
- Patterns: shared `checkIngestPage` gates before backend branch; explicit `dataset_ids` on RAGFlow wire, clamp `page_size ≤ 10`.
- Integration: Phase 18 redactor, Phase 22 skills-sync fast-forward → agent-skills refresh; `docs/data-planes.md` (historical, layout undecided).
</code_context>

<specifics>
- Gap 1 (criterion 1, waived): LightRAG `retrieve` accepts-and-ignores `datasetIds`; ids only key pins + note payload (`docs-search.ts` ~1050-1120, ~1125). Missing: owner override/debt record, or re-scoped criterion + test, or workspace design.
- Gap 2 (criterion 3, warning): registry/triggers/retention verified in code + 166 tests pass; missing: LightRAG layout decision + live skills-sync evidence.
- Human gates G1–G4: probe, dataset discovery, real ingest (planted-secret refusal + round-trip), headless-session cited answer with ≤10 citations and note URLs.
</specifics>

<deferred>
- Live G1–G4 execution to an operator-approved window; agent-skills merge-trigger version evidence on the VPS.
- Retired-plane cleanup and any per-dataset LightRAG workspace build-out.
</deferred>
