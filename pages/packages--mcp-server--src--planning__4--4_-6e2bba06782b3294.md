<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (4/4)","sourcesHash":"8b51d6f9768d2b96229e751ab8e3c5de457b95591d964b51d809174f7327f6d6","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/planning/steering-tools.ts","packages/mcp-server/src/planning/steering-waiters.ts","packages/mcp-server/src/planning/steering.ts","packages/mcp-server/src/planning/telemetry.ts","packages/mcp-server/src/planning/tree.fixtures.ts"]} -->
# packages/mcp-server/src/planning (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed steering directives for live planning sessions, their long-poll delivery, session-transition telemetry, and an in-memory filesystem used by planning tests.

## Interface

`packages/mcp-server/src/planning/steering.ts` exports `SteeringInbox`, directive and acknowledgement schemas, settings loaders `loadSteeringSettings` and `loadSteeringExpirySettings`, `steeringToolsRegistered`, `compareDirectives`, `steeringRecordsFromEntries`, and related types and constants. `packages/mcp-server/src/planning/steering-tools.ts` exports input schemas, `LiveSessionBoundary`, `LiveSessionBoundaryError`, `queueSteering`, `acknowledgeSteering`, `acknowledgeSteeringWithState`, `listSteering`, `enqueueAgentMessage`, `enqueueStagedDirective`, and `steeringFailed`; these operate through the injected `SteeringWiring`. `packages/mcp-server/src/planning/steering-waiters.ts` exports `SteeringWaiters` and `nextQueuedDirective`, which reads queued records from a `SteeringInbox`. `packages/mcp-server/src/planning/telemetry.ts` exports `transitionRecord`, `greptimeMetricSink`, `stdoutMetricSink`, and `emitTransition`. `packages/mcp-server/src/planning/tree.fixtures.ts` exports `FakeTree`, `TREE_ROOT`, and `reposSeam` for tests. Callers outside the supplied source are not shown.

## Contracts

`SteeringInbox` serialises mutations through a promise tail. `enqueue` validates the directive, applies human or agent authorisation, rejects duplicate ids, applies per-target and agent-author rate buckets, audits with up to two attempts, optionally persists, and only then stores the record. Agent authors must be on the agent allowlist and not the human allowlist, may use only `annotate` or `redirect`, are limited to 1,024 characters, and are rejected when the normalised body matches `STEERING_AGENT_HAZARD_RE`. `acknowledge` rejects unknown, already-acknowledged, or wrong-session directives, and requires `confirm: true` for `applied` when `conflictsWithActivePlan` is set. `restore` does not audit, skips invalid entries, and skips agent rows failing current agent governance. `expireStale` audits `declined` with reason `timeout` at the deadline before changing state, batches work, and reports expired, adopted, failed, and deferred directives.

`LiveSessionBoundary` rate-limits before preparation, applies `admitRepo` before consulting session authority when both are present, resolves directive targets, rejects operator operations from non-operators, and records denials with a SHA-256 digest of at most 128 target characters. Prepared calls are stored in a `WeakMap` behind branded tokens; `checked` throws `LiveSessionBoundaryError` for unknown tokens. Keyed queue and acknowledgement paths compare request fingerprints and return `idempotency-conflict` on mismatch. `acknowledgeSteeringWithState` returns the acknowledgement even when the session-state port fails, adding `session_state` to describe the transition result and `checkpoint_hint` only when the session moved and a later recheck succeeds.

`SteeringWaiters.wait` returns `busy` at the per-session or total limit, resolves immediately when `check` already finds a directive, and uses a completion guard while removing the waiter, timer, and abort listener. `nextQueuedDirective` returns entries after the delivery sequence of `after`, excluding held ids when supplied. `transitionRecord` throws `TypeError` for invalid phase, state, outcome, or clock values; `emitTransition` tries the primary sink once, then the fallback once.

## Connections

`packages/mcp-server/src/planning/steering.ts` depends on `zod`, `../redact.ts`, `../types.ts`, `./index.ts`, `./steering-anonymous-mode.ts`, and `./presence.ts`. `packages/mcp-server/src/planning/steering-tools.ts` depends on admission limits, audit transport types, observation and event helpers, redaction, steering idempotency, live-session store types, delivery helpers, attention and memory-push prefixes, and durable steering replies. `packages/mcp-server/src/planning/steering-waiters.ts` depends only on steering inbox types shown here. `packages/mcp-server/src/planning/telemetry.ts` depends on Greptime and metrics-history types and session states. `packages/mcp-server/src/planning/tree.fixtures.ts` implements the `PlanningFs` surface from `./index.ts`.

## Review notes

Check audit-before-effect ordering, sequence allocation and durable seeding, expiry read-back cursor and generation handling, and rate-bucket behaviour when the clock moves backwards. For boundary changes, verify repository admission precedes session reads, operator checks remain enforced, and agent principals still come from server-side binding resolution rather than request fields. For waiter changes, verify every exit path cleans up and respects both limits. For telemetry, preserve the closed record fields and typed failure results. For `FakeTree`, preserve `openRead` accept, limit, signature, and refusal behaviour.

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
