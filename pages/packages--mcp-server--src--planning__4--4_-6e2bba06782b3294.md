<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"e3e82b5bf4ae0598476c8a0a851dca9874ea5363f4e4cc738a829add98aa72aa","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements steering directives for live planning sessions, their delivery and acknowledgement plumbing, session-transition metrics, and an in-memory filesystem used by planning tests.

## Interface

`packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox` (`enqueue`, `acknowledge`, `get`, `queuedFor`, `pendingFor`, `recordsFor`, `restore`, `expireStale`, `sequenceOf`, `noteSessionMoved`, `seedSequence`, `seedSequenceFor`, `isAgentPrincipal`), Zod schemas `SteeringDirectiveSchema`, `SteeringAcknowledgementSchema`, `SteeringStoredAcknowledgementSchema`, settings loaders `loadSteeringSettings` and `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, `steeringRecordsFromEntries`, and env-name, bounds, priority, action, outcome, and reason constants.

`packages/mcp-server/src/planning/steering-tools.ts` exports Zod inputs including `STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, `DOCS_SEARCH_INPUT`, and `STEERING_LIST_INPUT`, plus `LiveSessionBoundary` (`reserve`, `prepare`, `prepareBatch`, `checked`, `recheck`, `resolveProposer`, `resolveOwnSession`, `liveSessionIn`), `LiveSessionBoundaryError`, `queueSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, `listSteering`, and `steeringFailed`. Internally, `queueSteering`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, and `listSteering` delegate through `SteeringWiring.executeLiveCall`; queue paths call `enqueueDirective`, which calls `SteeringInbox.enqueue`, and acknowledgement paths call `acknowledgeSteeringEffect`, which calls `SteeringInbox.acknowledge`.

`packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters` (`wait`, `notify`, `closeSession`, `closeAll`, `size`), `nextQueuedDirective`, and `STEERING_WAIT_PER_SESSION_MAX`/`STEERING_WAIT_TOTAL_MAX`. `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition`. `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree`, `TREE_ROOT`, and `reposSeam`.

## Contracts

`SteeringInbox` validates directives and acknowledgements with its Zod schemas, returns `invalid-directive` or `invalid-acknowledgement` with field paths only, and enforces allowlists, agent-author restrictions (action set, body bound, hazard regex in code), `duplicate-directive`, per-target and per-agent token-bucket rate limits, `confirmation-required` for `applied` on conflicting directives without `confirm: true`, and `wrong-session`/`already-acknowledged`/`not-found` checks. Mutations run through a promise-tail lock; audit appends are retried up to `STEERING_AUDIT_ATTEMPTS` before state is stored, and a failed `persist` after a queued audit triggers a `withdrawn` acknowledgement audit. `restore` skips schema-invalid or agent-governance-failing entries and does not re-audit; `expireStale` closes due queued directives as `declined`/`timeout` in bounded batches, with paged read-back of open directives.

`LiveSessionBoundary` rate-limits in `reserve` per caller surface and read/write class, runs `admitRepo` before consulting authority when both are present, returns `session-unavailable` when authority is null, maps missing sessions to `not-found` via `deny`, requires `isOperator` for `operator-queue`/`operator-ack`, and throws `LiveSessionBoundaryError` from `checked`/`recheck` for unknown prepared tokens. Keyed queue and acknowledge paths compare request fingerprints and return `idempotency-conflict` on mismatch.

`SteeringWaiters.wait` returns `closed`, `aborted`, `busy` (per-session or total), `timeout`, or `directive`; a guarded `finish` removes the waiter, decrements the total, clears its timer, and removes its abort listener. `transitionRecord` throws `TypeError` for a malformed phase id, state, outcome, or clock value; `emitTransition` catches sink throws and returns `primary`, `fallback`, or `failed`.

## Connections

`packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `../types.ts`, `./index.ts`, `./steering-anonymous-mode.ts`, and `./presence.ts`. `packages/mcp-server/src/planning/steering-tools.ts` depends on `node:crypto`, `zod`, `@​substrate/audit`, `../admission.ts`, `../observe.ts`, `../types.ts`, `../event.ts`, `../redact.ts`, `../anda-attention.ts`, `../memory-push.ts`, `../session-registry.ts`, and sibling steering, presence, delivery, session-store, and store modules. `packages/mcp-server/src/planning/steering-waiters.ts` depends only on types from `./steering.ts`. `packages/mcp-server/src/planning/telemetry.ts` depends on `../greptime.ts`, `../metrics-history.ts`, and `./states.ts`. `packages/mcp-server/src/planning/tree.fixtures.ts` depends on `node:crypto`, `node:os`, `node:path`, and `./index.ts`.

## Review notes

Check any change to schemas, allowlist or agent-governance branches, rate-bucket accounting, audit ordering and retry counts, sequence seeding, restore/read-back cursor handling, and expiry adoption against existing refusal codes. For `packages/mcp-server/src/planning/steering-tools.ts`, verify the repository gate still precedes authority reads, operator checks still precede effects, idempotency fingerprints cover every request field callers can vary, and swallowed wake-up or session-record failures do not change the returned reply shape. For `packages/mcp-server/src/planning/steering-waiters.ts`, check every exit path still reaches `finish` exactly once. For `packages/mcp-server/src/planning/telemetry.ts`, check `greptimeMetricSink` still treats `stored <​ 1` as `refused` and `stdoutMetricSink` still emits only the `TransitionLine` fields.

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
