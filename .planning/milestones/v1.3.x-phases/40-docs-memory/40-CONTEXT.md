# Phase 40: DOCS-MEMORY - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
One memory plane: cross-surface brief recall (D-D1), retirement of duplicate
memory MCPs (D-D3), weekly refresh of config-named mental models (D-D4).
Depends on P10. Live effect gated on operator env + approvals.
</domain>

<decisions>
- Auto-accept: keep D-D1 fan-out — bounded, cached, exempt from the 1200 ms
  brief budget, capped at 3000 ms (BRIEF_RECALL_CAP_MS).
- Auto-accept: keep narrowed D-D4 — weekly refresh of HINDSIGHT_MENTAL_MODELS
  via refresh endpoint, no `reflect` (owner accepted 2026-10-22, supersedes
  original weekly-reflect wording).
- Auto-accept: D-D3 retirement runs only after restore drill + operator
  approval; runbook records restore routes first, nothing retired in-repo.
- Auto-accept: cache key on gen:memory/gen:recall; no run-at-boot for refresh.
### Claude's Discretion
- Prefer re-verifying in-repo wiring over re-running live checks; live fan-out,
  7-day refresh, and drill stay operator-owned human verification items.
- Do not re-litigate the 1.5 s DOCS-04 wording; 3000 ms cap is decided.
</decisions>

<code_context>
- Reusable: packages/mcp-server/src/memory-recall.ts (recallAcrossBanks,
  fanOutBriefRecall), recall-snapshot.ts (cap, fanoutSnapshot),
  brief.ts (boundedRecall), service.ts (recallFanout), cache.ts (gen keys).
- Reusable: config.ts (loadMentalModelConfig), mental-model-refresh.ts
  (7-day unref'd timer, POST .../mental-models/{id}/refresh), index.ts wiring.
- Patterns: ledger note action memory.mental_model.refresh; runbook
  docs/runbooks/memory-mcp-retirement.md sections 1-3.
- Integration: HINDSIGHT_BANKS scoping; SUBSTRATE_BRIEF_RECALL=enforce gate.
</code_context>

<specifics>
- Criteria: (1) D-D1 fan-out VERIFIED in-repo; (2) retirement NOT MET,
  operator-gated; (3) narrowed refresh VERIFIED in-repo (VERIFICATION.md 2026-11-12).
- Live prerequisites unset on server: SUBSTRATE_BRIEF_RECALL, HINDSIGHT_BANKS,
  HINDSIGHT_MENTAL_MODELS; HINDSIGHT_BANK=ultrathink legacy/unread.
- Known: sub-grok-bot absent from 11-bank VPS list; Hermes supermemory has no
  configured integration; brief key omits bank set (300 s staleness on change).
</specifics>

<deferred>
- Operator: live fan-out under enforce, mental-model refresh ledger proof,
  restore drill + retirement approval, criterion-3 scope acceptance on record.
- Out of scope: executing retirement, setting server env, live Hindsight writes.
</deferred>
