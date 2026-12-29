<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"b881d4d2f16973d488bf51d1dc8a65ed0fdabc05f51bbc24bb7cab373c3b0c4f","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements steering directives for live planning sessions, their long-poll delivery, transition telemetry, and an in-memory planning filesystem for tests.

## Interface

- `packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox` (`enqueue`, `acknowledge`, `restore`, `expireStale`, `queuedFor`, `pendingFor`, `recordsFor`, `get`, `sequenceOf`), directive/acknowledgement schemas, error and settings types, `loadSteeringSettings`, `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, and `steeringRecordsFromEntries`.
- `packages/mcp-server/src/planning/steering-tools.ts` exports Zod inputs (`STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `STEERING_LIST_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, `DOCS_SEARCH_INPUT`), `LiveSessionBoundary` (`reserve`, `prepare`, `prepareBatch`, `checked`, `recheck`, `resolveProposer`, `resolveOwnSession`, `liveSessionIn`), `LiveSessionBoundaryError`, `SteeringWiring`, and handlers `queueSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, `listSteering`, and `steeringFailed`. Handlers receive caller-supplied `SteeringWiring` and invoke its `executeLiveCall`, `inbox`, `idempotency`, `durable`, `boundary`, and optional `onQueued`/`closeAttention`.
- `packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters` (`wait`, `notify`, `closeSession`, `closeAll`, `size`), `nextQueuedDirective`, and limits `STEERING_WAIT_PER_SESSION_MAX` and `STEERING_WAIT_TOTAL_MAX`.
- `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree`, `TREE_ROOT`, and `reposSeam` for tests.

## Contracts

- `SteeringInbox` validates directives and acknowledgements with strict Zod schemas, checks human or agent allowlists, agent actions, body size and hazard pattern, duplicate ids, per-target and per-agent token buckets, and `confirmation-required` when `conflictsWithActivePlan` is set without `confirm: true`. `enqueue` and `acknowledge` run through a serial promise tail, append to `SteeringHistorySink` with up to `STEERING_AUDIT_ATTEMPTS` attempts before mutating in-memory records, and return typed `SteeringResult` failures rather than throwing for those cases. If `persist` throws after a queued audit append, the code appends a `declined`/`withdrawn` acknowledgement and returns `audit-unavailable`.
- `expireStale` throws `RangeError` for invalid `nowMs`; with a TTL it closes due queued records as `declined`/`timeout` at `queuedAtMs + ttlMs`, caps work at `STEERING_EXPIRY_BATCH`, optionally reads open directives through the sink, and reports expired, adopted, failed, deferred, truncated, and read-back-error fields. `restore` skips schema-invalid or agent-governance-failing entries and upgrades queued records when an entry carries an acknowledgement.
- `LiveSessionBoundary.prepareReserved` returns `not-found`, `session-unavailable`, `principal-rate-limited`, or `forbidden/operator-required` results; operator operations require `caller.isOperator`, directive ids are resolved before session access, and `checked`/`recheck` throw `LiveSessionBoundaryError` for unknown prepared tokens. Keyed queue and acknowledgement paths compare request fingerprints and return `idempotency-conflict` on mismatch.
- `acknowledgeSteeringWithState` rejects empty directive ids and memory-push/attention-prefixed ids before the boundary call; after acknowledgement it applies a session-state transition only when `sessionStateForAcknowledgement` returns a target, and returns the acknowledgement with `session_state` set to `applied`, `unchanged`, or `refused`.
- `SteeringWaiters.wait` returns `closed`, `aborted`, `busy`, `timeout`, or `directive`; registration is capped per session and overall, and `finish` removes the waiter, decrements the total, clears its timer, and removes its abort listener.
- `transitionRecord` throws `TypeError` for invalid phase id, state, outcome, or clock date; `emitTransition` calls the fallback only after a primary failure and returns `primary`, `fallback`, or `failed` without throwing from sink calls.

## Connections

- `packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `./index.ts`, and `./presence.ts`.
- `packages/mcp-server/src/planning/steering-tools.ts` depends on Node `crypto`, `@​substrate/audit`, `zod`, admission and event helpers, redaction, presence, idempotency, delivery, session-store, steering-store, and attention/memory-push prefix modules.
- `packages/mcp-server/src/planning/steering-waiters.ts` depends only on types from `./steering.ts`.
- `packages/mcp-server/src/planning/telemetry.ts` depends on metric types from `../greptime.ts` and `../metrics-history.ts`, and session states from `./states.ts`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` depends on Node `crypto`, `os`, and `path`, and on `PlanningFs`-related types from `./index.ts`.

## Review notes

- Check changes to allowlists, agent actions, body limits, hazard normalisation, rate buckets, audit retry, `persist` failure handling, and expiry read-back cursor/throttling, because these determine admission, ordering, and closure.
- Check boundary ordering: repository admission, directive resolution, operator checks, rate reservation, `recheck`, and refusal recording. Verify keyed fingerprints include every field that changes the request.
- In `enqueueAgentMessage` and `enqueueStagedDirective`, verify callers have already established the principal and target authority, because these functions check settings and inbox presence and then call `enqueueDirective` directly.
- Check waiter registration, timer, abort, `notify`, `closeSession`, and `closeAll` paths for double-finish, leaked listeners/timers, and cursor handling in `nextQueuedDirective`.
- Check telemetry sinks for row shape, stored-count handling, dropped-row reporting, and fallback behaviour; check `FakeTree` resolution, symlink, signature, and read-limit behaviour when production `PlanningFs` contracts change.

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
