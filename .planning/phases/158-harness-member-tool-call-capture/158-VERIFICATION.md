---
phase: 158-harness-member-tool-call-capture
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "6/6 requirements met in code"
verified_on: "origin/main 4ff4faec plus substrate #665, swarm#276, ultrathink #705, agent-realm #498 and gsd-pstack #281 (worker reports; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "1/6 (release b8ec845e)"
  gaps_closed:
    - "CDP-158-01: failed reports spool and replay"
    - "CDP-158-03: Cursor, Muse and Grok Build emit the contract"
    - "CDP-158-04: server receipts for MCP over HTTP and REST calls"
    - "CDP-158-05: Ultrathink, Swarm, Realm and Core adapters"
    - "CDP-158-06: coverage report and install text"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Land swarm#276 (open, stacked on swarm#275, which another session is still landing) and agent-realm #498 (merged 59b9bd6d); ultrathink #705 (57622155) and gsd-pstack #281 (f6323a40) are merged"
    expected: "Each merged with green CI"
    why_human: "Sibling repository adapters are an operator step of this phase"
  - test: "Deploy substrate with SUBSTRATE_TOOL_RECEIPTS=on and restart"
    expected: "Harness and server receipts are stored in tool_call_receipts"
    why_human: "Production flag; no receipt table existed at verification time"
  - test: "On each harness host set SUBSTRATE_CAPTURE_TOOLS=on and install the capture (tool-capture-hook.ts --print-config <surface>, the Omp extension, the Cursor and Muse projectors, the Grok hook file, saved and trusted)"
    expected: "One receipt per tool call, with digests and key names only"
    why_human: "Host installs"
  - test: "Enable the member adapters: SUBSTRATE_CAPTURE_TOOLS=on with SUBSTRATE_URL (Ultrathink, Swarm), SUBSTRATE_CAPTURE_TOOLS=on (Core), REALM_SUBSTRATE_RECEIPTS=1 with the three bridge variables and a daemon restart (Realm)"
    expected: "Receipts attributed to ultrathink, swarm, realm and core"
    why_human: "Host flags"
  - test: "Run bun scripts/tool-capture-report.ts with SUBSTRATE_PG_URL after a day of capture"
    expected: "Per-surface counts; surfaces with no harness receipt listed as uncovered"
    why_human: "Needs live receipts"
  - test: "Make tool calls in Cursor, Muse and Grok Build and inspect their receipts"
    expected: "The receipt names the tool and Muse call_id equals tool_use_id"
    why_human: "Their hook payload shapes come from documentation and were not exercised on a live harness"
---

# Phase 158: Harness and member tool-call capture — Verification

**Goal:** every harness and toolkit member reports every tool call through the phase 156 contract.

## Gates

Not run by the author of this record or by the gap workers. CI on #665, swarm#276, ultrathink #705, agent-realm #498 and gsd-pstack #281 is the gate; this record claims no test result. Evidence is file paths and test titles.

## Requirements

Paths are under `packages/` unless a repository is named.

| ID | Status | Evidence |
|---|---|---|
| CDP-158-01 Claude Code and Codex PostToolUse capture | met (#665) | `projector/src/tool-capture-hook.ts` exits 0; an unanswered, 5xx or 429 post parks the redacted receipt (`projector/src/tool-spool.ts`) and it is replayed after the next accepted report or at session end. `projector/src/tool-capture.test.ts` "spool", "the hook process exits 0 in silence and spools when the server is unreachable" |
| CDP-158-02 OMP tool_result capture | met (on main; install is the owner's) | `projector/omp/substrate-capture.ts` (session id from the session manager; `isError` is `error`); `projector/src/tool-capture.test.ts`. No test uses a distinct subagent session id |
| CDP-158-03 Cursor, Muse and Grok emit the contract | met (#665; host install is the owner's) | `projector/src/cursor.ts` `postToolUse`/`postToolUseFailure`, `muse.ts` with `muse-capture.ts` (`call_id` = `tool_use_id`), Grok Build through the shared hook with `--surface grok-build`, all behind `SUBSTRATE_CAPTURE_TOOLS`. `cursor.test.ts` "capture on replaces the content-free summary with the receipt hook, and off takes it out again", `muse.test.ts` "muse tool capture", `tool-capture.test.ts` "Cursor and Grok Build envelopes" |
| CDP-158-04 server-side capture for MCP and REST | met (#665) | `mcp-server/src/dataplane/server-receipts.ts`: MCP-over-HTTP replies and audited REST routes offer a receipt, held 10 s and cancelled by a harness report of the same call (by call id, else surface, tool and args digest). `event-idempotency.test.ts` "a completed MCP call leaves a receipt with member substrate", "a harness receipt for the same call id is the only one stored", "a harness receipt for the same tool and arguments is the only one of a REST call"; `dataplane/server-receipts.test.ts` |
| CDP-158-05 member adapters | met (#705, swarm#276, #498, #281) | Ultrathink `src/substrate/tool-receipts.ts` (connector and plane tools); Swarm `swarm/tool_receipt.py` (registry calls and the three MCP tools, `swarm_<name>`); Realm `src/knowledge/receipts.ts` around `ToolDispatcher.call`, with `correlationId` as `call_id`; Core `omp-plugin/scripts/substrate_receipt.py`, one receipt per finished run (`gsd_<subcommand>`, run id as `call_id`). All default off and never fail the call. Tests: `tool-receipts.test.ts`, `tests/test_tool_receipt.py`, `test/tools/receipt-dispatch.test.ts`, `tests/test_substrate_receipt.py` |
| CDP-158-06 operator install and coverage report | met (#665) | `tool-capture-hook.ts --print-config <surface>`; `scripts/tool-capture-report.ts` lists captured, dropped, spooled and uncovered surfaces, with server receipts in a separate column. `scripts/tool-capture-report.test.ts` |

## Notes

- A cross-repo receipt review after this record found sender defects that the pull requests were then updated to fix: SWARM-1 and SWARM-2 (swarm#276), GSD-1 (gsd-pstack #281), REALM-1 (agent-realm #498), PROJ-1 and PROJ-2 (substrate #665). Open debt: X-1 (a member call from an instrumented harness is recorded twice) and ULTRA-1 (surface `claude-code` when `ULTRATHINK_HOST` is unset).
- A harness report arriving more than 10 s after the server's offer (a spool replay, for example) leaves both receipts. Collectors and git hooks on an older release do not send `x-substrate-report`, so their event posts get server receipts.
- `dropped` and `spooled` in the report are those of the host running it; server writer drops are not per surface.
- Grok Bot has no host hooks; ZCode, Hermes and Prime Agent have no capture hook. Which events the `cursor-agent` CLI fires is unverified.
- Realm records no receipt for a call refused before dispatch. Core runs moved by the Rust `gsd-run transition` port report nothing; Core digests the redacted prompt the run record keeps, not the raw input.
