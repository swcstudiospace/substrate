---
phase: 162-statecharts-actors
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "5/5 requirements met in code (in sibling pull requests)"
verified_on: "swarm#276 and ultrathink #705 (worker reports; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "0/5 (5 partial)"
  gaps_closed:
    - "CDP-162-01: run states and waits"
    - "CDP-162-02: plan claim and UI bar states, driven by real hosts"
    - "CDP-162-03: shadow observers for Swarm and Ultrathink"
    - "CDP-162-04: snapshots restored and transitions appended at runtime"
    - "CDP-162-05: stopped and orphaned node outcomes"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Land swarm#276 (open, stacked on swarm#275, which another session is still landing); ultrathink #705 is merged (57622155)"
    expected: "Both merged with green CI"
    why_human: "Sibling repository pull requests are an operator step of this phase"
  - test: "Set SWARM_STATECHART=shadow and ULTRATHINK_STATECHART=shadow on the hosts (SWARM_DATAPLANE_TRIGGERS for Swarm child supervision)"
    expected: "Transitions and any divergences are recorded; authoritative results are unchanged"
    why_human: "Host flags"
---

# Phase 162: Statecharts and actors — Verification

**Goal:** hierarchical and parallel XState charts and actors for the Swarm and Ultrathink lifecycles, proven in shadow before any authority changes.

## Gates

Not run by the author of this record or by the gap workers. CI on swarm#276 and ultrathink #705 is the gate; this record claims no test result. Evidence is file paths and test titles from the worker reports.

## Requirements

| ID | Status | Evidence |
|---|---|---|
| CDP-162-01 Swarm task statechart | met (swarm#276) | `swarm/continuum/charts/task.chart.json` `runStates`, read by `statechart.project()` and XState `runStateOf()`; foreign waits send `await_foreign`/`foreign_resolved`, a live realm offer or sandbox child is `waiting_realm`, the HTIL bus wait writes `bus_wait` (with `SWARM_DATAPLANE_REMOTE=hitl`). `waiting_plane` comes only from a `plane_wait` note that nothing writes: no Swarm path waits on a plane. `tests/ts/task_statechart.test.ts`, `tests/test_dataplane_statechart.py`, `tests/test_foreign_wait_run_state.py` |
| CDP-162-02 Ultrathink planning session statechart | met (#705) | `planning-session.machine.ts` 2.0.0, parallel `{lifecycle, claim, bar}`, driven by the Omp host, the Claude hook and the MCP tool host; 30-minute idle sends `EXPIRE` on restore. `planning-shadow.test.ts`, `statechart-wiring.test.ts`, `hook.test.ts` "runPromptSubmit statechart shadow" |
| CDP-162-03 shadow conformance | met (swarm#276, #705) | Ultrathink `planning-shadow.ts` behind `ULTRATHINK_STATECHART=shadow`: never throws, writes only `<stateDir>/statechart/`, divergences to `divergences.jsonl`. Swarm `SWARM_STATECHART=shadow` folds from the scheduler sweep; the fold in `amendments._apply` is guarded. Both default off. `planning-shadow.test.ts`, `tests/test_dataplane_statechart.py` |
| CDP-162-04 persisted snapshots and recovery | met (swarm#276, #705) | Ultrathink restores `<actor>.json` per report and appends `<actor>.transitions.jsonl`; Swarm `fold()` saves a per-task snapshot, appends to `dp_transitions` and `statechart.restore()` reads it back. `planning-shadow.test.ts`, `tests/test_dataplane_statechart.py` |
| CDP-162-05 supervision of fan-out actors | met (#705; Swarm side on main) | `NODE_STOPPED`/`NODE_ORPHANED` end one node actor without blocking siblings (`planning-session.test.ts`, `planning-shadow.test.ts`). Swarm: CF-SWARM-04/05 supervision and orphaning behind `SWARM_DATAPLANE_TRIGGERS`, `tests/test_dataplane_recovery.py` |

## Notes

- CF-SWARM-05, -09 and -16 keep Swarm's three extra transitions; `dataplane/catalogue/swarm.ts` adds them (#665) and swarm#276's `tests/test_dataplane_catalogue_lock.py` holds Swarm's charts against the catalogue lines.
- An Omp plan the gate marks `partial_failure` or `waiting_for_plan` while the chart reaches `ready` is recorded as a divergence.
- Promoting any chart from shadow to authority is an owner decision outside this phase.
