# Phase 66: Docs Reflect - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

The docs RAG improves with use: remembers retrievals, learns feedback, prefers current documents, writes digests, reports unanswered queries (REFLECT-01..05; shipped PR #184, PARTIAL; depends on Phase 63 manifest).
1. Retrieval telemetry: `SUBSTRATE_DOCS_TELEMETRY=on` appends bounded redacted rows (query hash, capped text, keys+scores, backend) to `corpus_retrievals` (migration step 38), with retention sweep.
2. `docs_feedback` (MCP + `POST /docs/feedback`): helpful/unhelpful/stale/wrong/duplicate per document key, audited, admission-limited, idempotent per session+document.
3. `scoreDocument` pure (tier/kind/recency/supersession/feedback); `SUBSTRATE_DOCS_RERANK` off (default) / shadow (records) / on (applies).
4. Supersession: newer sha of same path, live doc vs `milestones/` archive, explicit `superseded-by` marker; citations carry `stale` + `superseded_by`.
5. `substrate corpus reflect` writes one digest per repo (STATE+ROADMAP+PROJECT.md, deterministic) into docs plane, retains in Hindsight with `document_id` replace; `corpus status --gaps` lists unanswered queries.
Out of scope: Hindsight reflect/mental-models (D66-2, pin 0.9.1), changing flag defaults, scheduler for reflect, phase 63 live ingest.
</domain>

<decisions>
## Auto-accepted recommendations
- Treat the 2026-11-23 VERIFICATION.md (`human_needed`, 4/5 code-verified, 226+5 tests pass) as current; 2026-11-11 closure already closed repo-buildable risks (stacking, bound, shadow read, retry, loop test).
- No code changes: criteria 1-4 met in code+tests; criterion 5 met in code+tests with only its live half outstanding.
- OWNER-GATE: criterion 5 live run stays human — `substrate corpus reflect --execute` against live LightRAG+Hindsight, `status --gaps` after real traffic, Postgres telemetry/store test with `SUBSTRATE_TEST_PG_URL`. Needs operator-approved window; nothing here can verify it from a checkout.
- Keep `off` defaults and no scheduler; wiring an agent/hook to `docs_feedback` is an operator decision, not a planning default.

### Claude's Discretion
- If the operator defers the live run again, carry `human_needed` forward rather than replanning code; doc wording nit (`best: null` vs "best 0") may ride along free.
</decisions>

<code_context>
## Reusable assets / patterns / integration points
- `packages/mcp-server/src/corpus/telemetry.ts` (`retrievalRowOf`, `RetrievalRecorder`, 2 s budget) + `reflect-store.ts` (`appendRetrieval`, `sweepRetrievals`, `gaps`, `shadowReport`, `feedbackCounts` per-surface) + migration step 38 (+ step 46 `superseded_by_path`).
- `packages/corpus/src/authority.ts` (`scoreDocument`) + `supersession.ts` (`detectSupersession`) + `reflect.ts` (`buildDigest`, `digestSessionOf`) + `mcp-server/src/corpus/rank.ts` (`reflectCitations` off/shadow/on) + `authority-index.ts` (30 s snapshot, 60 s feedback cache, fail-open).
- `reflect-service.ts` (`docsFeedbackReply`, `corpusReflectReply`, `corpusGapsReply`) + `digest-retain.ts` (governed `corpus-digest:` retain, replace) + `docs-search.ts` (telemetry + rerank hooks preserved across LightRAG swap) + `cli/src/corpus/reflect.ts` (dry-run unless `--execute`).
- `docs/corpus-reflect.md` operator page; `flag-registry.ts` (`SUBSTRATE_DOCS_TELEMETRY`, `SUBSTRATE_DOCS_RERANK`, `SUBSTRATE_DOCS_GAP_SCORE`).
</code_context>

<specifics>
## Human verification steps (operator window only)
1. Live reflect: configure `SUBSTRATE_CORPUS` + LightRAG + Hindsight, run `corpus reflect --execute`; expect one digest/repo in docs plane, Hindsight retain with replace, no duplicate on second run.
2. Live gaps: after real searches with telemetry on, run `corpus status --gaps`; expect rows (query hash, count, best score, redacted text) for unanswered queries.
3. Live Postgres: run `reflect-store.test.ts` with `SUBSTRATE_TEST_PG_URL` (or telemetry against migrated Postgres); expect one bounded row/search, expired rows swept.
</specifics>

<deferred>
## Deferred / not doing
- No test/timing runs in this step (read-only discuss); targeted suites belong to plan execution.
- No live LightRAG/Hindsight/Postgres runs, no flag flips, no migration rehearsal (steps 38/46 per rollback-compat runbook) from here.
- No shared-cache redesign for the 30 s/60 s per-process bound (accepted design); no CLI shadow-report rendering.
</deferred>
