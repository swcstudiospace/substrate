# Phase 49: Hindsight Graph Memory with Greptime Events - Plan

Goal: Re-verify that graph-linked memory and causal recall on `memory_search` remain present, wired, and stub-tested, carrying over the operator-gated live-ledger proof as human_needed.

Mode: refresh

Scope: Only `.planning/milestones/v1.5-phases/49-graph-memory/49-VERIFICATION.md`, plus stale path/wording fixes inside `.planning/milestones/v1.5-phases/49-graph-memory/` (CONTEXT.md frontmatter status, PLAN.md orchestrator-gate record path `.planning/phases/49-graph-memory/`). NO product code.

Steps:
1. Re-run targeted stub tests at execute time: `bun test packages/mcp-server/src/memory-graph.test.ts packages/mcp-server/src/mcp.test.ts` — expect 101 pass, 0 fail; confirms helpers (200-char cut, newest-5, nearest-first cap-5, empty-chain) and wiring (default-off byte-identical, budget race) without touching live ledger.
2. Re-run typecheck at execute time: `bunx tsc --noEmit` — expect exit 0; confirms `MemorySearchReply`/`MemorySearchPageReply` widening still compiles.
3. Doc-parity check at execute time: `grep -n "Graph-linked results" docs/memory-governance.md` and confirm section still documents both options, budgets, causal caveat, and no-schema-change; `grep -rn "49-graph-memory" .planning/milestones/v1.5-phases/49-graph-memory/PLAN.md` to locate the stale `.planning/phases/49-graph-memory/` record path for the wording fix.
4. Fix stale wording inside the phase dir only: update CONTEXT.md frontmatter status from "designed… not yet implemented" to implemented/verified-in-repo, and correct the stale `.planning/phases/49-graph-memory/` record path in PLAN.md orchestrator gates to `.planning/milestones/v1.5-phases/49-graph-memory/`; no product-code edits.
5. Rewrite `.planning/milestones/v1.5-phases/49-graph-memory/49-VERIFICATION.md` at execute time from fresh evidence of steps 1–3: 5/5 in-repo truths, `status: human_needed` carried over with the live-ledger check (`memory_search` with `graph_linked:true, causal:true` against live Greptime `agent_events`) recorded under human verification; NEVER contact live Postgres/Greptime.

Acceptance: `memory-graph.test.ts` + `mcp.test.ts` 101 pass 0 fail, `bunx tsc --noEmit` exit 0, docs section present, `49-VERIFICATION.md` `status: human_needed` with the live-ledger gate carried over as the sole human item (no silent pass).

AI-SPEC verdict: N/A — no new AI integration; this phase adds read-only ledger joins to an existing search tool.

Research note: Re-verification must confirm default-off replies are byte-identical, per-graph/per-session single bounded reads hold the 1000 ms race budget, and the live-ledger proof stays operator-gated (stub evidence only).

Patterns note: No new code; closest analog is the phase-46 ledger-budget read pattern (`readLedgerBounded`, per-distinct-key reads, `degraded` + `; `-joined reasons).
