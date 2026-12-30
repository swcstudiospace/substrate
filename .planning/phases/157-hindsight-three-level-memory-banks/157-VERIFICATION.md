---
phase: 157-hindsight-three-level-memory-banks
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "6/6 requirements met in the repository (CDP-157-03 by override)"
verified_on: "origin/main 4ff4faec (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 1
overrides:
  - must_have: "CDP-157-03: every accepted governed memory write is routed to its leaf, area and top banks"
    reason: "Lane lessons are stored at agent:<lane> scope and stay agent-private: the shared memory tree keeps refusing agent-scoped entries. Governed lessons:* entries at shareable scope do route"
    accepted_by: "v1.23 gap closure (orchestrating session)"
    accepted_at: "2026-12-29T04:25:00Z"
re_verification:
  previous_status: gaps_found
  previous_score: "5/6 (release b8ec845e)"
  gaps_closed:
    - "CDP-157-03: accepted by override"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Promote HINDSIGHT_BANK_TOPOLOGY from shadow to enforce on the live server and run a recall"
    expected: "Recall follows the typed edges one hop, at most 4 neighbour banks"
    why_human: "Production flag change; the live value was shadow at verification time"
  - test: "After the next accepted memory_write of each kind in production, list documents in sub-topic-ct2-<leaf>, area-<area> and continuum"
    expected: "One ct2_<id> document in each of the three banks"
    why_human: "No memory entry had been written since the tree started filling, so the memory path is unexercised live"
---

# Phase 157: Hindsight three-level memory banks — Verification

**Goal:** generation ct2 (1 top, 5 area, 21 leaf banks) fed by tool receipts and accepted memory writes, recalled through typed edges.

## Gates

Not run by the author of this record. The code is on main: substrate#652 merged with the CI typecheck, lint, tests and repo-lock job green. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src`.

| ID | Status | Evidence |
|---|---|---|
| CDP-157-01 deterministic bank tree | met (on main) | `dataplane/bank-tree.ts` (`BANK_TREE`, `hierarchyEdges`, `surfaceEdges`, `treeProblems`); `dataplane/bank-tree.test.ts` |
| CDP-157-02 idempotent registration | met (on main) | `dataplane/bank-provision.ts` (additive apply, drift reported only), `hindsight-bank-tree-run.ts`, operator-only refusal in `memory-banks.ts`; `dataplane/bank-provision.test.ts`, `memory-banks.test.ts` |
| CDP-157-03 routing | met (override) | `dataplane/bank-router.ts`, wired for every stored event and for `memory_write` (`service.ts`); `source_event` carried in metadata (`dataplane/bank-sink.ts`); `bank-router.test.ts`, `bank-sink.test.ts`. Lane lessons (`recordLaneLesson`) do not reach the tree, by the override above |
| CDP-157-04 redacted, bounded, non-blocking | met (on main) | `dataplane/bank-sink.ts`: deterministic ids, refuses anything the redactor would change, queue cap 500 with drop counter, fire-and-forget, bounded drain at shutdown; dropped items replayable (`dataplane/features/observability/drops.ts`); `dataplane/bank-sink.test.ts` |
| CDP-157-05 shadow then enforce | met (on main) | `SUBSTRATE_BANK_TREE` default off (`config.ts`); no sink when off; shadow counts only; `dataplane/bank-sink.test.ts` |
| CDP-157-06 lessons and unsourced writes | met (on main) | `memory-retain.ts` falls back to `entry.source_event`; the `memory-write.ts` gate fills `session:<id>` for lessons; the ct2 path uses `source_event = entry.id`; `memory-retain.test.ts`. The fallback order is request then entry (the contract says entry then request); same value when the gate filled it |

## Production at verification time

- The bank tree was enforcing, with 27 ct2 banks registered and 47 hierarchy and 172 surface edges.
- Documents had reached the `ledger`, `observability`, `steering` and `skills` leaves. Area and `continuum` banks were empty (no memory entry written yet); `tools` and member leaves were empty (no tool receipts reach the server yet).

## Notes

- Written lane lessons also skip the surface-bank forward (`forwardRetain`) and do not bump the memory cache generation; left unchanged.
