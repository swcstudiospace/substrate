# Phase 26: Hindsight recall and Dragonfly cache - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Goal: gate-accepted memories are recallable across surfaces and repeated reads are cached, without either plane slowing the brief, hiding a fresh claim, or holding a credential outside `substrate.env`.
Code is shipped (PR #49) and rehearsal-green (9/9 PLAN truths; targeted `bun test` runs 177 + 80 pass). Both verifications (v1.3 2026-11-12, v1.8 2026-11-18) read `human_needed`: live G1–G4 plus the DOCS-07 headless proof were never run (operator-gated), and SC1 carries a WARNING — `SUBSTRATE_BRIEF_RECALL=enforce` awaits recall in the brief path up to 3 s against the 1.5 s budget (D26-05).
Out of scope: new implementation, new event kinds/surfaces, credential moves, any live topology change without operator approval.
</domain>

<decisions>
- Ship-no-code: accept rehearsal evidence as-is; remaining work is live proof plus one policy call, not re-implementation. (Rationale: no FAILED criterion and no BLOCKER in either verification.)
- Run runbook G1→G4 in order in an operator-approved window, then the DOCS-07 headless proof. (Rationale: the SC4 live portion is the only unverified behavior.)
- Settle the enforce-mode budget: accept the ≤3 s capped recall in enforce mode (default off stays compliant) or require recall fully out of the brief path per D26-05. (Rationale: unblocks the SC1 WARNING; owner-only policy call.)
- Accept generation-bump freshness (no 60 s claim TTL) and `rediss://` refusal as meeting the SC2/SC3 wording. (Rationale: stricter-or-equal behavior already covered by named tests.)
### Claude's Discretion
- Keep `SUBSTRATE_BRIEF_RECALL=off` default and `retain_extraction_mode: "chunks"` unchanged unless the owner directs otherwise.
- Do not retrofit `receipt_path` (code carries `source` = `source_event`); treat the "receipt_path or source" wording as satisfied by `source`.
</decisions>

<code_context>
- `packages/mcp-server/src/planes/hindsight.ts` — bank-in-path client, `bankForSurface` (`sub-<surface>`), chunks ensure, Result-returns.
- `memory-recall.ts` (fan-out, ≤4/bank, derived, untrusted notice) / `memory-retain.ts` (accepted+verified_persisted gate, sourced/redacted, idempotent `document_id`) / `memory-search.ts` merge.
- `cache.ts` — read-through `ReadThroughCache`, `memory-search: 600`, hits/misses/bypasses, Dragonfly-down bypass; `config.ts:2007` `parseRedisUrl` refusal.
- `brief.ts` + `recall-snapshot.ts:46` — brief never imports hindsight; enforce-mode await only at `brief.ts:310` (`BRIEF_RECALL_CAP_MS` 3000).
- `docs/runbooks/hindsight-cache-proof.md` (G1–G4 + rollback) + `docs/data-planes.md`; tests: `cache`/`memory-recall`/`memory-retain`/`hindsight`/`config`/`store-lock`.
</code_context>

<specifics>
- G1 reachability/version probe; G2 bank ensure + first live recall; G3 first live retain (gate-accepted, read back by `document_id`); G4 cache/topology + headless docs answer with `docs_search` URL readable from its event, cross-surface recall with source bank, second-brief cache hit, Dragonfly-down uncached equality.
</specifics>

<deferred>
- All G1–G4 execution and the DOCS-07 live proof (needs live Hindsight/Dragonfly, headless session, operator window).
- Enforce-mode budget policy decision (owner-only; executor must not assume it).
</deferred>
