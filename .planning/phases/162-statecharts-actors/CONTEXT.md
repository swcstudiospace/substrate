# Phase 162: Statecharts and actors

Milestone v1.23 Continuum data plane v2. Wave 2. Run scope: pilot of the Swarm and Ultrathink charts only; code in swcstudiospace/swarm#268 and swcstudiospace/ultrathink#696.

## Goal

Hierarchical and parallel xstate charts and actors for the Swarm and Ultrathink lifecycles, proven in shadow before any authority changes.

## Context

xstate 5.33.5 is already a dependency of substrate continuum-kernel, claude-ultrathink and agent-swarm. The phase machine exists in five copies; no read machine uses nested or parallel states. ADR 0025 says UI-only and needs amending (HITL default: yes, conformance first). In substrate XState stays inside continuum-kernel. This run pilots Swarm task and Ultrathink planning-session charts.

## Contracts

### Actor contract

```ts
interface ActorSnapshot<S> { actor_id: string; machine: string; version: number; snapshot: S; updated_at: string; }
interface ActorTransition { actor_id: string; seq: number; at: string; event: string; from: unknown; to: unknown; }
interface Divergence { actor_id: string; event: string; authority: string; chart: string; }
```

### Ultrathink planning session

```ts
uplift -> graph -> tot -> clarify -> distill -> ready -> executing
// needs-model: child of each stage; watchdog: delayed transition; snapshot persisted
```

## Requirements and acceptance

### CDP-162-01: Swarm task statechart

One hierarchical chart for task and run states with waiting.{dependency,input,realm,foreign,bus,plane} substates.

- Given every legal edge of the existing task table, When replayed, Then the chart reaches the same state
- Given an illegal event, When sent, Then state is unchanged

```ts
const taskMachine = setup({ types: {} as TaskTypes }).createMachine({ id: "swarm.task", initial: "created", states: {} });
```

### CDP-162-02: Ultrathink planning session statechart

Merge completion gate, planning run, plan claim and UI bar states.

- Given a needs-model reply, When answered, Then the session resumes the stage it left
- Given 30 minutes of inactivity, When the delay fires, Then the session is failed_or_cancelled

```ts
actor.send({ type: "ANSWER", stage: "graph" })
```

### CDP-162-03: Shadow conformance

Charts observe existing transitions, report divergence and never write authority tables.

- Given a divergence, When observed, Then it is recorded and the authoritative result stands
- Given the chart throws, When observed, Then the caller is unaffected

```bash
SWARM_STATECHART=shadow ULTRATHINK_STATECHART=shadow   # default off
```

### CDP-162-04: Persisted snapshots and recovery

Snapshots survive restart; transitions append.

- Given a restart mid-run, When the actor is restored, Then the next event gives the same result as without restart

```ts
createActor(machine, { snapshot }).start()
```

### CDP-162-05: Supervision of fan-out actors

A parent actor per plan with one child per graph node; orphaned and stopped are outcomes.

- Given a child that stops, When the parent observes it, Then the node is marked and siblings continue

```ts
spawnChild(nodeMachine, { id: node.id })
```

## Dependencies

phase 156

## Operator-gated steps

- Accept the ADR amending ADR 0025
- Promote any chart from shadow to authority
- Sibling repository pull requests

## Out of scope

- Replacing outbox, tracker sync and breaker tables with charts
- A second statechart library

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
