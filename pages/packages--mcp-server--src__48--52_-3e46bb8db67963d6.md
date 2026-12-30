<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/52)","sourcesHash":"a35f5638d0f8f1ae39b2d2f4b40a8efaa4f050fe2a7f9c402baf525286a15d7b","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/service/capability-router.ts","packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (48/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides capability gating, validated ledger and memory queries, live-session context and registry views, and checkpoint, rollback, and replay contracts for sessions.

## Interface

- `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter`, constructed with a settings getter. Its `route` method answers capability-ranking requests, `claimCheck` returns a refusal, advisory, or ungated marker for one claim, and `countUngatedClaim` increments the advisory ungated counter.
- `packages/mcp-server/src/service/event-query.ts` exports `rowToEvent`, `rowToLedgerEvent`, filter parsers `filterText`, `oneOf`, `manyOf`, `manyRepos`, `cursorOf`, `parseIsoBound`, `parseRowLimit`, `parseBooleanFlag`, `payloadPairOf`, `wrongType`, and the types `LedgerEvent`, `EventQueryInput`, and `EventQueryResult`.
- `packages/mcp-server/src/service/memory-search-request.ts` exports `InvalidSearchError`, `ISO_TIMESTAMP_PATTERN`, `isPagedSearch`, `parseMemorySearch`, `storedLedgerId`, `readLedgerBounded`, `capReads`, `ledgerLinks`, and request, reply, and ledger-link types.
- `packages/mcp-server/src/session-context.ts` exports limits and budget constants, source and digest types, `assembleSessionContext`, `parseSessionContextArgs`, and `planningChangedCount`.
- `packages/mcp-server/src/session-events.ts` exports payload types, closed value sets, `SessionEventError`, payload and transcript validators, `assertPayloadWithinLedgerCap`, ID and idempotency-key generators, and builders for checkpoint, rollback, and refused-rollback event drafts.
- `packages/mcp-server/src/session-registry.ts` exports row and entry types, `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, and the `SessionRegistryStore` port.
- `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint`, `formatReplaySummary`, `mirrorReplaySummary`, and replay and mirror types.
- `packages/mcp-server/src/session-rollback.testkit.ts` exports test constants and request builders, `FakeLedger`, `FakeIndex`, store and dependency adapters, `world`, `withPlaneEnv`, `seedDocuments`, and in-process MCP connection helpers.

## Contracts

- `CapabilityRouter.route` returns 503 when routing is off and 400 for invalid `requires`. `claimCheck` returns no result when off or when no capabilities are required; under enforce, missing capabilities and malformed `requires` produce refusals and increment per-surface counters, while under advisory they produce advisories, with malformed requirements also marked ungated.
- `rowToEvent` in `packages/mcp-server/src/service/event-query.ts` parses stored payload JSON, falling back to an empty object on parse failure. It derives typed fields only when the marker or trace-column conditions in the code hold and the recomputed `eventHash` matches the stored hash; otherwise it returns the plain reconstructed event.
- Event filter helpers throw `InvalidEventError` for wrong types, empty normalized identifiers, unknown closed-set values, invalid ISO bounds, malformed cursors, invalid limits, and incomplete or invalid payload pairs. List filters accept one to twelve entries and deduplicate results.
- `parseMemorySearch` throws `InvalidSearchError` when neither query nor normalized subject prefix is present, when `before` is not a valid zoned ISO timestamp under its calendar checks, or when `before_id` appears without `before` or is empty. `readLedgerBounded` converts timeout, missing client, and read failure into a reason value. `ledgerLinks` caps distinct graph and session reads at eight and excludes graph or session IDs shared with entries rejected by the optional allowance predicate.
- `assembleSessionContext` in `packages/mcp-server/src/session-context.ts` caps each list, excludes the requesting session and stale presence rows, filters expired claims, sorts newest first with deterministic tie-breakers, records truncation, converts source absence or failure into notes, and drops oldest items in a fixed list order until the JSON digest fits 24,000 bytes.
- Session-event validators throw `SessionEventError` with a rule and path for non-objects, non-JSON or oversized payloads, content-shaped keys at any depth, unknown or missing keys, wrong types, invalid formats, out-of-range values, and invalid enum members. Refused-rollback drafts have no idempotency key.
- `buildSessionRegistry` in `packages/mcp-server/src/session-registry.ts` deduplicates and deterministically sorts entries. `detectSessionConflicts` reports a worktree and file only when at least two distinct sessions touch it. `SessionRegistry.current` returns the last successful snapshot, or an empty snapshot, with `degraded: true` after a store failure.
- `replayToCheckpoint` in `packages/mcp-server/src/session-replay.ts` verifies the chain before resolving a checkpoint and returns distinct `chain-broken`, `not-found`, and `not-a-checkpoint` results. `mirrorReplaySummary` reports each sink as posted, skipped, or failed.

## Connections

- `packages/mcp-server/src/service/capability-router.ts` depends on `../config.ts`, `../capability-routing.ts`, and `../types.ts`.
- `packages/mcp-server/src/service/event-query.ts` depends on `../event.ts`, `../greptime.ts`, and `../types.ts`; `packages/mcp-server/src/service/memory-search-request.ts` depends on `../event.ts`, `../greptime.ts`, `../memory-graph.ts`, `../memory-policy.ts`, `../memory-search.ts`, and `../types.ts`.
- `packages/mcp-server/src/session-context.ts` depends on `./deadline.ts`, `./event.ts`, `./planning/presence.ts`, and `./redact.ts`. `packages/mcp-server/src/session-events.ts` depends on `node:crypto`, `./event.ts`, and `./types.ts`.
- `packages/mcp-server/src/session-registry.ts` depends on `bun` SQL types, `./worktree-registry.ts`, `./lease.ts`, `./types.ts`, and `./fabric/episodic.ts`. `packages/mcp-server/src/session-replay.ts` depends on `./event.ts`, `./session-events.ts`, and `./types.ts`.
- `packages/mcp-server/src/session-rollback.testkit.ts` connects the MCP SDK, configuration, Greptime and index-store types, the Hindsight fake, MCP server creation, memory-forget checks, and `Substrate` from `./service.ts`.

## Review notes

- Check changes to `rowToEvent` against both derived and plain hash shapes, and check malformed-payload handling.
- Check capability changes for mode-specific counting, especially that ungated claims are counted separately from refusals.
- Check memory-link changes for the read budget, read cap, ordering reversal for causal reads, and exclusion of shared cross-scope identifiers.
- Check session-context changes for list caps, byte-cap drop order, own-session filtering, stale-presence and expired-claim filtering, and per-source failure handling.
- Check session-event changes for closed key sets, content-key rejection, payload size, ID formats, and whether idempotency keys remain stable for replays.
- Check registry changes for liveness rules, deterministic ordering, conflict grouping, and degraded fallback; registry entries expose no `lease_id` field.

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
