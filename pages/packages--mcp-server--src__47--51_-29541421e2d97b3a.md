<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/51)","sourcesHash":"c56b04fad9643f310f48ff755110885c77feb8bb067be3df04d76252442b1a5b","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/service/event-query.ts","packages/mcp-server/src/service/memory-search-request.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts","packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts"]} -->
# packages/mcp-server/src (47/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` validates ledger and memory queries and assembles session checkpoint, context, registry, and replay views from stored events.

## Interface

- `packages/mcp-server/src/service/event-query.ts` exports `rowToEvent` and `rowToLedgerEvent` for rebuilding `SubstrateEvent`/`LedgerEvent` rows, plus filter validators `filterText`, `oneOf`, `manyOf`, `manyRepos`, `cursorOf`, `parseIsoBound`, `parseRowLimit`, `parseBooleanFlag`, `payloadPairOf`, `wrongType`, and types `EventQueryInput`, `EventQueryResult`.
- `packages/mcp-server/src/service/memory-search-request.ts` exports `parseMemorySearch`, `isPagedSearch`, `ISO_TIMESTAMP_PATTERN`, `InvalidSearchError`, `storedLedgerId`, `readLedgerBounded`, `capReads`, `ledgerLinks`, and request/reply types including `MemorySearchRequest`, `LedgerLinkOptions`, `MemorySearchReply`.
- `packages/mcp-server/src/session-context.ts` exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES`, `SESSION_CONTEXT_TEXT_MAX`, `SESSION_CONTEXT_BUDGET_MS`, `HANDOFF_READ_LIMIT`, `OPEN_GRAPHS_READ_LIMIT`, disabled constants, and source/digest types.
- `packages/mcp-server/src/session-events.ts` exports payload parsers `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `parseTranscriptRef`, builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`, ID/key helpers `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey`, `assertPayloadWithinLedgerCap`, action/enum constants, and `SessionEventError`.
- `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, row/entry/snapshot types, and bounds `REGISTRY_NODES_MAX`, `REGISTRY_BINDINGS_MAX`, `REGISTRY_WORKTREES_MAX`.
- `packages/mcp-server/src/session-replay.ts` exports `replayToCheckpoint`, `formatReplaySummary`, `mirrorReplaySummary`, summary caps, and result/sink types.
- `packages/mcp-server/src/session-rollback.testkit.ts` exports `FakeLedger`, `FakeIndex`, `world`, `fakeStores`, `rollbackDepsOf`, `connect`, `connectAs`, `withPlaneEnv`, `seedDocuments`, `checkpointRequest`, ID helpers, and constants `GIT_TREE`, `MANIFEST`, `SESSION`.

## Contracts

- In `packages/mcp-server/src/service/event-query.ts`, absent filters return `undefined`; empty normalized identifiers, wrong types, unknown enum values, malformed ISO bounds, non-finite limits, unpaired `payload_key`/`payload_value`, and list filters outside 1–12 entries throw `InvalidEventError`. `cursorOf` requires `<​iso ts>|<​id>` with ID matching `[A-Za-z0-9_-]{1,200}`. `rowToEvent` parses payload JSON to `{}` on parse failure, converts `ts` epoch millis to ISO, and returns the plain event unless a trace-only or typed-fields-derived shape recomputes to the stored `hash` via `eventHash`.
- In `packages/mcp-server/src/service/memory-search-request.ts`, `parseMemorySearch` requires `query` or normalized non-empty `subject_prefix`, requires `before_id` only with a cursor-valid `before`, and throws `InvalidSearchError` otherwise. `readLedgerBounded` returns `{reason}` for null client, timeout after 1000 ms, or rejection. `ledgerLinks` caps distinct graph/session reads at 8, excludes IDs shared with filtered-out entries, reverses session rows before `causalChain`, and omits failed reads while collecting reasons.
- In `packages/mcp-server/src/session-context.ts`, `assembleSessionContext` catches per-source failures into `notes`, excludes the requesting session and `stale` presence rows, drops expired leases, sorts newest-first with ID/source tie-breaks, applies per-list caps, redacts and truncates strings, and pops oldest items in `events`, `planning`, `handoffs`, `claims`, `sessions` order until JSON is at most 24,000 bytes. `parseSessionContextArgs` requires `scopeRepoId(repo_id)` non-empty, validates `session_id` against `SESSION_ID_RE` when present, and limits `limit` to integers 1–100.
- In `packages/mcp-server/src/session-events.ts`, validators require plain JSON objects, enforce the 16,000-byte payload cap, reject content-shaped keys at any depth, reject unknown/missing keys, and enforce ID, hex, enum, integer, length, and control-character rules via `SessionEventError` with `rule` and `path`. `parseSessionEventPayload` strips `_ik` and `substrate_writer` only with `stored: true`. Builders re-parse payloads and derive fixed summaries; refusal drafts carry no `idempotency_key`.
- In `packages/mcp-server/src/session-registry.ts`, liveness is unclosed/unexpired binding, `leaseState(...) === "held"`, or worktree seen within TTL. Output is deduplicated and code-unit sorted; conflicts require at least two distinct sessions on the same host/worktree/file. `SessionRegistry.current` returns last-known or empty snapshot with `degraded: true` on store failure.
- In `packages/mcp-server/src/session-replay.ts`, `replayToCheckpoint` verifies the chain before lookup and returns `chain-broken`, `not-found`, or `not-a-checkpoint` results instead of throwing for those cases; actions are capped at 50 entries and 300 characters. `mirrorReplaySummary` returns per-target `posted`/`skipped`/`failed` and does not throw on sink rejection.

## Connections

- `packages/mcp-server/src/service/event-query.ts` depends on `../event.ts` and `../greptime.ts`; `packages/mcp-server/src/service/memory-search-request.ts` depends on `../event.ts`, `../greptime.ts`, `../memory-graph.ts`, `../memory-policy.ts`, and `../memory-search.ts`.
- `packages/mcp-server/src/session-context.ts` depends on `./deadline.ts`, `./event.ts`, `./planning/presence.ts`, and `./redact.ts`; `packages/mcp-server/src/session-events.ts` depends on `node:crypto`, `./event.ts`, and `./types.ts`.
- `packages/mcp-server/src/session-registry.ts` depends on `bun` SQL types, `./worktree-registry.ts`, `./lease.ts`, `./types.ts`, and `./fabric/episodic.ts`; `packages/mcp-server/src/session-replay.ts` depends on `./event.ts` and `./session-events.ts`.
- `packages/mcp-server/src/session-rollback.testkit.ts` depends on the MCP SDK, `./config.ts`, `./greptime.ts`, `./hindsight-fake.ts`, `./index-store.ts`, `./mcp.ts`, `./memory-forget.ts`, `./service.ts`, `./session-rollback.ts`, `./corpus/validate.ts`, and `./types.ts`.

## Review notes

- Check hash-shape changes in `rowToEvent`, typed-field derivation, and payload parsing against stored `hash` recomputation for plain, trace-only, and marker-bearing rows.
- Check filter changes for widening behaviour: absent versus empty, single versus `*_in` filters, cursor ordering, and payload-pair handling.
- Check caps, budgets, sorting tie-breaks, redaction/truncation, and byte-fitting in session context, registry, memory links, and replay, since they affect determinism and completeness signals (`truncated`, `degraded`, notices, reasons).
- Check session-event key allowlists, content-key rejection, ID/idempotency formats, and `stored` stripping, since builders and parsers share the same gate.
- Check testkit fakes against real `GreptimeClient`/`IndexStore` query semantics: ordering, `payload` inclusion, limits, failure flags, and writer/session filtering.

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
