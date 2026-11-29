# Phase 46: LightRAG Hybrid RAG with Hindsight Context - Plan

Goal: Close VERIFICATION gaps on criteria 2/4/5 (all operator-gated live steps) and re-confirm criterion 1 with no regression.

Mode: gap-closure

Scope: Only `.planning/milestones/v1.5-phases/46-lightrag-hybrid/46-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.5-phases/46-lightrag-hybrid/`; NO product code (comparator scaffolding stays blocked on the T5 live export per D46-7; no live T5/T7/T8 run in this plan).

Steps:
1. Re-confirm criterion 1 pins read-only: read `packages/mcp-server/src/planes/lightrag.ts:59` (DEFAULT_QUERY_MODE hybrid), `packages/mcp-server/src/service.ts:6294` (context opt-in), `packages/mcp-server/src/docs-search.ts:242` (searchReplyStorable) and `:1005` (lightragFallback); record observed lines in 46-VERIFICATION.md.
2. At execute time run `bun test packages/mcp-server/src/docs-search.test.ts -t "docs_search context uses issued live authority"`; record pass/fail counts verbatim in 46-VERIFICATION.md (expect 24 pass per 2026-11-18 record; any failure is a regression, not a gap-closure).
3. Gap-closure check criterion 2 (T5 archive): search repo for a recorded archive checksum (`grep -rn "RAGFlow.*archive\|archive.*checksum\|SHA-256" .planning/milestones/v1.5-phases/46-lightrag-hybrid/`) and read STATE.md T5 approval/access lines; expected outcome: still NOT MET / human_needed (no live export runs without per-run operator approval and RAGFLOW_API_KEY/RAGFLOW_URL/RAGFLOW_DATASET_ID in environment, never in a file).
4. Gap-closure check criterion 4 (T3/T4/T7 parity): run `grep -rn "PARITY_GATE\|comparator" packages scripts infra` (expect no in-repo comparator; only unrelated `parity:check` in `scripts/parity-check.ts`); read-only confirm T3 amended Q8 pairing against `docs/skills-propose.md` sections "What is checked, and in what order" and "Duplicates"; expected outcome: still NOT MET / human_needed (T4 blocked on T5 export, T7 HARD_STOP).
5. Gap-closure check criterion 5 (T8 cutover/removal): confirm `packages/mcp-server/src/planes/ragflow.ts` still present (expected until removal approved) and confirm the RAG-dependent candidate list (25, 40, 42, 51 + any VERIFICATION naming a live RAGFlow call) without running any cutover, removal, or storage deletion; expected outcome: still NOT MET / human_needed.
6. Write `.planning/milestones/v1.5-phases/46-lightrag-hybrid/46-VERIFICATION.md` (new padded file; do not overwrite `VERIFICATION.md`): per-criterion table for criteria 1-6, required-artifacts table, human_verification list carried over (T5 archive, T4/T7 comparator+gate, T6 re-probe, LLM route, dependent-phase confirm, per-run approvals), honest `status: human_needed`, `score` line, and `re_verification.gaps_remaining` for any of 2/4/5 still unmet.

Acceptance: `bun test packages/mcp-server/src/docs-search.test.ts -t "docs_search context uses issued live authority"` passes with 0 failures; `46-VERIFICATION.md` written with `status: human_needed` carried over while any of criteria 2/4/5 or T6-T8 approvals remain operator-gated; no live RAGFlow/LightRAG call executed.

AI-SPEC verdict: N/A — Phase 46 integrates no new AI; it wires existing LightRAG/Hindsight retrieval and gates a dataset migration.

Research note: Re-verification must confirm criterion 1 pins and test counts at current HEAD, confirm criteria 2/4/5 gaps are unchanged (no archive, no comparator, ragflow.ts present), and carry over all six human_verification items where operator gates remain.

Patterns note: No new code; closest analog is the 2026-11-18 VERIFICATION.md re-verification structure (criterion table + human_verification frontmatter + gaps_remaining).
