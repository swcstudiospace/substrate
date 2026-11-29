---
phase: 49-graph-memory
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 5/5 must-haves verified in-repo; live ledger proof not run (human)
behavior_unverified: 0
overrides_applied: 0
covered_files: [".planning/milestones/v1.5-phases/49-graph-memory/PLAN.md", ".planning/milestones/v1.5-phases/49-graph-memory/CONTEXT.md", "docs/memory-governance.md", "packages/mcp-server/src/mcp.test.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/memory-graph.test.ts", "packages/mcp-server/src/memory-graph.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "refresh: re-verified at cafc58e6; no product-code changes"
human_verification:
  - test: "Run memory_search with graph_linked: true and causal: true against the live Greptime agent_events ledger for a graph and session with known events."
    expected: "graph_links lists each returned graph's five newest events (newest first); causal_chain lists up to five preceding session events (nearest first); no read times out under the 1000 ms budget."
    why_human: "Only the ledger stub was exercised in-repo. Live ledger results and latency are operator-gated and were not run here; live Postgres/Greptime was never contacted."
---

# 49-VERIFICATION: Graph-linked memory and causal recall from Greptime events

**Phase Goal:** Hindsight memory is graph-structured and built from Greptime events, with causal recall.
**Verified:** 2026-11-28 (refresh re-verification at HEAD `cafc58e6`)
**Status:** human_needed
**Re-verification:** Yes (refresh of the 2026-11-12 `VERIFICATION.md` record; 5/5 in-repo truths re-observed fresh, live-ledger proof carried over)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| - | ----- | ------ | -------- |
| 1 | `memory_search` returns graph-linked results (ROADMAP SC1) | ✓ VERIFIED | `mcp.ts:887` declares `graph_linked`; `service.ts:1414-1437` reads one ledger graph per distinct `graph_id` and adds `graph_links`; `mcp.test.ts` graph-linked cases passed (101 pass run) |
| 2 | Recall uses causal (ROADMAP SC2) | ✓ VERIFIED | `mcp.ts:891-894` declares `causal` ("not proof of cause"); `service.ts:1449` attaches `causal_chain` from one session read per session via `causalChain` (`memory-graph.ts:77-83`); `mcp.test.ts` causal cases passed |
| 3 | Pure helpers: summary cut at 200, newest five per graph, nearest-first causal chain capped at five, empty for unknown source (PLAN U1) | ✓ VERIFIED | `memory-graph.ts:14` (LINKED_EVENTS=5), `:16` (CAUSAL_WINDOW=200), `:47-57` reduceEvent redacts then cuts at 200, `:60-72` graphLinks newest-five, `:77-83` causalChain returns `[]` when source absent; `memory-graph.test.ts` passed |
| 4 | Wiring: no new keys without options; hanging ledger read released at its budget with a reason (PLAN U2) | ✓ VERIFIED | Default-off byte-identical (`mcp.ts:918` passthrough; no `graph_links`/`causal_chain` keys without options per `mcp.test.ts` default-off case); budget race `service.ts:1376` (`readLedgerBounded`, 1000 ms); hanging-read test passed |
| 5 | Docs describe the two options, budgets, causal caveat, no schema change (PLAN U3) | ✓ VERIFIED | `docs/memory-governance.md:581-590` ("Graph-linked results and causal recall": both options default false, 200-char cut, newest-5 / nearest-first-5, 1000 ms budget, 8-graph/8-session caps, causal "not a stored edge" / "not proof of cause", no schema/kind/tool change) |

**Score:** 5/5 truths verified; 0 present-but-behavior-unverified. The one live check is under Human Verification.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/memory-graph.ts` | pure helpers (U1) | ✓ VERIFIED | Exists; exports reduceEvent, graphLinks, causalChain, LINKED_EVENTS, CAUSAL_WINDOW |
| `packages/mcp-server/src/memory-graph.test.ts` | helper tests | ✓ VERIFIED | Exists (3.3K); run 2026-11-28; passes (101 across both files, 0 fail, 470 expect() calls) |
| `packages/mcp-server/src/mcp.ts` | `memory_search` options | ✓ VERIFIED | `:852` tool description; zod params `:887` (`graph_linked`), `:891-894` (`causal`); passthrough `:918` |
| `packages/mcp-server/src/service.ts` | ledger reads, links, degraded reasons | ✓ VERIFIED | `readLedgerBounded` `:1376`; `ledgerLinks` `:1414`; per-graph read `:1424`, per-session read `:1429`; `graphLinks` `:1437`, `causalChain` `:1449`; paged merges `:3473`/`:3504` |
| `packages/mcp-server/src/mcp.test.ts` | wiring tests | ✓ VERIFIED | Exists (73.2K); run 2026-11-28; passes |
| `docs/memory-governance.md` | docs (U3) | ✓ VERIFIED | Section at `:581-590`, both options + budgets + caps + causal caveat + no-schema-change |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `mcp.ts` memory_search | `service.ts` memory search | `{ graphLinked, causal }` (mcp.ts:918) | ✓ WIRED | Options reach the service |
| `service.ts` ledgerLinks | `GreptimeClient` ledger reads | `readLedgerBounded` (service.ts:1376) | ✓ WIRED | One read per distinct graph/session, 1000 ms budget |
| `service.ts` | `memory-graph.ts` | import (service.ts:152), used at 1437 and 1449 | ✓ WIRED | |
| `memory-graph.ts` reduceEvent | `redact` | memory-graph.ts:47-57 | ✓ WIRED | Summary redacted before 200-char cut |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| `graph_links` | `eventsByGraph` | greptime ledger reads per distinct graph_id | Yes in code; proven against stub only | ✓ FLOWING (in-repo) |
| `causal_chain` | `rowsBySession` | greptime ledger reads per distinct session_id | Yes in code; proven against stub only | ✓ FLOWING (in-repo) |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Helpers (200-char cut, newest-5, nearest-first cap-5, empty-chain) + wiring (default-off byte-identical, budget race incl. hanging read) | `bun test packages/mcp-server/src/memory-graph.test.ts packages/mcp-server/src/mcp.test.ts` | 101 pass, 0 fail, 470 expect() calls, HEAD `cafc58e6`, 2026-11-28 | ✓ PASS |
| Typecheck of `MemorySearchReply`/`MemorySearchPageReply` widening | `bunx tsc --noEmit` | exit 0, HEAD `cafc58e6`, 2026-11-28 | ✓ PASS |
| Docs parity: section + both options + budgets + causal caveat + no-schema-change | `grep -n "Graph-linked results" docs/memory-governance.md` → `:581`; read `:581-590` | Section present with all required content | ✓ PASS |
| Stale record-path pointer | `grep -rn "49-graph-memory" .planning/milestones/v1.5-phases/49-graph-memory/PLAN.md` | Found stale `.planning/phases/49-graph-memory/` at PLAN.md:46; fixed to `.planning/milestones/v1.5-phases/49-graph-memory/` | ✓ FIXED |
| Stale CONTEXT status | frontmatter `status: designed… not yet implemented` | Fixed to implemented/verified-in-repo at `cafc58e6`, live-ledger proof operator-gated | ✓ FIXED |

### Probe Execution

No probes declared or implied for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| SOTA-05 | PLAN.md | Graph-structured Hindsight memory from Greptime events, with causal recall | ✓ SATISFIED (in-repo) | Truths 1-5; live ledger not exercised |

No orphaned requirements.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `service.ts` | 1376 | 1000 ms budget is a race; the HTTP read continues to the client timeout | ℹ️ Info | Documented; bounded by read caps (8 graphs / 8 sessions per docs :588) |

No TBD, FIXME or XXX markers in the phase's files. No stub returns or hardcoded-empty data reach output. No product-code changes in this refresh (planning-dir wording only).

### Human Verification Required

### 1. Live ledger graph and causal reads

**Test:** With the live Greptime `agent_events` ledger, call `memory_search` with `graph_linked: true, causal: true` for a graph and session with known events.
**Expected:** `graph_links` shows that graph's five newest events, newest first; `causal_chain` shows up to five preceding session events, nearest first; no read is degraded by timeout.
**Why human:** In-repo proof uses a ledger stub. The live ledger was never contacted in this refresh (operator-gated; no live Postgres/Greptime touched). ROADMAP already records "live ledger proof open".

### Gaps Summary

No code gaps. The two ROADMAP success criteria and the three PLAN units are present, wired and covered by passing tests at HEAD `cafc58e6`. Status is `human_needed` only because the live ledger check was not run (operator-gated by design).

Union gate (orchestrator): full `bun test`, lint/biome, `check:phase-close` — not run here. No `*-SECURITY.md` exists in this phase directory, so the security gate does not block.

---

_Verified: 2026-11-28 (refresh at cafc58e6)_
_Verifier: execute-31 (GSD autonomous refresh)_
