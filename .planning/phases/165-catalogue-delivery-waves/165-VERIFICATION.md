---
phase: 165-catalogue-delivery-waves
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "4/4 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "1/4 (combined 165-166 report, release b8ec845e)"
  gaps_closed:
    - "CDP-165-02: dependency- and priority-ordered waves"
    - "CDP-165-03: evidence type and status audit"
    - "CDP-165-04: Plane payload per wave"
    - "sqlite CF-SWARM lifecycles: the catalogue carries Swarm's three extra transitions"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Approve each delivery wave, then send its payload (bun scripts/catalogue-waves.ts <wave>) to plane_sync_plan"
    expected: "One issue per feature keyed cdp-v123-<feature-id>; a repeated send creates none"
    why_human: "The owner approves each wave"
  - test: "Turn on client and host switches: SWARM_DATAPLANE_REMOTE, ULTRATHINK_DATAPLANE, REALM_SUBSTRATE_DATAPLANE, SUBSTRATE_CAPTURE_TOOLS, SUBSTRATE_DATAPLANE for collectors and host jobs, SUBSTRATE_DATAPLANE_RUNNERS"
    expected: "dataplane_records rows for the client-driven surfaces"
    why_human: "Client flags are owner steps"
  - test: "Set SUBSTRATE_TOOL_RECEIPTS=on"
    expected: "Receipt-backed features (archive, expiry, parity, drops, rollups, chunks) read rows"
    why_human: "Production flag"
  - test: "Deploy the CF-LEDGER-11 devnet program and the CF-LEDGER-12 EVM RootRegistry (-12 reads the EVM leg configuration, which ADR 0034 sets to off)"
    expected: "Features move past their prepared state"
    why_human: "Chain deploys are owner steps"
---

# Phase 165: Catalogue delivery waves — Verification

**Goal:** a typed catalogue of features delivered in waves (all 200 built, owner decision 2026-12-28).

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src/dataplane` unless they start with `scripts/`.

| ID | Status | Evidence |
|---|---|---|
| CDP-165-01 complete typed catalogue | met (on main) | `catalogue/index.ts`, `catalogue/spec.ts`; `catalogue/index.test.ts` (counts, unique ids, acyclic dependencies) |
| CDP-165-02 dependency-ordered waves | met (#665) | `catalogue/waves.ts` `planWaves`: dependencies first, then P0 before P1 before P2; a cycle throws `CatalogueCycleError`; 18 prerequisite priorities raised. `catalogue/waves.test.ts` "a dependency cycle is reported", "no catalogue feature depends on a less urgent one" |
| CDP-165-03 status honesty | met (#665) | `catalogue/audit.ts`: `built` needs code, `verified` a named test or proof; all 400 entries read `built` (386 modules, 14 sqlite CF-SWARM), none `verified`. `catalogue/audit.test.ts` "an entry marked verified without evidence fails" |
| CDP-165-04 Plane projection per wave | met (#665; sending is owner-approved) | `scripts/catalogue-waves.ts` emits `plane_sync_plan` payloads with plan key `cdp-v123` and issue keys `cdp-v123-<feature-id>`; `scripts/catalogue-waves.test.ts` "a repeated sync emits the same payload, so no duplicate issue is created" |

## Fixes shipped and deployed (release 4ff4faec, 2026-12-29)

- substrate#662: sweepers of one period are spread over it, at most 3 hold a slot, a slot is released after 60 s (`engine/engine.test.ts` "sweepers of one period are spread over it and then keep it", "hung sweeps give up their slots at the deadline and are never run over themselves").
- substrate#663: CF-LEDGER-07 commits the audit head from its checkpoint and verifies the chain off the event loop (`features/ledger/evidence.test.ts` "the sweep commits the checkpoint's head without reading the chain's files").

## Production

- The data plane was enabled on all surfaces on 2026-12-29. At verification time (before #662), 6,417 records across 50 features had been written, with transitions on 15 of 24 surfaces; ultrathink, swarm, realm, core, threads, steering, loops, sessions and collectors had none yet.
- 346 sweepers make about 7.9 sweeps due per second; with 3 slots a sweep must average under about 0.38 s or ticks coalesce. Sweep durations are not measured; check that the 5 s sweepers keep their pace.
- Client halves: swarm#269, ultrathink#703, realm#496 with its review fixes in realm#497 (merged).
