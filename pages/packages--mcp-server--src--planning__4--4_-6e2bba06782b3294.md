<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"feb00ba34938ac61787d85a505c0c593ed09ec0b5a9f86d87652a51f1cb2083a","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements queued steering directives to live planning sessions, their acknowledgement and session-state effects, long-poll delivery, transition telemetry, and in-memory filesystem fixtures for tests.

## Interface

- `packages/mcp-server/src/planning/steering-tools.ts` exports Zod inputs `STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `STEERING_LIST_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, `DOCS_SEARCH_INPUT`, plus `SESSION_BINDING_INPUT` and `STEERING_IDEMPOTENCY_KEY_INPUT`.
- Same file exports `LiveSessionBoundary` (`reserve`, `prepare`, `prepareBatch`, `resolveProposer`, `resolveOwnSession`, `liveSessionIn`, `checked`, `recheck`), `LiveSessionBoundaryError`, `liveSessionNotFound`, `SteeringWiring`, result types, `steeringFailed`, `queueSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, `acknowledgeSteering`, `listSteering`, and `acknowledgeSteeringWithState`.
- `packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox` (`enqueue`, `acknowledge`, `restore`, `expireStale`, `get`, `queuedFor`, `pendingFor`, `recordsFor`, `sequenceOf`, `seedSequence`, `seedSequenceFor`, `noteSessionMoved`, `isAgentPrincipal`), directive/acknowledgement schemas, `loadSteeringSettings`, `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, and `steeringRecordsFromEntries`.
- `packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters` (`wait`, `notify`, `closeSession`, `closeAll`, `size`), `nextQueuedDirective`, and limits `STEERING_WAIT_PER_SESSION_MAX` and `STEERING_WAIT_TOTAL_MAX`.
- `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree` implementing `PlanningFs` and `reposSeam` for tests.

## Contracts

- `LiveSessionBoundary.prepareReserved` in `packages/mcp-server/src/planning/steering-tools.ts` applies `admitRepo` before consulting `authority`; null authority returns `session-unavailable`; mismatched directive target, surface, or `owner-transition` repo returns `not-found` via `deny`; `operator-queue`/`operator-ack` without `isOperator` returns `forbidden/operator-required`.
- `reserve` buckets by caller principal and read/write class using `bucketStep`/`limitFor`; excess returns `principal-rate-limited` with `retry_after_s`.
- Idempotent queue/acknowledge paths serialize by surface and key, fingerprint requests, return `idempotency-conflict` on fingerprint mismatch, replay stored replies, and require a delivery sequence or throw.
- `SteeringInbox` in `packages/mcp-server/src/planning/steering.ts` validates with Zod, redacts bodies, enforces human/agent allowlists, agent action/body/hazard rules, duplicate IDs, per-target and per-agent token buckets, and `confirmation-required` for conflicting `applied` acknowledgements. Audit append is retried up to `STEERING_AUDIT_ATTEMPTS` before state changes; failure returns `audit-unavailable`.
- `expireStale` closes due queued directives as `declined`/`timeout` at `queuedAtMs + ttl`, batches to `STEERING_EXPIRY_BATCH`, paginates durable read-back, and reports `expired`, `adopted`, `failed`, `deferred`, `readBackTruncated`, and `readBackErrorCode`.
- `SteeringWaiters.wait` returns immediately for ready directives, `busy` at per-session/total limits, `aborted`, `timeout`, or `closed`; `finish` removes the waiter, decrements `total`, removes the abort listener, and clears the timer once.
- `transitionRecord` in `packages/mcp-server/src/planning/telemetry.ts` throws `TypeError` for invalid phase, state, outcome, or clock; `emitTransition` tries primary once, then fallback once, and returns typed failures.

## Connections

- `packages/mcp-server/src/planning/steering-tools.ts` depends on `../admission.ts`, `../event.ts`, `../redact.ts`, `../anda-attention.ts`, `../memory-push.ts`, `./presence.ts`, `./steering-idempotency.ts`, `./steering-sessions-store.ts`, `./steering-delivery.ts`, `./steering-store.ts`, and `./steering.ts`.
- `packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `./index.ts` (`errnoCode`), and `./presence.ts`.
- `packages/mcp-server/src/planning/steering-waiters.ts` depends only on types from `./steering.ts`.
- `packages/mcp-server/src/planning/telemetry.ts` depends on `../greptime.ts`, `../metrics-history.ts`, and `./states.ts`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` depends on `node:crypto`, `node:os`, `node:path`, and `PlanningFs` types from `./index.ts`.

## Review notes

- Check ordering in `prepareReserved`, `queueSteering`, and `acknowledgeSteeringWithState`: repo admission, boundary checks, settings/inbox checks, derived-ID refusals, and audit/idempotency must not be reordered.
- Check fingerprint fields, redaction, sequence seeding, and durable replay when changing keyed queue or acknowledgement.
- Check `SteeringInbox` lock use, read-back generation/cursor handling, expiry adoption, and bucket updates on failure paths.
- Check waiter registration, abort/timer cleanup, and `notify` exception handling when changing long-poll behaviour.
- Check that `FakeTree` counters, symlink resolution, and `openRead` accept/reuse behaviour still match the production `PlanningFs` contract used by tests.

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
