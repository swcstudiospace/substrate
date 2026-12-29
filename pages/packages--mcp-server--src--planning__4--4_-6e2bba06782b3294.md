<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"7047344bedc424add6626e6954f46117de551679c57107e00b42cecc282fccd4","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed live-session steering, long-poll delivery, session-state telemetry, and the in-memory filesystem used by planning tests.

## Interface

- `packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox`, its directive, acknowledgement, restore, and expiry schemas and reports, plus `loadSteeringSettings`, `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, and `steeringRecordsFromEntries`. `SteeringHistorySink`, `SteeringClock`, and `SteeringPolicy` are injected ports.
- `packages/mcp-server/src/planning/steering-tools.ts` exports Zod inputs for steering queue, acknowledge, list, live-session update and target, and docs search. It exports `LiveSessionBoundary`, `LiveSessionBoundaryError`, `queueSteering`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, `listSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, and `steeringFailed`. `SteeringWiring` supplies the inbox, clock, boundary, idempotency store, audit executor, and optional durable and attention ports.
- `packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters`, `nextQueuedDirective`, wait limits of 4 per session and 256 total, and the `SteeringWaitResult` and `QueuedDelivery` types. `wait`, `notify`, `closeSession`, and `closeAll` manage held long-poll requests.
- `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition`, with `TRANSITION_SERIES` set to `planning.transition`.
- `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree` and `reposSeam`, implementing `PlanningFs` from `packages/mcp-server/src/planning/index.ts` for tests.

## Contracts

- `SteeringInbox` serialises mutations through one promise tail. `enqueue` validates with `SteeringDirectiveSchema`, checks human or agent allowlists, rejects duplicate ids, applies per-target and per-agent token buckets, audits with at most `STEERING_AUDIT_ATTEMPTS` of 2, then stores the record. Agent authors are limited to `annotate` and `redirect`, bodies of at most `STEERING_AGENT_BODY_MAX`, and bodies matching `STEERING_AGENT_HAZARD_RE` after NFKC normalisation, zero-width removal, and control-character replacement. If `persist` throws after a successful queue audit, the code audits a `declined` acknowledgement with reason `withdrawn` and returns `audit-unavailable`.
- `acknowledge` rejects unknown, already-acknowledged, and wrong-session directives. An `applied` outcome for a directive with `conflictsWithActivePlan` requires `confirm: true`. A system `reason` is only valid with `declined`.
- `restore` never audits and is idempotent except for upgrading a queued record to acknowledged. Invalid entries and agent rows failing current agent governance are skipped. `expireStale` closes due queued directives as `declined` with reason `timeout` at `queuedAtMs + ttlMs`, in batches of `STEERING_EXPIRY_BATCH`, optionally reading back open directives at most once per `STEERING_READ_BACK_INTERVAL_MS`.
- `LiveSessionBoundary` rate-limits by caller surface and read or write class before preparation. It returns `not-found`, `session-unavailable`, `principal-rate-limited`, `audit-unavailable`, or `forbidden` with reason `operator-required`. Directive ids are resolved through in-memory and durable resolvers, and `owner-transition` checks the scoped `repo_id` against the snapshot. `queueSteering` and acknowledgement paths replay keyed requests by fingerprint, returning `idempotency-conflict` for a different request under the same key. `acknowledgeSteeringWithState` returns early for memory-push and attention directive prefixes and reports session movement separately from the acknowledgement.
- `SteeringWaiters.wait` returns immediately for an existing directive, `busy`, `aborted`, or `closed`. Each registered waiter is removed exactly once by its `finish` path, which also clears its timer and abort listener. `nextQueuedDirective` orders by inbox delivery sequence, falling back to all queued records when the cursor is unknown.
- `transitionRecord` throws `TypeError` for an invalid phase id, state, outcome, or clock value. `emitTransition` tries the primary sink once, then the fallback once, and returns `primary`, `fallback`, or `failed` without throwing.

## Connections

- `packages/mcp-server/src/planning/steering-tools.ts` depends on `packages/mcp-server/src/admission.ts` for bucket limits, `packages/mcp-server/src/event.ts` for idempotency-key and repo scoping, `packages/mcp-server/src/redact.ts` for body redaction, and the sibling steering idempotency, session-store, delivery, and store modules.
- `packages/mcp-server/src/planning/steering.ts` depends on `packages/mcp-server/src/redact.ts` and `SESSION_ID_RE` from `packages/mcp-server/src/planning/presence.ts`.
- `packages/mcp-server/src/planning/telemetry.ts` depends on metric types from `packages/mcp-server/src/greptime.ts` and `packages/mcp-server/src/metrics-history.ts`, and states from `packages/mcp-server/src/planning/states.ts`.

## Review notes

- Check that any new steering operation passes through `LiveSessionBoundary` and `executeLiveCall` with the correct operation, session id, directive id, and binding.
- Check idempotency fingerprints include every field that changes the request effect, and that durable replay returns the stored sequence and reply.
- Check audit ordering, retry counts, expiry read-back cursor handling, and rate-bucket updates after behaviour changes.
- Check waiter cleanup on directive, timeout, abort, session-close, and shutdown paths, and that limits are enforced before registration.
- Check telemetry changes only emit the closed `TransitionLine` fields and preserve the primary-then-fallback result shape.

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
