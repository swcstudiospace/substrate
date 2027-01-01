---
phase: 160-agent-context-windows
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "5/5 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "4/5 (release b8ec845e)"
  gaps_closed:
    - "CDP-160-04: receipts, recall and steering feed the window"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Set SUBSTRATE_CONTEXT_WINDOW=on on the live server with harness capture on; run a session with a summarised tool call, a memory_recall naming session_id and a queued directive, then read context_window"
    expected: "Redacted output, recall and steering entries within the token budget"
    why_human: "Production flag"
  - test: "Optional host change: link packages/projector/omp/substrate-context.ts into ~/.omp/agent/extensions and set SUBSTRATE_OMP_CONTEXT_WINDOW=on"
    expected: "Assistant messages appear as output entries"
    why_human: "Host install"
---

# Phase 160: Agent context windows — Verification

**Goal:** a bounded, token-budgeted context window per (surface, session), assembled by priority.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src`.

| ID | Status | Evidence |
|---|---|---|
| CDP-160-01 bounded per-session stream | met (on main) | `context-window/dragonfly-store.ts` (`XADD MAXLEN ~`, `EXPIRE`), `store.ts` (per-kind bounds, 24 h TTL); `context-window/tool.test.ts` (memory store; the Lua script is not exercised against a real Dragonfly) |
| CDP-160-02 priority assembly in budget | met (on main) | `context-window/assemble.ts`; `assemble.test.ts` |
| CDP-160-03 isolation | met (on main) | `context-window/tool.ts` takes the authenticated surface only; key is surface plus session digest; `tool.test.ts`, `doors.test.ts` |
| CDP-160-04 feed from receipts and recall | met (#665) | `context-window/feed.ts` `WindowFeed` (off unless the window is on; at most 500 appends in flight, drops counted; redaction in `ContextWindow.append`). Receipt summaries from `service.ts` `noteReceiptSummary`, independent of `SUBSTRATE_TOOL_RECEIPTS`; recall through an optional `session_id` on `memory_recall` and `POST /memory/recall`, plus `docs_search` context memories and the brief; steering only for the owning session (notice, REST list and wait, `steering_list`). `context-window/feed.service.test.ts`: "receipt summaries", "recall results", "delivered steering directives" |
| CDP-160-05 fail-open behind a flag | met (on main) | `SUBSTRATE_CONTEXT_WINDOW` default off; degraded result on store failure; `tool.test.ts` |

## Notes

- The `docs_search` and brief recall paths have no dedicated test; `as_of` recalls are not fed.
- Drift from the contract: keys are `substrate:v1:cw:<surface>:<sha>:<kind>`; `dropped` is a list; an oversize newest output drops all older outputs (deliberate); the `:ids` set is bounded only by TTL.
- CF-SWARM-18 handover and operator rollback read or evict another surface's window, as guarded exceptions.
