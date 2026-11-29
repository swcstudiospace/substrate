# Phase 49: Hindsight Graph Memory with Greptime Events - Context

Gathered: 2026-11-28
Status: Ready for planning
Classification: owner-gated (c) — code shipped, 5/5 in-repo verified; live ledger proof operator-gated

<domain>
Graph-structured Hindsight memory built from Greptime `agent_events`: `memory_search` gains opt-in `graph_links` (per-graph newest events) and `causal_chain` (preceding session events). Causal = session order, not proven cause. Accepted as debt 2026-10-23; live ledger proof open.
</domain>

<decisions>
- Keep both options default-off and read-only; replies without them byte-identical (preserves existing callers).
- No schema/kind/tool change; causality reuses `source_event`, `session_id`/`graph_id`, `ts`+`id` order (live `agent_events` recreate needs operator).
- Keep 1000 ms per-read budget as race + caps (5 linked, 200 causal window, 8 graphs/sessions per search); drop part + `degraded` reason (bounds latency).
- Keep causal caveat in notice/docs: chain is "what preceded", not proof of cause (honesty, SOTA-05 acceptance).
- Keep ledger+index only; no Hindsight metadata change (replace-upserts would rewrite retained docs).
### Claude's Discretion
- Re-verify via stub tests only; do not contact live ledger (operator-gated). Note ROADMAP path staleness (`phases/49-graph-memory/` vs `milestones/v1.5-phases/49-graph-memory/`) as doc fix.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/memory-graph.ts` (`reduceEvent` redact+cut 200, `graphLinks`, `causalChain`, LINKED_EVENTS=5, CAUSAL_WINDOW=200); `service.ts` `readLedgerBounded`/`ledgerLinks`/paged merge; `mcp.ts:887-918` zod options + passthrough.
- Patterns: one ledger read per distinct graph/session (never per entry); summary-only `readRecentEvents` newest-first; reason join with `; `.
- Integration: `GreptimeClient.readRecentEvents` → `graph_links`/`causal_chain`; docs `docs/memory-governance.md:581-590`; tests `memory-graph.test.ts` + `mcp.test.ts` (101 pass in-repo).
</code_context>

<specifics>
- Live proof (human): `memory_search` with `graph_linked:true, causal:true` against live Greptime for known graph/session; expect 5 newest graph events newest-first, ≤5 preceding session events nearest-first, no timeout-degraded read.
- Not run here: typecheck, full suite, phase-close, live Postgres/Greptime (refused/operator-gated per VERIFICATION 2026-11-12).
</specifics>

<deferred>
- `memory_search` writer/kind filters (parser drops them); graph-linked Hindsight recall (no graph field); true-cause field (needs operator table recreate); threading abort signal through `sql`/`send`.
</deferred>
