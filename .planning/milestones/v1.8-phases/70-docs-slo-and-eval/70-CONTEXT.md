# Phase 70: Docs SLO and eval - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Verification-refresh only: code shipped in PR #182 + PR #176; the 2026-11-19 record (HEAD ffacc938, 4/5 in code, criterion 5 partial on its live clause) is stale because HEAD has moved and covered files changed (RAGFlow removal, LightRAG orchestration, docs-ingest secret gate). No new behavior is planned — re-verify the four code-level truths at current HEAD and re-confirm the two live-only human items.
</domain>

<decisions>
## Auto-accepted recommendations

- **Re-run the read-only code verification at current HEAD:** criteria 1, 2, 4 carried; re-check criterion 3 wiring (thresholds → fabric_status → canary → staged timer) against the LightRAG-orchestration tree.
- **Treat the LightRAG/RAGFlow swap as the refresh's focus:** confirm SLO series, `docs-eval` live path, and canary entry still reference the live backend (`measureGoldenRecall`, `readSloReadings`, `runCanary`).
- **Keep both live-only items human-gated:** first live ingest + rank check (criterion 5 "the eval finds it"), and the host canary run with omp token scope (W3 route-scope).
- **Close or re-affirm the runbook drift notes from 70-SUMMARY:** re-rank flag, `substrate corpus reconcile`, sync-unit staging — check each against current main, fix text only if still wrong.

### Claude's Discretion
- Re-execution depth (read-only inspection vs re-running `bun test scripts/docs-eval.test.ts scripts/docs-golden.test.ts`); cite which was done.
- Whether the baseline (`scripts/docs-eval.baseline.json`, self-supervised 1.0) needs regeneration after the backend swap, or only a note.
</decisions>

<code_context>
## Reusable Assets
- `packages/corpus/src/eval.ts`, `eval-lexical.ts`, `eval-live.ts`, `slo.ts` — generator, offline retriever, live runner, thresholds.
- `scripts/docs-eval.ts`, `scripts/docs-golden.ts`, `scripts/docs-eval.baseline.json` — harness, canary entry (`--live --emit --fixtures`), baseline.
- `scripts/docs-lint.test.ts` — relative-link + level-1-title guards in `bun test`.
- `infra/vps/substrate-docs-canary.service` + `.timer` — staged daily 04:41 UTC unit (`SUBSTRATE_CORPUS=on`).
- `docs/runbooks/docs-rag-operations.md`, `docs/corpus-eval.md` — operator + eval docs.
</code_context>

<specifics>
- Since ffacc938: `ea2c802b`, `c7099ef0` (RAGFlow removal, LightRAG orchestration), `ab1fc338`, `9a50d240` touch the measured plane — these are the staleness delta.
- Unchanged expectations: `SLO_DEFAULTS` freshness 86400 s / recall5 0.6 / ingest 0.2 docs/s; canary cap 200 (`CANARY_GOLDEN_MAX_QUERIES`); timer staged, never installed.
</specifics>

<deferred>
- Live ingest rank check and host canary run stay deferred to an operator window; the refresh itself must stay read-only (no servers, timers, or installs started).
</deferred>
