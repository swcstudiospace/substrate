<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/51)","sourcesHash":"a35f5638d0f8f1ae39b2d2f4b40a8efaa4f050fe2a7f9c402baf525286a15d7b","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/service/capability-router.ts","packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (47/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements capability gating, ledger and memory query validation, session-context assembly, checkpoint/rollback contracts, live-session registration, and read-only replay.

## Interface

- `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter` with `route()`, `claimCheck()`, and `countUngatedClaim()`.
- `packages/mcp-server/src/service/event-query.ts` exports `rowToEvent()`, `rowToLedgerEvent()`, filter validators `wrongType()`, `filterText()`, `oneOf()`, `manyOf()`, `manyRepos()`, `cursorOf()`, `parseIsoBound()`, `parseRowLimit()`, `parseBooleanFlag()`, `payloadPairOf()`, plus `LedgerEvent`, `EventQueryInput`, and `EventQueryResult`.
- `packages/mcp-server/src/service/memory-search-request.ts` exports `InvalidSearchError`, `ISO_TIMESTAMP_PATTERN`, `isPagedSearch()`, `parseMemorySearch()`, `storedLedgerId()`, `readLedgerBounded()`, `capReads()`, `ledgerLinks()`, and search/reply types.
- `packages/mcp-server/src/session-context.ts` exports limits and budget constants, source/digest types, `assembleSessionContext()`, `parseSessionContextArgs()`, and `planningChangedCount()`.
- `packages/mcp-server/src/session-events.ts` exports action/trigger/outcome/reason constants, `SessionEventError`, payload validators, `assertPayloadWithinLedgerCap()`, ID and idempotency-key builders, and `buildCheckpointEvent()`, `buildRollbackEvent()`, `buildRollbackRefusedEvent()`.
- `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry()`, `detectSessionConflicts()`, `registryTake()`, `registryRelease()`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, bounds, row/entry types, and re-exports `episodicIndex`.
- `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint()`, `formatReplaySummary()`, `mirrorReplaySummary()`, and replay/mirror types.
- `packages/mcp-server/src/session-rollback.testkit.ts` exports test fakes `FakeLedger` and `FakeIndex`, factories `world()` and `connect()`/`connectAs()`, and deterministic ID/request helpers.

## Contracts

`CapabilityRouter.route()` returns 503 when mode is `off` and 400 for invalid `requires`; `claimCheck()` returns `{}` when off or when no capabilities are required. In advisory mode a mismatch or malformed `requires` returns an advisory, with malformed cases also marked `ungated`; in enforce mode both return a refusal, increment the per-surface refusal map, and malformed cases write to stderr. `countUngatedClaim()` increments a separate counter only when called.

In `packages/mcp-server/src/service/event-query.ts`, `rowToEvent()` parses payload JSON, falling back to `{}` on parse failure, converts epoch-millis `ts` to ISO, and adds typed fields or `trace_id` only when recomputing `eventHash` over that shape matches the stored hash; otherwise it returns the plain event. Validators throw `InvalidEventError` for wrong types, empty identifiers, unknown closed-set values, invalid ISO bounds, and non-numeric limits. List filters require 1–12 values and deduplicate. `cursorOf()` requires `<​iso>|<​id>` with a restricted ID pattern. `payloadPairOf()` requires key and value together, a patterned key, and a value accepted by `isPayloadValue()`.

`parseMemorySearch()` in `packages/mcp-server/src/service/memory-search-request.ts` throws `InvalidSearchError` without `query` or normalised `subject_prefix`, for an empty normalised prefix, for invalid `before` cursors, and for `before_id` without `before`. Its cursor check validates calendar days, leap years, time fields, and zone displacement without relying solely on `Date.parse`. `ledgerLinks()` caps distinct graph/session reads at 8, bounds each read at 1000 ms, converts timeouts/errors to reasons, excludes graph/session IDs shared with disallowed entries, and omits only the affected link fields.

`assembleSessionContext()` in `packages/mcp-server/src/session-context.ts` excludes the caller's session and stale presence rows, excludes claims whose lease expiry is not after `nowMs`, sorts newest-first with deterministic tie-breaks, enforces per-list caps and a 24,000-byte serialised cap by dropping oldest items in the order events, planning, handoffs, claims, sessions, and marks `truncated` and `notes` accordingly. Individual source failures, missing sources, and deadline misses become notes with empty lists.

Validators in `packages/mcp-server/src/session-events.ts` require plain JSON objects, payloads serialising to at most 16,000 bytes, no content-shaped keys at any depth, no unknown keys, required keys present, and field patterns/ranges/enums as declared; `prev_ckpt_id` must differ from `ckpt_id`, and transcript refs require `entry_id` or `turn_no`. Refusal drafts carry no `idempotency_key`; checkpoint and rollback drafts do.

`buildSessionRegistry()` in `packages/mcp-server/src/session-registry.ts` treats a session as live from an unclosed unexpired binding, a held lease, or a worktree seen within TTL, deduplicates entries, and sorts deterministically. `detectSessionConflicts()` reports only worktree/file pairs touched by at least two distinct sessions, skipping entries without a worktree path. `SessionRegistry.current()` returns the last-known snapshot with `degraded: true` on store failure, or an empty degraded snapshot if none exists.

`replayToCheckpoint()` in `packages/mcp-server/src/session-replay.ts` verifies the chain before resolving a checkpoint and returns `chain-broken`, `not-found`, or `not-a-checkpoint` results instead of throwing for those cases. `mirrorReplaySummary()` returns per-target `posted`/`skipped`/`failed` and does not throw when a sink fails.

## Connections

`packages/mcp-server/src/service/capability-router.ts` depends on `SubstrateConfig`, `claimVerdict`/`requirementsOf`/`routeFor`, and `Surface`. `packages/mcp-server/src/service/event-query.ts` depends on event hashing/typed-field helpers and Greptime limit/payload helpers. `packages/mcp-server/src/service/memory-search-request.ts` depends on `GreptimeClient`, memory-graph reduction, subject normalisation, and memory-search types. `packages/mcp-server/src/session-context.ts` depends on shared deadlines, identifier/repo scoping, presence ID pattern, and redaction. `packages/mcp-server/src/session-events.ts` depends only on Node crypto, the idempotency-key pattern, surfaces, and event types. `packages/mcp-server/src/session-registry.ts` depends on Bun SQL, lease decisions/state, worktree TTL, and episodic indexing. `packages/mcp-server/src/session-replay.ts` depends on `verifyChain` and the checkpoint action constant. `packages/mcp-server/src/session-rollback.testkit.ts` wires the real `Substrate` and MCP server to in-memory ledger/index and Hindsight fakes.

## Review notes

Check hash-affecting field changes in `rowToEvent()` against stored-event verification; capability-mode, counting, and stderr changes in both advisory and enforce paths; list/cursor/byte-cap truncation flags; cross-scope exclusions in `ledgerLinks()`; payload key, size, and idempotency changes in session events; lease/binding/worktree liveness boundaries and omission of `lease_id` from registry entries; and chain-verification ordering before any replay fold.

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
