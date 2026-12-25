<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"cc3addfaafc0228df1958706c3477f776a48bb97837aaae6a40cec3151f963b6","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/planning` implements steering directives for live planning sessions, including queueing, acknowledgement, waiting, transition metrics, and filesystem test fixtures.

## Interface

- `packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox`, `SteeringDirectiveSchema`, `SteeringAcknowledgementSchema`, `loadSteeringSettings`, `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, `steeringRecordsFromEntries`, and steering constants, types, and error shapes.
- `packages/mcp-server/src/planning/steering-tools.ts` exports Zod inputs `STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `STEERING_LIST_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, and `DOCS_SEARCH_INPUT`; `LiveSessionBoundary`, `LiveSessionBoundaryError`, `liveSessionNotFound`, and `STEERING_REFUSED_ACTION`; and operations `queueSteering`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, `listSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, and `steeringFailed`. No external callers are shown; internally these operations run through `SteeringWiring.executeLiveCall` and use `SteeringWiring.boundary` and `SteeringWiring.inbox`.
- `packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters`, `nextQueuedDirective`, `STEERING_WAIT_PER_SESSION_MAX`, and `STEERING_WAIT_TOTAL_MAX`.
- `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, `emitTransition`, `TRANSITION_SERIES`, and `TRANSITION_OUTCOMES`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree`, `TREE_ROOT`, and `reposSeam` for tests.

## Contracts

- `SteeringInbox.enqueue` and `acknowledge` run through a serial promise tail. `enqueue` validates with `SteeringDirectiveSchema`, checks human or agent allowlists, rejects duplicate ids, applies per-target token buckets and an additional per-author bucket for agents, audits before storing, and only then records the directive and delivery sequence.
- Agent directives are rejected when the principal is absent from the agent allowlist, is also a human principal, uses an action outside `annotate`/`redirect`, exceeds `STEERING_AGENT_BODY_MAX`, or matches `STEERING_AGENT_HAZARD_RE` after NFKC normalisation and removal or replacement of specified zero-width and control characters. Agent principals are rejected in `acknowledgeSteeringEffect` with `agent-acknowledge-refused`.
- Audit appends use `STEERING_AUDIT_ATTEMPTS` attempts. Exhaustion returns `audit-unavailable` and does not queue or acknowledge. A conflicting plan acknowledgement with `applied` and no `confirm: true` returns `confirmation-required`. Missing, wrong-session, and already-acknowledged directives return `not-found`, `wrong-session`, and `already-acknowledged`.
- `expireStale` closes due queued directives as `declined` with reason `timeout`, using the deadline as audit time, at most `STEERING_EXPIRY_BATCH` per pass, with paged durable read-back throttled by `STEERING_READ_BACK_INTERVAL_MS` and generation checks.
- `LiveSessionBoundary.reserve` groups invocations by caller and read/write class and returns `principal-rate-limited` with `retry_after_s`. `prepareReserved` applies `admitRepo` before authority reads, returns `session-unavailable` when authority is null, resolves directive targets before session access, and returns `forbidden` for `operator-queue` or `operator-ack` when `isOperator` is false. `checked` and `recheck` throw `LiveSessionBoundaryError` for unknown prepared tokens.
- Keyed queue and acknowledgement paths compare request fingerprints. A mismatch returns `idempotency-conflict`; a missing delivery sequence throws an `Error`. `acknowledgeSteeringWithState` returns `invalid-acknowledgement` before session access for ids starting with `MEMORY_PUSH_PREFIX` or `ATTENTION_DIRECTIVE_PREFIX`.
- `SteeringWaiters.wait` returns `closed`, `aborted`, `directive`, `timeout`, or `busy`; per-session and total limits are checked before registering a waiter.
- `transitionRecord` throws `TypeError` for invalid phase id, states, outcome, or clock value. `emitTransition` tries the primary sink once, then the fallback once, and returns `primary`, `fallback`, or `failed`.

## Connections

- `packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `./index.ts` for `errnoCode`, and `./presence.ts` for `SESSION_ID_RE`.
- `packages/mcp-server/src/planning/steering-tools.ts` depends on `node:crypto`, `@​substrate/audit`, `../admission.ts`, `../observe.ts`, `../event.ts`, `../redact.ts`, `./steering-idempotency.ts`, `./steering-sessions-store.ts`, `./steering-delivery.ts`, `./steering-store.ts`, `./steering.ts`, `../anda-attention.ts`, and `../memory-push.ts`.
- `packages/mcp-server/src/planning/steering-waiters.ts` depends only on types from `./steering.ts`.
- `packages/mcp-server/src/planning/telemetry.ts` depends on `../greptime.ts`, `../metrics-history.ts`, and `./states.ts`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` depends on `node:crypto`, `node:os`, `node:path`, and `PlanningFs` types from `./index.ts`.

## Review notes

- Check that any change to directive, acknowledgement, or restore schemas keeps queueing, acknowledgement, restore, and read-back validation aligned, including redaction of `body` and field-path-only validation issues.
- Check ordering changes against audit-before-store behaviour, token-bucket updates, per-session delivery sequences, durable sequence seeding, and expiry read-back cursor advancement.
- Check changes to `LiveSessionBoundary` for admission order, directive-target resolution, operator checks, refusal recording, and preservation of prepared-call state across `checked` and `recheck`.
- Check idempotency changes in both in-memory and durable paths, especially fingerprint inputs, conflict handling, and cases where a refused acknowledgement is not stored.
- Check waiter changes for limit handling, timer and abort-listener cleanup, and `notify`, `closeSession`, and `closeAll` behaviour.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-snapshot.ts`
- `packages/mcp-server/src/steering-messaging.ts`
- `packages/mcp-server/src/steering-phase.ts`

## Files

- `packages/mcp-server/src/planning/steering-tools.ts`
- `packages/mcp-server/src/planning/steering-waiters.ts`
- `packages/mcp-server/src/planning/steering.ts`
- `packages/mcp-server/src/planning/telemetry.ts`
- `packages/mcp-server/src/planning/tree.fixtures.ts`
