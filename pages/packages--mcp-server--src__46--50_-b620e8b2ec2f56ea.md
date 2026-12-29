<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/50)","sourcesHash":"0092e7d6f12165bd71f8e5fdf2a02ffe8f7c36f532f0cbeadbb8f34d16e7f3c4","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (46/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` handles ledger event reads, memory-search enrichment, cross-session context and rollback support, plus the checkpoint contracts and test fakes behind them.

## Interface

`packages/mcp-server/src/service/event-query.ts` exports `rowToEvent`, `rowToLedgerEvent`, the filter validators `filterText`, `oneOf`, `manyOf`, `manyRepos`, `cursorOf`, `parseIsoBound`, `parseRowLimit`, `parseBooleanFlag`, `payloadPairOf`, `wrongType`, and the `LedgerEvent`, `EventQueryInput` and `EventQueryResult` types. `packages/mcp-server/src/service/memory-search-request.ts` exports `InvalidSearchError`, `ISO_TIMESTAMP_PATTERN`, `isPagedSearch`, `parseMemorySearch`, `storedLedgerId`, `readLedgerBounded`, `capReads`, `ledgerLinks` and the request and reply types. `packages/mcp-server/src/session-context.ts` exports the `SESSION_CONTEXT_*`, `HANDOFF_READ_LIMIT` and `OPEN_GRAPHS_READ_LIMIT` constants, `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount` and the source and digest types. `packages/mcp-server/src/session-events.ts` exports the action, trigger, outcome and refusal constants, `SessionEventError`, `assertPayloadWithinLedgerCap`, `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey` and the three `build*Event` builders. `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry` and the registry types. `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint`, `formatReplaySummary`, `mirrorReplaySummary` and the replay types. `packages/mcp-server/src/session-rollback.testkit.ts` exports `FakeLedger`, `FakeIndex`, `world`, `connect`, `connectAs`, `checkpointRequest`, `entry` and the id helpers.

## Contracts

In `event-query.ts`, `rowToEvent` rebuilds a `SubstrateEvent` from loosely typed rows, converting `ts` from epoch millis to ISO and falling back to `{}` on unparsable payload JSON. Typed fields and `trace_id` are only kept when `eventHash` of the derived shape equals the stored hash; otherwise the plain shape is returned. The filter validators throw `InvalidEventError` on wrong types, empty identifiers, unknown enum values, invalid ISO bounds, non-numeric limits and incomplete or malformed payload pairs. `manyOf`, `manyRepos` and the cursor parser enforce 1–12 deduped members and the `<​ts>|<​id>` cursor shape. `parseMemorySearch` throws `InvalidSearchError` when both `query` and `subject_prefix` are absent, when a normalised prefix is empty, when `before` fails its calendar and zone checks, or when `before_id` appears without `before`. `ledgerLinks` caps ledger reads at 8 distinct graphs and sessions, bounds each at 1000 ms, excludes graphs and sessions shared with filtered-out entries, and turns failures into named reasons. `assembleSessionContext` excludes the caller's own session, stale presence rows and lapsed leases, applies per-list caps, applies `redact` and text truncation to output strings, and drops oldest items in the order `events`, `planning`, `handoffs`, `claims`, `sessions` until the digest fits `SESSION_CONTEXT_MAX_BYTES`. Individual source failures become `notes` entries. The `session-events.ts` validators throw `SessionEventError` with a `rule` and `path`, reject unknown and missing keys, content-shaped keys at any depth, payloads over `LEDGER_PAYLOAD_MAX_BYTES`, control characters, and values failing the id, hex and enum patterns; `parseTranscriptRef` also requires `entry_id` or `turn_no`, and `parseCheckpointPayload` rejects `prev_ckpt_id` equal to `ckpt_id`. `buildRollbackRefusedEvent` returns no `idempotency_key`, while the other builders do. `buildSessionRegistry` treats a session as live through an unclosed unexpired binding, a `held` lease or a worktree seen within its TTL, dedupes entries and sorts deterministically; `SessionRegistry.current` returns the last-known snapshot or an empty one with `degraded: true` on store failure. `replayToCheckpoint` verifies the chain before resolving a checkpoint and returns `chain-broken`, `not-found` or `not-a-checkpoint` results instead of folding on failure; `mirrorReplaySummary` returns per-target `posted`, `skipped` or `failed` without throwing.

## Connections

`event-query.ts` depends on `../event.ts` and `../greptime.ts`. `memory-search-request.ts` depends on `../event.ts`, `../greptime.ts`, `../memory-graph.ts`, `../memory-policy.ts` and `../memory-search.ts`. `session-context.ts` depends on `./deadline.ts`, `./event.ts`, `./planning/presence.ts` and `./redact.ts`. `session-events.ts` depends on `node:crypto`, `./event.ts` and `./types.ts`. `session-registry.ts` depends on `bun` SQL types, `./worktree-registry.ts`, `./lease.ts`, `./types.ts` and `./fabric/episodic.ts`. `session-replay.ts` depends on `./event.ts` and `./session-events.ts`. The testkit depends on the MCP SDK, `./config.ts`, `./greptime.ts`, `./hindsight-fake.ts`, `./index-store.ts`, `./mcp.ts`, `./memory-forget.ts`, `./service.ts`, `./session-rollback.ts` and `./corpus/validate.ts`.

## Review notes

Check any change to `rowToEvent` against the hashed event shape, since a field added or mistyped there silently changes hash verification outcomes. Check filter changes for read-widening: several validators deliberately refuse inputs that a looser parser would treat as absent. Check `ledgerLinks` for cross-scope leakage through shared graph or session ids, and `assembleSessionContext` for bound, deadline and drop-order regressions. Check `session-events.ts` for new keys or looser patterns that admit content-shaped data or path-like ids. Check `session-registry.ts` that no `lease_id` reaches `RegistryEntry` and that liveness still matches `leaseState`. Check `session-replay.ts` that chain verification still precedes checkpoint resolution. Check the testkit fakes against the real `GreptimeClient` and index behaviour they stand in for, especially `queryEvents` filtering, ordering and limit handling.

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

- `packages/mcp-server/src/service/event-query.ts`
- `packages/mcp-server/src/service/memory-search-request.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-events.ts`
- `packages/mcp-server/src/session-registry.ts`
- `packages/mcp-server/src/session-replay.ts`
- `packages/mcp-server/src/session-rollback.testkit.ts`
