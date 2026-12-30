# Statecharts and actors

Decision: [ADR 0033](../adr/0033-continuum-dataplane-v2.md), point 8. Everything under "Design" is unbuilt at base `04655e66`.

## Today

- XState 5.33.5 is used by `packages/continuum-kernel` (this repository), claude-ultrathink (`src/continuum/kernel/`, `src/workflow/continuum/`) and agent-swarm (`swarm/continuum/phase-state.machine.mjs`). A fitness rule confines it to the kernel here (`scripts/architecture-fitness.test.ts`, ADR 0025 narrowed by 0028).
- The phase lifecycle exists five times: the three XState copies above plus a second one in claude-ultrathink, and a hand-written switch in agent-realm (`src/continuum/machine.ts`). Whether they are identical was not checked.
- Kernel phase machine: `proposed, active, gated, held, landed`; a landing needs evidence; `RESUME` returns to the hold’s origin (`packages/continuum-kernel/src/phase-state.machine.ts`). Kernel dispatch machine: `queued, claimed, running, hitl_wait, completed, failed, cancelled` (`dispatch.machine.ts`); no non-test actor runs it.
- Neither uses nested or parallel states.
- Other lifecycles are tables or switches, for example loop phase (`mcp/loop-phase-states.ts`), graph node plus lease (`mcp/lease.ts`, `mcp/index-store.ts`), Swarm task and run (`swarm/taskstore.py`, `swarm/lifecycle.py`), and the Ultrathink completion gate (`src/host/completion-gate.ts`, in memory).

## Design

### Charts

| Chart | Shape | Replaces in observation |
|---|---|---|
| Phase | parallel `stage`, `verdict` and `hold` regions; history instead of stored hold origin | Swarm `phase_state`, the duplicate phase machines |
| Task and run | one hierarchy; `waiting` with `dependency, input, realm, foreign, bus, plane` substates | Swarm task table and projected run state |
| Planning session | `uplift, graph, tot, clarify, distill, ready, executing`; `needs-model` as a child of each stage; watchdog as a delayed transition | Ultrathink completion gate, planning run, plan claim, UI bar |
| Graph node | lifecycle and lease as parallel regions | nothing yet: the Postgres row with `lease_epoch` stays the authority |

Circuit breakers, outboxes and sync status stay flat tables.

### Actors

An actor has its own identity, mailbox or timer: a graph node with its lease heartbeat, a dispatch, an HITL question with expiry, a huddle with deadline and turn limit, a Swarm workpool supervising subagents, a planning session supervising one child per graph node.

### Adoption order

1. **Conformance:** generate the legal transitions of a chart and compare them with the existing table or switch; a difference is a finding, not an automatic fix.
2. **Shadow:** feed observed transitions to the chart; record disagreements; decide nothing.
3. **Enforce:** only per chart, by owner decision, after shadow shows equivalence. Existing tables remain the authority until then.

A shadow actor failure is counted and ignored; it never blocks the request.

### Persistence

Each transition is appended to a TimescaleDB hypertable; restore uses the persisted snapshot shape in [types.md](types.md). A snapshot restores only into the machine version that wrote it; otherwise the actor is rebuilt by folding its transitions. In this repository the chart lives in the kernel and `packages/mcp-server` drives it without importing `xstate`, as `createPhaseNode` does today.

### Known hazards

- Loop `BLOCKED` forgets where it was blocked from; the kernel `held` remembers.
- "Done" differs between graph node, frontier, phase and Swarm vocabularies.
- The graph node state has no transition table.
- Loop transition dedup is per process.
