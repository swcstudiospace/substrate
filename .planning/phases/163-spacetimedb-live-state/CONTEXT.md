# Phase 163: SpacetimeDB live state

Milestone v1.23 Continuum data plane v2. Wave 3. Run scope: designed only, not built this run.

## Goal

Presence, huddle, steering and dispatch live state change through reducers; durable facts reach Timescale through an outbox.

## Context

A live board and a control-plane module exist but are dark. Three steering vocabularies exist and huddle states differ between the ledger and the board. Publishing the module is the owner step.

## Contracts

### Outbox

```ts
interface SeamRequest {
  request_id: number; kind: "ledger.append" | "plane.publish" | "anchor.submit" | "thread.project" | "hitl.question";
  payload: string; state: "pending" | "dispatched" | "done" | "failed"; attempts: number; // max 5
}
```

## Requirements and acceptance

### CDP-163-01: One steering and huddle vocabulary

Map the three steering models and two huddle state sets onto one.

- Given each existing state, When mapped, Then it has exactly one target state

```ts
type HuddleState = "active" | "held" | "landed";
```

### CDP-163-02: Reducers for presence, huddle, steering, dispatch

References and hashes only in the control plane.

- Given a non-writer identity, When it calls a reducer, Then it is refused
- Given a decided steering command, When decided again, Then it is refused

```bash
spacetime call huddle_post --arguments ...
```

### CDP-163-03: Outbox export to Timescale

Durable facts are exported exactly once by request id.

- Given an exporter crash after insert, When it retries, Then no duplicate row exists

```sql
INSERT INTO live_facts (request_id, kind, at, payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING;
```

### CDP-163-04: Fallback when SpacetimeDB is down

Ledger and Postgres paths keep working.

- Given SpacetimeDB is unreachable, When a huddle is posted, Then the ledger record is written and the mirror is marked stale

```bash
SUBSTRATE_SPACETIME=off   # default
```

## Dependencies

phase 156, phase 161, phase 162

## Operator-gated steps

- Owner publishes the module
- Choose self-hosted or cloud

## Out of scope

- SpacetimeDB as an authority for durable records

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
