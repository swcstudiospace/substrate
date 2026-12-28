<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/50)","sourcesHash":"8fba442a1b7d22dce6907eaadb0cd492e5810e9375c5741d4488da6710341daf","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (46/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides validation, reconstruction, and read-only assembly for ledger events, memory search, session context, checkpoints, rollback contracts, live-session registries, and replay.

## Interface

- `packages/mcp-server/src/service/event-query.ts` exports `rowToEvent`, `rowToLedgerEvent`, `wrongType`, `filterText`, `oneOf`, `manyOf`, `manyRepos`, `cursorOf`, `parseIsoBound`, `parseRowLimit`, `parseBooleanFlag`, `payloadPairOf`, plus `LedgerEvent`, `EventQueryInput`, and `EventQueryResult` types. `rowToLedgerEvent` calls `rowToEvent` and optionally drops `payload`.
- `packages/mcp-server/src/service/memory-search-request.ts` exports `InvalidSearchError`, `ISO_TIMESTAMP_PATTERN`, `MemorySearchRequest`, `isPagedSearch`, `parseMemorySearch`, `storedLedgerId`, `readLedgerBounded`, `capReads`, `ledgerLinks`, and reply/link option types. `ledgerLinks` calls `readLedgerBounded`, `graphLinks`, and `causalChain`.
- `packages/mcp-server/src/session-context.ts` exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits/budget constants, disabled-reason constants, and source/digest/request types.
- `packages/mcp-server/src/session-events.ts` exports action/trigger/outcome/reason constants, payload and draft types, `SessionEventError`, `assertPayloadWithinLedgerCap`, `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey`, and the three `build*Event` functions.
- `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, row/entry/snapshot/store types, and read caps.
- `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint`, `formatReplaySummary`, `mirrorReplaySummary`, replay/mirror types, and summary caps.
- `packages/mcp-server/src/session-rollback.testkit.ts` exports test fakes and helpers including `FakeLedger`, `FakeIndex`, `world`, `connect`, `connectAs`, `checkpointRequest`, `ckptId`, and `rbId`.

## Contracts

- `packages/mcp-server/src/service/event-query.ts` throws `InvalidEventError` for wrong filter types, empty normalized identifiers, unknown closed-set values, malformed ISO bounds or cursors, non-number limits, non-boolean flags, unpaired `payload_key`/`payload_value`, and invalid payload key/value. List filters accept 1 to 12 entries and deduplicate. `rowToEvent` returns `{}` payload on JSON parse failure and verifies typed-field reconstruction against `eventHash`, falling back to the plain event shape when neither derived nor traced shape matches.
- `packages/mcp-server/src/service/memory-search-request.ts` throws `InvalidSearchError` when both `query` and usable `subject_prefix` are absent, when `subject_prefix` normalizes to empty, when `before` fails the ISO cursor checks, when `before_id` lacks `before`, or when `before_id` is empty. `readLedgerBounded` returns `{reason}` instead of throwing on null client, timeout, or rejection; `ledgerLinks` caps graph/session reads at 8, excludes ids shared with disallowed entries, and omits failed reads while collecting reasons.
- `packages/mcp-server/src/session-context.ts` caps each list and the serialized digest at 24,000 bytes, dropping oldest items in `events`, `planning`, `handoffs`, `claims`, `sessions` order. Source absence, rejection, or deadline expiry becomes a `notes` entry and an empty list. `parseSessionContextArgs` rejects missing/invalid `repo_id`, malformed `session_id`, and limits outside integers 1 to 100.
- `packages/mcp-server/src/session-events.ts` throws `SessionEventError` with `rule` and `path` for non-objects, non-JSON or oversized payloads over 16,000 bytes, content-shaped keys at any depth, unknown/missing keys, bad types, formats, ranges, enums, and missing `entry_id`/`turn_no`. Builders re-validate through the parsers; refusal drafts carry no `idempotency_key`.
- `packages/mcp-server/src/session-registry.ts` counts a session live only via an unclosed unexpired binding, a `held` lease, or a worktree seen within TTL, deduplicates and sorts deterministically, and omits `lease_id` from entries. `SessionRegistry.current` returns the last-known snapshot or an empty snapshot with `degraded: true` on store failure.
- `packages/mcp-server/src/session-replay.ts` returns `chain-broken` before checkpoint lookup when `verifyChain` fails, `not-found` for missing selectors/checkpoints, and `not-a-checkpoint` when `eventId` does not carry the checkpoint action. `mirrorReplaySummary` returns `skipped`/`failed` per missing/failing sink and does not throw.

## Connections

- `packages/mcp-server/src/service/event-query.ts` depends on `../event.ts`, `../greptime.ts`, and `../types.ts`.
- `packages/mcp-server/src/service/memory-search-request.ts` depends on `../event.ts`, `../greptime.ts`, `../memory-graph.ts`, `../memory-policy.ts`, `../memory-search.ts`, and `../types.ts`.
- `packages/mcp-server/src/session-context.ts` depends on `./deadline.ts`, `./event.ts`, `./planning/presence.ts`, and `./redact.ts`.
- `packages/mcp-server/src/session-events.ts` depends on `node:crypto`, `./event.ts`, and `./types.ts`.
- `packages/mcp-server/src/session-registry.ts` depends on `bun` SQL typing, `./worktree-registry.ts`, `./lease.ts`, `./types.ts`, and `./fabric/episodic.ts`.
- `packages/mcp-server/src/session-replay.ts` depends on `./event.ts`, `./session-events.ts`, and `./types.ts`.
- `packages/mcp-server/src/session-rollback.testkit.ts` depends on the MCP SDK, `./config.ts`, `./greptime.ts`, `./hindsight-fake.ts`, `./index-store.ts`, `./mcp.ts`, `./memory-forget.ts`, `./service.ts`, `./session-rollback.ts`, `./corpus/validate.ts`, and `./types.ts`.

## Review notes

- Check that any new filter in `packages/mcp-server/src/service/event-query.ts` refuses present-but-empty/unknown values rather than widening the read, and that new list filters keep the 1-to-12 bound.
- Check hash-shape changes in `rowToEvent` against both derived and plain verification paths, and cursor changes against `(ts, id)` ordering.
- Check `packages/mcp-server/src/session-events.ts` for new keys at every nesting depth: allowed-key lists, content-key rejection, size cap, and deterministic draft summaries/idempotency keys must move together.
- Check scope filtering in `ledgerLinks` and live/lease/TTL rules in `buildSessionRegistry` before changing caps, ordering, or entry fields, since output determinism and cross-scope exclusion are enforced there.
- Check `packages/mcp-server/src/session-context.ts` byte-fitting and `truncated` flags whenever limits, redaction lengths, source notes, or drop order change.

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
