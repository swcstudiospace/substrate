<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/52)","sourcesHash":"71323ed0ea85ff93d25ccfd9decdd1f574d69cf28802cbcdd54b26371062960a","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/service/capability-router.ts","packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (48/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements capability routing, ledger and memory query parsing, and session checkpoint, context, registry, and replay logic for the MCP server.

## Interface

`packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter`, constructed with a `() => SubstrateConfig["capabilityRouting"]` settings getter; its `route`, `claimCheck`, and `countUngatedClaim` methods have no callers shown in the given source. `packages/mcp-server/src/service/event-query.ts` exports `rowToEvent`, `rowToLedgerEvent` (which calls `rowToEvent`), `wrongType`, `filterText`, `oneOf`, `manyOf`, `manyRepos`, `cursorOf`, `parseIsoBound`, `parseRowLimit`, `parseBooleanFlag`, `payloadPairOf`, and the `LedgerEvent`, `EventQueryInput`, and `EventQueryResult` types. `packages/mcp-server/src/service/memory-search-request.ts` exports `InvalidSearchError`, `ISO_TIMESTAMP_PATTERN`, `isPagedSearch`, `parseMemorySearch`, `storedLedgerId`, `readLedgerBounded`, `capReads`, `ledgerLinks` (which calls the previous three helpers and `capReads`), and related request and reply types. `packages/mcp-server/src/session-context.ts` exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits and budget constants, and source and digest types. `packages/mcp-server/src/session-events.ts` exports payload validators `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `assertPayloadWithinLedgerCap`, id and key helpers `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey`, builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`, `SessionEventError`, and action, trigger, outcome, and refusal constants. `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `detectNodeConflicts`, `leaseLifecycleEvents`, `steeringBindingFor`, `epochRegression`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, row and snapshot types, and row-count maxima. `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint`, `formatReplaySummary`, `mirrorReplaySummary`, and replay and mirror types. `packages/mcp-server/src/session-rollback.testkit.ts` exports `FakeLedger`, `FakeIndex`, `world`, `fakeStores`, `rollbackDepsOf`, `connect`, `connectAs`, `checkpointRequest`, `ckptId`, `rbId`, `entry`, `seedDocuments`, `bankOf`, `withPlaneEnv`, and constants.

## Contracts

`CapabilityRouter.route` returns 503 when mode is `off` and 400 when `requirementsOf` rejects the input; `claimCheck` returns an empty object when mode is `off` or no capabilities are required, returns a refusal object under enforce for missing or malformed requirements, returns an advisory object under advisory, increments per-surface refusal counts only on enforce refusals, and increments the ungated counter only through `countUngatedClaim`. In `packages/mcp-server/src/service/event-query.ts`, filter helpers throw `InvalidEventError` for wrong types, empty identifier text, unknown closed-set values, invalid ISO bounds, non-numeric limits, list lengths outside 1 to 12, malformed cursors, and incomplete or invalid payload pairs; `rowToEvent` returns `{}` payload on JSON parse failure and falls back to the plain event shape when neither derived nor plain hashing reproduces the stored hash. `parseMemorySearch` in `packages/mcp-server/src/service/memory-search-request.ts` throws `InvalidSearchError` for a missing query and prefix, an empty normalised prefix, an invalid `before` cursor, or `before_id` without `before`; `readLedgerBounded` resolves with a reason object on missing client, timeout, or read failure instead of throwing. `assembleSessionContext` in `packages/mcp-server/src/session-context.ts` catches each source read separately, excludes the caller's own session rows and stale presence rows, drops lapsed-lease claims, caps each list and then drops oldest items in `events`, `planning`, `handoffs`, `claims`, `sessions` order until the JSON is at most 24,000 bytes, and always clears its shared deadline. Validators in `packages/mcp-server/src/session-events.ts` throw `SessionEventError` carrying `rule` and `path` for non-objects, unknown or missing keys, content-shaped keys at any depth, payloads over 16,000 UTF-8 bytes, and type, format, range, length, or enum failures, returning fresh objects. `SessionRegistry.current` in `packages/mcp-server/src/session-registry.ts` returns the last successful snapshot with `degraded: true` and empty `lease_events` on store failure, or an empty degraded snapshot when none exists. `replayToCheckpoint` in `packages/mcp-server/src/session-replay.ts` verifies the chain before resolving a checkpoint, returns discriminated `chain-broken`, `not-found`, or `not-a-checkpoint` results, and caps listed actions and summaries; `mirrorReplaySummary` maps a missing sink to `skipped` and a rejecting sink to `failed`.

## Connections

`packages/mcp-server/src/service/capability-router.ts` depends on `../config.ts`, `../capability-routing.ts`, and `../types.ts`. `packages/mcp-server/src/service/event-query.ts` depends on `../event.ts`, `../greptime.ts`, and `../types.ts`. `packages/mcp-server/src/service/memory-search-request.ts` depends on `../event.ts`, `../greptime.ts`, `../memory-graph.ts`, `../memory-policy.ts`, `../memory-search.ts`, and `../types.ts`. `packages/mcp-server/src/session-context.ts` depends on `./deadline.ts`, `./event.ts`, `./planning/presence.ts`, and `./redact.ts`. `packages/mcp-server/src/session-events.ts` depends on `node:crypto`, `./event.ts`, and `./types.ts`. `packages/mcp-server/src/session-registry.ts` depends on `bun` SQL types, `./worktree-registry.ts`, `./lease.ts`, `./types.ts`, and `./fabric/episodic.ts`. `packages/mcp-server/src/session-replay.ts` depends on `./event.ts`, `./session-events.ts`, and `./types.ts`. `packages/mcp-server/src/session-rollback.testkit.ts` depends on the MCP SDK client and in-memory transport, `./config.ts`, `./greptime.ts`, `./hindsight-fake.ts`, `./index-store.ts`, `./mcp.ts`, `./memory-forget.ts`, `./service.ts`, `./session-rollback.ts`, `./corpus/validate.ts`, and `./types.ts`.

## Review notes

Check that changes to `rowToEvent` preserve the exact hashed field set and fallback order, that `CapabilityRouter` counting stays limited to enforce refusals and taken ungated claims, and that filter widening never results from absent-versus-empty input confusion in `packages/mcp-server/src/service/event-query.ts` or `packages/mcp-server/src/service/memory-search-request.ts`. In `packages/mcp-server/src/service/memory-search-request.ts`, verify the shared graph and session exclusion and the 8-read and 1,000 ms caps in `ledgerLinks`. In `packages/mcp-server/src/session-context.ts`, verify list caps, byte-cap drop order, sorting keys, own-session exclusion, and `parseSessionContextArgs` bounds together. In `packages/mcp-server/src/session-events.ts`, verify every new payload field is added to the key allowlists, validators, types, builders, and idempotency-key construction consistently. In `packages/mcp-server/src/session-registry.ts`, verify liveness rules, deterministic sorting, stale labelling, lifecycle pairing, and that no exported entry type gains a lease identifier. In `packages/mcp-server/src/session-replay.ts`, verify chain verification still precedes checkpoint lookup and input events are not mutated.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/service/capability-router.ts`
- `packages/mcp-server/src/service/event-query.ts`
- `packages/mcp-server/src/service/memory-search-request.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-events.ts`
- `packages/mcp-server/src/session-registry.ts`
- `packages/mcp-server/src/session-replay.ts`
- `packages/mcp-server/src/session-rollback.testkit.ts`
