<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"d3b82c44f32ea67b15f253d7769e77ca89b91338a4c70a3c8bad2f6adcb1b140","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed steering directives for live planning sessions, their long-poll delivery, session-transition telemetry, and in-memory filesystem fixtures for planning tests.

## Interface

In `packages/mcp-server/src/planning/steering.ts`, `SteeringInbox` exports `enqueue`, `acknowledge`, `restore`, `expireStale`, `get`, `recordsFor`, `queuedFor`, `pendingFor`, `sequenceOf`, `seedSequence`, and `seedSequenceFor`; `loadSteeringSettings`, `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, and `steeringRecordsFromEntries` are also exported. In `packages/mcp-server/src/planning/steering-tools.ts`, the Zod schemas `STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, `DOCS_SEARCH_INPUT`, and `STEERING_LIST_INPUT` define tool inputs; `LiveSessionBoundary` provides `reserve`, `prepare`, `prepareBatch`, `checked`, `recheck`, `resolveProposer`, `resolveOwnSession`, and `liveSessionIn`. `queueSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, `acknowledgeSteering`, `listSteering`, and `acknowledgeSteeringWithState` are the exported operations; only `acknowledgeSteeringWithState` calls `acknowledgeSteeringEffect` in the shown code. In `packages/mcp-server/src/planning/steering-waiters.ts`, `SteeringWaiters` exports `wait`, `notify`, `closeSession`, and `closeAll`, and `nextQueuedDirective` reads from a `SteeringInbox`. In `packages/mcp-server/src/planning/telemetry.ts`, `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition` are exported. In `packages/mcp-server/src/planning/tree.fixtures.ts`, `FakeTree` and `reposSeam` support tests.

## Contracts

`SteeringInbox.enqueue` rejects directives failing `SteeringDirectiveSchema`, principals outside the applicable allowlist, agent actions outside `annotate`/`redirect`, agent bodies over 1,024 characters or matching `STEERING_AGENT_HAZARD_RE`, duplicate ids, and exhausted per-target or per-agent token buckets. It appends the audit entry before storing the record, with at most two append attempts; a failed append stores nothing. `acknowledge` rejects unknown, already-acknowledged, or wrong-session directives and requires `confirm: true` for `applied` when `conflictsWithActivePlan` is set. `expireStale` closes due queued directives as `declined` with reason `timeout` only after the audit append succeeds. `LiveSessionBoundary.prepareReserved` returns `not-found`, `session-unavailable`, or `operator-required` refusals for unresolved directives, missing authority, repo-gate refusal, or non-operator callers on operator operations. `SteeringWaiters.wait` returns `busy`, `closed`, `aborted`, `timeout`, or `directive`, and removes its timer and abort listener on completion. `transitionRecord` throws `TypeError` for invalid phase ids, states, outcomes, or clock values.

## Connections

`packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `../types.ts`, `./index.ts`, `./steering-anonymous-mode.ts`, `./presence.ts`, and `../loop-event.ts`. `packages/mcp-server/src/planning/steering-tools.ts` depends on admission bucket helpers, audit transport types, idempotency helpers, session-registry and delivery modules, and the inbox in `packages/mcp-server/src/planning/steering.ts`. `packages/mcp-server/src/planning/steering-waiters.ts` depends only on types from `packages/mcp-server/src/planning/steering.ts`. `packages/mcp-server/src/planning/telemetry.ts` depends on Greptime metric types and `SESSION_STATES` from `packages/mcp-server/src/planning/states.ts`. `packages/mcp-server/src/planning/tree.fixtures.ts` implements the `PlanningFs` interface from `packages/mcp-server/src/planning/index.ts`.

## Review notes

Check that new mutating paths in `SteeringInbox` still run under `exclusive`, audit before changing `records`, and consume rate-limit tokens only after a successful audit. Check that idempotency fingerprints in `packages/mcp-server/src/planning/steering-tools.ts` cover every field that changes the effect, and that replay paths do not re-run `onQueued` or session transitions. Check that `LiveSessionBoundary` still gates repository access before session reads and re-checks authority where `recheck` is called. Check expiry changes against the read-back cursor, generation, and batch limits, and waiter changes against exactly-once removal from `bySession` and `total`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/repo.ts`
- `packages/mcp-server/src/dataplane/features/core/test-support.ts`
- `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`
- `packages/mcp-server/src/dataplane/features/planning/holds.ts`
- `packages/mcp-server/src/dataplane/features/planning/position.ts`
- `packages/mcp-server/src/dataplane/features/planning/remote.ts`
- `packages/mcp-server/src/dataplane/features/steering/boundary.ts`
- `packages/mcp-server/src/dataplane/features/steering/contention.ts`
- `packages/mcp-server/src/dataplane/features/steering/context.ts`
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts`
- `packages/mcp-server/src/dataplane/features/steering/directive.ts`
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts`
- `packages/mcp-server/src/dataplane/features/steering/lib.ts`
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts`
- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`

## Files

- `packages/mcp-server/src/planning/steering-tools.ts`
- `packages/mcp-server/src/planning/steering-waiters.ts`
- `packages/mcp-server/src/planning/steering.ts`
- `packages/mcp-server/src/planning/telemetry.ts`
- `packages/mcp-server/src/planning/tree.fixtures.ts`
