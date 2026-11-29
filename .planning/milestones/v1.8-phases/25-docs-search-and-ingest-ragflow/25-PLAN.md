# Phase 25: Docs search and ingest (RAGFlow) - Plan

Goal: Close the two concrete verification gaps (criterion-1 dataset-scope override/debt record + note wording; criterion-3 LightRAG layout decision) and leave G1–G4 as operator-gated human verification.

Mode: gap-closure

Scope: Only `.planning/milestones/v1.8-phases/25-docs-search-and-ingest-ragflow/25-VERIFICATION.md` plus stale path/wording fixes in `packages/mcp-server/src/docs-search.ts` (note-event `dataset_ids` wording only), `docs/data-planes.md` (LightRAG layout decision), and the override/debt record location named in Step 1; NO other product code; retired `planes/ragflow.ts` fallback untouched; NO per-dataset LightRAG workspace build-out.
Steps:
1. Record criterion-1 override: add an override/debt entry accepting the dataset-scope clause as superseded by the LightRAG single-KB design (RAGFlow path removed 2026-10-25), referencing `packages/mcp-server/src/planes/lightrag.ts` ~466-478 accepted-ignored ids; check at execute time with `grep -n "datasetIds" packages/mcp-server/src/planes/lightrag.ts`.
2. Fix `note`-event wording in `packages/mcp-server/src/docs-search.ts` ~1125 so `dataset_ids` is not read as proof of scoped retrieval (comment + payload key wording, e.g. `requested_dataset_ids` or clarifying comment); check at execute time with `grep -n "dataset_ids" packages/mcp-server/src/docs-search.ts`.
3. Resolve criterion-3 LightRAG dataset layout (one workspace per dataset vs one shared) per owner decision in CONTEXT, and update `docs/data-planes.md` to match; check at execute time with `grep -n -i "lightrag.*workspace\|layout.*decided\|not decided" docs/data-planes.md`.
4. Re-verify registry/triggers/retention wiring unchanged: `grep -n "DATASET_TRIGGERS\|DATASET_VERSION_RETENTION\|skills-sync-not-live" packages/mcp-server/src/docs-datasets.ts` and `grep -n "merge-trigger" packages/mcp-server/src/server.ts`.
5. Re-run targeted tests at execute time: `bun test packages/mcp-server/src/docs-ingest.test.ts packages/mcp-server/src/docs-datasets.test.ts packages/mcp-server/src/docs-search.test.ts` (expect 166 pass, 0 fail).
6. Carry over human gates G1–G4 (`docs/runbooks/docs-proof.md`), agent-skills merge-trigger version evidence, and SC3 live skills-sync evidence as `human_needed` in `verification.status`; do NOT execute live gates in this phase.

Acceptance: `bun test` trio passes 166/0; `grep` checks in Steps 1–4 show override recorded, note wording fixed, `docs/data-planes.md` matches the layout decision, registry/retention wiring intact; `verification.status` is honest (`gaps_closed` only if override + wording + layout decision all recorded, else `gaps_found` with remaining items), with G1–G4 and live skills-sync carried over as human_needed.

AI-SPEC verdict: N/A — none of these gaps integrates a new AI; no AI-SPEC.md. The work is an override/debt record, a misleading-signal wording fix, and a docs layout decision.

Research note: Re-verification must confirm (a) criterion-1 output-shape clauses still hold (SNIPPET_CAP=1200, 10-cap, untrusted notice, note event, `failed()` empty result), (b) criterion-2 six refusals + redaction + idempotency gates run before both backends, (c) criterion-3 triggers/retention intact, and (d) live G1–G4 + skills-sync evidence remain operator-gated per `docs/runbooks/docs-proof.md`.

Patterns note: Closest analog is the existing `failed()`/refusal shape in `docs-search.ts` / `docs-ingest.ts` and the `recordVersion` retention pattern in `docs-datasets.ts`; no new code patterns.
