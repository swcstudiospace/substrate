# Phase 26: Hindsight recall and Dragonfly cache - Plan

Goal: Re-prove shipped Hindsight recall + Dragonfly cache without new code, carrying human_needed forward unless live G1–G4, DOCS-07, and the enforce-budget policy call all close.

Mode: owner-validation

Scope: Only `.planning/milestones/v1.8-phases/26-hindsight-recall-and-dragonfly-cache/26-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/26-hindsight-recall-and-dragonfly-cache/`; NO product code, no credential moves, no topology changes.

Steps:
1. Re-confirm rehearsal evidence (read-only): run `cd packages/mcp-server && bun test src/cache.test.ts src/config.test.ts src/planes/hindsight.test.ts src/memory-recall.test.ts -t "recall\|redis\|Redis\|Dragonfly\|dragonfly\|claim\|cache"`; expect 80 pass / 0 fail baseline (177 + 80 full-file runs per CONTEXT as reference); record actual counts.
2. Re-verify retain/recall wiring and budget clause (read-only, no edits): check `service.ts:3353` gate (`accepted && verified_persisted`), `bankForSurface` = `sub-<surface>`, `brief.ts:310` enforce-only await with `BRIEF_RECALL_CAP_MS=3000`, default `SUBSTRATE_BRIEF_RECALL=off`, and `config.ts:2007` `parseRedisUrl` refusal; confirm SC1 WARNING (enforce ≤3 s vs 1.5 s budget, D26-05) still applies.
3. Attempt live G1–G4 runbook gates only in an operator-approved window (operator-gated): follow `docs/runbooks/hindsight-cache-proof.md` G1 reachability/version → G2 bank ensure + first live recall → G3 first live retain (gate-accepted, read back by `document_id`) → G4 cache/topology (second-brief cache hit on `/healthz` `cache.hits`, Dragonfly-down uncached equality); if no window, record each gate as skipped with reason, do not simulate.
4. Attempt DOCS-07 headless proof only with operator approval (operator-gated): headless session holding only substrate MCP answers a docs question with a `docs_search` source URL readable back from its event, plus cross-surface recall with source bank; if unavailable, record skipped with reason.
5. Settle enforce-budget policy call and rewrite `26-VERIFICATION.md` (sole write): ask owner to accept ≤3 s capped recall in enforce mode (default off stays compliant) or require recall fully out of the brief path per D26-05; then update frontmatter `status` honestly (`human_needed` carry-over if step 3/4 or policy remain open), SC1–SC4 table, spot-checks, and human-verification block; fix only stale paths/wording in the phase dir.

Acceptance: Targeted `bun test` set from step 1 passes (80 pass / 0 fail or documented delta, no new failures); no `tsc` regression claimed (no product code touched); `26-VERIFICATION.md` rewritten with honest `status: human_needed` carry-over while any of G1–G4, DOCS-07, or the enforce-budget decision remains operator/owner-gated, else `verified` only with live evidence attached.

AI-SPEC verdict: N/A — no new AI integration; phase is cache/recall plumbing verification plus operator-gated live proof.

Research note: Re-verification must confirm shipped wiring is unchanged (retain gate, `sub-<surface>` banks, read-through bypass, `parseRedisUrl` refusal, enforce-only capped recall), rehearsal tests still pass, and whether live G1–G4 + DOCS-07 + budget policy have closed since v1.8 verification (2026-11-18).

Patterns note: No new code; closest analog is prior rehearsal-only verification pattern (targeted `bun test` + static wiring checks + runbook-gated live proof deferred to operator).
