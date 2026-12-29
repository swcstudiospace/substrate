---
phase: 163-spacetimedb-live-state
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "4/4 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "0/4 (4 partial, release b8ec845e)"
  gaps_closed:
    - "CDP-163-01: board states active, held, landed"
    - "CDP-163-02: references and hashes only in the control plane"
    - "CDP-163-03: live_facts table and exporter unit"
    - "CDP-163-04: stale mirror marked"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Publish the control-plane module (scripts/publish-upgrade.sh) and republish the live board"
    expected: "Reducers accept reference plus hash only; the board stores active, held, landed"
    why_human: "SpacetimeDB publishes are owner steps"
  - test: "grant_live_writer and grant_operator, set SUBSTRATE_SPACETIME_CONTROL*, write /etc/substrate/substrate-steering-exporter.env and install substrate-steering-exporter.service"
    expected: "Steering and finished-dispatch facts land once each in live_facts"
    why_human: "Credentials and host units"
  - test: "Choose self-hosted or cloud SpacetimeDB"
    expected: "Recorded decision"
    why_human: "Owner choice; the code is fixed to maincloud.spacetimedb.com"
---

# Phase 163: SpacetimeDB live state — Verification

**Goal:** presence, huddle, steering and dispatch live state change through reducers; durable facts reach Timescale through an outbox.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `infra/`.

| ID | Status | Evidence |
|---|---|---|
| CDP-163-01 one steering and huddle vocabulary | met (#665) | steering: one CF-STEERING-01 lifecycle (`dataplane/features/steering/directive.ts`, `directive.test.ts`). Huddle: `infra/spacetime-live-board` stores `active\|held\|landed`, `huddle_hold` added, legacy rows renamed; `planes/spacetime.ts` `holdHuddle` on `HUDDLE_HELD`. `test/huddle.vitest.ts` "each state an earlier module version stored maps to exactly one state" (module `verify` runs in CI) |
| CDP-163-02 reducers | met for seam payloads (#665); `session_tail.summary` still holds redacted free text, see Notes | `issue_steering`, `ask_hitl`, `complete_dispatch`, `fail_dispatch` take a reference plus `sha256:<64hex>` (`infra/spacetime-control-plane/src/index.ts`); seam payloads carry only those; non-writer and decided-again refusals already held. `test/references.vitest.ts`, `access.vitest.ts`, `module.vitest.ts` |
| CDP-163-03 outbox export to Timescale | met (#665) | migration 82 `live_facts` (hypertable), written by CF-STEERING-05 `commit` before the state move (`dataplane/features/steering/export.ts`, `ON CONFLICT DO NOTHING`); finished dispatches exported; `infra/vps/substrate-steering-exporter.service`. `export.test.ts` "CDP-163-03 live_facts", `planes/spacetime-exporter.test.ts` |
| CDP-163-04 fallback when SpacetimeDB is down | met (#665) | `staleSince` set on a failed or dropped mirror write, cleared by the next one that lands; `spacetime` row in `/healthz` `planeRoster`. `planes/spacetime.test.ts` "stale mirror (CDP-163-04)", `huddle.test.ts` "with the board down a huddle still reaches the ledger, and the mirror is marked stale" |

## Notes

- Postgres stays the steering authority: nothing calls `open_dispatch`, `issue_steering` or `decide_steering` outside the module; only the presence and huddle mirror is live. SpacetimeDB as an authority is out of scope.
- The control plane's `session_tail.summary` still holds redacted free text; `open_dispatch` `payload_ref`/`payload_hash` are not format-checked; rows already in a live database keep their old text. Huddle and presence facts are not exported.
