# Phase 63: Corpus Atlas - Plan

Goal: Re-verify the three closed gaps stayed closed and carry the Postgres/live-LightRAG checks plus the metadata-only refresh-policy question to owner-gated human verification.

Mode: owner-validation

Scope: Only `.planning/milestones/v1.8-phases/63-corpus-atlas/63-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/63-corpus-atlas/`; NO product code (the three stale name-format references in `packages/corpus/src/names.ts` header, `docs/docs-plane.md:168`, `docs/runbooks/docs-rag-operations.md:170` and the refresh-policy re-send behavior are proposed follow-ups pending the owner decision, not touched here).

Steps:
1. Re-run the corpus suite at execute time: `bun test --timeout 60000 packages/mcp-server/src/corpus/` — expect 410 pass, 23 skip (live-Postgres blocks), 0 fail.
2. Re-run the adjacent suites the last verification read statically: `bun test packages/corpus/src/names.test.ts packages/cli/src/corpus/ packages/mcp-server/src/index-archive-spec.test.ts packages/mcp-server/src/rollback-compat.test.ts` — expect all pass.
3. Re-confirm Gap A (cross-collection rename) wiring by static read at execute time: `sed -n '71,115p' packages/mcp-server/src/corpus/plan.ts` shows two-pass pairing with `renamedFromRepo`; `grep -n "renamedFromRepo" packages/corpus/src/protocol.ts packages/cli/src/corpus/client.ts packages/cli/src/corpus/ingest.ts` shows declaration, validation, and old-row removal.
4. Re-confirm Gap B (archive + operator gate) wiring by static read at execute time: `sed -n '213,241p' packages/mcp-server/src/index-archive-spec.ts` lists `corpus_documents`; `sed -n '3167,3170p' packages/mcp-server/src/index-store.ts` resets identity; `grep -n "operator-required" packages/mcp-server/src/corpus/service.ts` shows the 403 gate; `grep -n "corpus_retrievals\|corpus_feedback" packages/mcp-server/src/index-store.migrate-contract.test.ts` shows the exclusion list holds only retrievals and feedback.
5. Re-confirm Gap C (corpus name as `file_sources`) wiring by static read at execute time: `grep -n "corpusDocumentName" packages/corpus/src/names.ts packages/mcp-server/src/corpus/ingest.ts` and `grep -n "file_sources" packages/mcp-server/src/planes/lightrag-bulk.ts` show name construction through send path.
6. Confirm the three stale name-format WARNINGs are unchanged (evidence for the owner decision, no edit): `grep -n "corpus:" docs/docs-plane.md docs/runbooks/docs-rag-operations.md` and `sed -n '1,20p' packages/corpus/src/names.ts` — expect sha-only format in docs and first-send wording in header.
7. Record the owner refresh-policy decision (freeze plane name at first send + fix docs, or re-send on fact change) and carry all live checks (archive restore with `SUBSTRATE_TEST_PG_URL`, 23 skipped store tests, live LightRAG long-name send, live deploy/ingest/route-diff/adapter/migration-35 rehearsal) as `human_needed` in `verification.status`; do NOT execute live gates in this phase.

Acceptance: Steps 1–2 suites pass with the same counts (corpus 410/0, 23 live-Postgres skips); Steps 3–5 greps show closed-gap wiring intact; Step 6 confirms stale refs unchanged; `verification.status` stays honest `human_needed` with the refresh-policy owner decision and all live checks carried over as human verification.

AI-SPEC verdict: N/A — no new AI integration; the corpus bulk path sends to the existing LightRAG plane, no AI-SPEC.md. Do not create AI-SPEC.md.

Research note: Re-verification must confirm (a) rename pairing still two-pass with `renamedFromRepo` end to end, (b) `corpus_documents` still archived with identity restore and `corpus_ingest` still operator-only, (c) plane name still carries kind/tier/commit as `file_sources`, (d) no regressions in tombstone/idempotency/resume behavior, and (e) the only open items remain the owner refresh-policy decision and service-dependent live checks.

Patterns note: No new code; closest analogs are the existing tombstones-first phasing under one lock, rename-by-sha with `renamedFromRepo`, and the `recordVersion`-style manifest patterns already verified in code.
