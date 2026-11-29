---
phase: 70-docs-slo-and-eval
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 4/5 success criteria hold in code (1, 2, 4 re-run green this pass; 3 and 5 re-verified by inspection at HEAD cafc58e6; 5 partial: golden case verified at the canary cap, "the eval finds it" is live-only)
behavior_unverified: 0
overrides_applied: 0
covered_files: [".planning/milestones/v1.8-phases/70-docs-slo-and-eval/70-CONTEXT.md", ".planning/milestones/v1.8-phases/70-docs-slo-and-eval/70-SUMMARY.md", "docs/corpus-eval.md", "docs/runbooks/docs-rag-operations.md", "infra/vps/substrate-docs-canary.service", "infra/vps/substrate-docs-canary.timer", "packages/corpus/src/slo.ts", "packages/mcp-server/src/fabric/status.ts", "scripts/docs-eval.baseline.json", "scripts/docs-eval.test.ts", "scripts/docs-eval.ts", "scripts/docs-golden.test.ts", "scripts/docs-golden.ts", "scripts/docs-lint.test.ts"]
covered_digest: "v3:sha256:402147ab65e2f983e153245e47fa6eb40cd9486c40361efb667d057e98a62e77"
re_verification:
  previous_status: human_needed
  previous_score: 4/5 in the 2026-11-19 record at ffacc938; criterion 5 partial, W-cap and W1 closed by a7cab351
  gaps_closed: []
  gaps_remaining:
    - "Criterion 5, 'the eval finds it' clause: no offline run and no recorded live run shows each new runbook question at rank 5 or better. Live-only; listed under human_verification."
    - "Runbook drift (new this pass): docs/runbooks/docs-rag-operations.md step 6 still says 'nothing in this checkout reads SUBSTRATE_DOCS_RERANK' and waits for the re-rank implementation, but packages/mcp-server/src/config.ts loadDocsReflectSettings now reads SUBSTRATE_DOCS_RERANK (off/shadow/on) with reflect tests in docs-search.reflect.test.ts. The runbook note is stale; fixing the runbook text is out of scope for this verification-only refresh (no product docs touched) — flagged for the docs owner."
  regressions: []
human_verification:
  - test: "After a first live ingest of this checkout's docs under SUBSTRATE_DOCS_EVAL_REPO, run `SUBSTRATE_TOKEN=<bearer> bun scripts/docs-eval.ts --live <URL>` and read the rank of each runbook question."
    expected: "The questions for docs/runbooks/corpus-ingest.md, corpus-sync.md and docs-rag-operations.md appear in the run and the eval finds each at rank 5 or better."
    why_human: "Needs a live server, an ingested corpus and an operator window. This closes the 'the eval finds it' clause of criterion 5."
  - test: "On the host, after the drop-in is installed (SUBSTRATE_CORPUS=on, SUBSTRATE_DOCS_CANARY=1, the attested manifest, and an omp token that may read GET /corpus/status): run `systemctl start substrate-docs-canary.service` and read the journal."
    expected: "Lines `golden recall@5 <v> over <n> questions`, `corpus freshness <s> s` and `ingest <r> documents per second`. The unit fails when any of the three is past its objective."
    why_human: "Live production server and host timer. /corpus/status is repo-gated and refused to scoped callers (route-policy.ts), so the omp token scope decides whether freshness is read at all (W3, unchanged)."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 70: Docs SLO and eval - Verification Report

**Phase Goal:** Measurement and guards: a self-supervised golden set, an offline CI harness, SLO series and thresholds, a docs lint and the operator runbook.
**Verified:** 2026-11-28
**Status:** human_needed
**HEAD:** cafc58e6 (working tree: only `packages/mcp-server/src/notion*.ts`, `scripts/dispatcher-driver.py`, `scripts/lane-a-e2e.ts` modified — none touch the docs-eval/canary tree)
**Re-verification:** Yes. Refresh of the 2026-11-19 record (HEAD ffacc938) at current HEAD across the LightRAG-orchestration tree.

## Method

Two named test invocations this pass (per plan step 1) plus read-only inspection for steps 2-4. No servers, timers, or installs started; no product code touched.

## Goal Achievement

### Success criteria (ROADMAP Phase 70)

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | `generateGolden` derives queries from titles and headings; `scoreRun` computes recall at k, MRR, latency; `docs-eval` runs live with `--execute`-era flags and offline otherwise | ✓ VERIFIED (re-run) | `bun test scripts/docs-eval.test.ts scripts/docs-golden.test.ts`: 83 pass, 0 fail, 645 expect() calls |
| 2 | Offline harness (lexical retriever over a fixture corpus) runs in `bun test` and fails on ranking, de-dup or re-rank regressions | ✓ VERIFIED (re-run) | Same 83/0 run; offline fixture suites green |
| 3 | SLO metric series and thresholds; `fabric_status` and the canary report a breach; the staged canary timer runs `docs-eval` | ✓ VERIFIED IN CODE (live run not observed) | See "Criterion 3" below |
| 4 | Docs lint: relative links and level-1 titles in `docs/` and `.planning/` | ✓ VERIFIED (re-run) | `bun test scripts/docs-lint.test.ts`: 23 pass, 0 fail, 40 expect() calls |
| 5 | Operator runbook covers deploy, first ingest, timers, rollback, proof commands; this milestone's documents are in the corpus with a golden case each, and the eval finds it | ⚠️ PARTIAL | Golden case at the canary cap: ✓ VERIFIED IN CODE. Runbook sections present (with one new drift note, see below). "The eval finds it": live-only, not observed |

**Score:** 4/5 criteria hold in code. Criterion 5 is partial on its live clause only.

## Criterion 3: verified in code at cafc58e6

- **Thresholds.** `packages/corpus/src/slo.ts`: `SLO_DEFAULTS` = freshness 86_400 s, recall5 0.6, ingest 0.2 docs/s (`SLO_DEFAULTS` line 16 confirmed); `sloBreaches` treats a `null` reading as no breach, exact-on-threshold holds.
- **fabric_status.** `packages/mcp-server/src/fabric/status.ts:75-88` `corpusRow` runs the same `sloBreaches` over the readings and reports `degraded` naming the breached objectives.
- **Timer.** `infra/vps/substrate-docs-canary.timer` fires daily at 04:41 UTC (staged, not installed; `Persistent=true`). Re-confirmed.
- **Service command.** `infra/vps/substrate-docs-canary.service` ExecStart is `bun scripts/docs-eval.ts --live --emit --fixtures fixtures/docs-golden`, with `Environment=SUBSTRATE_CORPUS=on` (W1 stays closed for the staged unit) and `ConditionPathExists` on `scripts/docs-eval.ts`.
- **Entry parsing.** `scripts/docs-eval.ts` `parseArgs`/`canaryIo`/`runCanary` wiring intact: `measureGoldenRecall` asks at `CANARY_GOLDEN_MAX_QUERIES = 200` (docs-eval.ts:80, used at :471); `runCanary`/`readSloReadings` imported from `scripts/docs-golden.ts` (:62).
- **Live-backend references.** `rg` over `scripts/` + `packages/corpus/src/` confirms `measureGoldenRecall`, `readSloReadings`, `runCanary`, `CANARY_GOLDEN_MAX_QUERIES` all present and wired (docs-eval.ts:443-444,466-471; docs-golden.ts:351,547,724,817-824). The staleness delta (RAGFlow removal / LightRAG orchestration) did not sever the eval→live-backend references.
- **Not observed:** no canary run, no drop-in installed, no timer enabled — operator steps by design.

## Criterion 5: golden case at the canary cap; "the eval finds it" not

- **Cap.** `scripts/docs-eval.ts:80` `CANARY_GOLDEN_MAX_QUERIES = 200`; `LIVE_MAX_QUERIES` (500) still exists as the default `maxQueries` for ad-hoc live runs (:401) but the canary path uses the 200 cap (:471). `scripts/docs-golden.test.ts:87` builds the runbook question set with `generateGolden(scan.docs, { maxQueries: CANARY_GOLDEN_MAX_QUERIES })` — the exact cap the canary samples. W-cap stays closed.
- **Coverage.** `collectLocalDocuments(REPO_ROOT, DEFAULT_EVAL_REPO)` with `DEFAULT_EVAL_REPO = "swcstudiospace/agent-substrate"`; `NEW_RUNBOOKS` lists `docs/runbooks/corpus-ingest.md`, `corpus-sync.md`, `docs-rag-operations.md`; the test asserts each path is scanned and has a question whose `expected`/`alsoExpected` is `swcstudiospace/agent-substrate:<runbook>`. All green in the 83/0 run.
- **Baseline.** `scripts/docs-eval.baseline.json` (self-supervised 1.0: 93 queries, recall 1.0 across the board) needs no regeneration: the backend swap changes the live plane, not the committed offline baseline, and the offline suites pass against it. Note only, per plan discretion.
- **"The eval finds it" (not verified).** No offline run covers the runbooks (fixture corpus) and no live run has happened. Human-gated.

## Runbook drift check (text-only, step 4)

- **Re-rank flag — DRIFT FOUND (new).** `docs/runbooks/docs-rag-operations.md:120` says "Nothing in this checkout reads `SUBSTRATE_DOCS_RERANK` ... Do not follow the steps below." That was true at ffacc938 but is now stale: `packages/mcp-server/src/config.ts:1591` `loadDocsReflectSettings` reads `SUBSTRATE_DOCS_RERANK` (off/shadow/on, default off) and `packages/mcp-server/src/docs-search.reflect.test.ts` covers the modes. The runbook's gate ("until that grep finds a reader") is now satisfied, but updating the runbook's steps is a docs-owner decision — recorded here as a gap, not fixed (verification scope is the phase dir only).
- **`substrate corpus reconcile` — no drift.** Exists in `packages/cli/src/corpus/watch-commands.ts` (handlers + tests), and the runbook references it correctly.
- **Sync-unit staging — no drift.** Runbook step 5's staging note matches the staged (never installed) canary timer confirmed above.
- **Live-only items carried:** (a) first live ingest + rank check `SUBSTRATE_TOKEN=<bearer> bun scripts/docs-eval.ts --live <URL>` (rank ≤5 per runbook question); (b) host canary `systemctl start substrate-docs-canary.service` with omp token scope (W3 route-scope unchanged — `/corpus/status` repo-gated).

## Human Verification Required

See the frontmatter `human_verification` list: the live ingest and rank check (criterion 5 "the eval finds it") and the host canary run with the `omp` token scope (criterion 3, W3).

## Gaps Summary

No blocking gap in code and no regressions (83/0 + 23/0 at HEAD cafc58e6). Status is `human_needed`: the two live clauses (ingest rank check, host canary run) require an operator window, plus one new docs-drift note (re-rank reader landed; runbook step 6 text stale) for the docs owner.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_
_HEAD: cafc58e6_
