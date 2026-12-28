<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/49)","sourcesHash":"be97bc64cfce60e5f4d0c602ea17d624fca2bad4884c44a94be776b9bd5e688e","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts"]} -->
# packages/mcp-server/src (45/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements REST and MCP request handling together with pure contracts for session context, checkpoint and rollback events, and the live-session registry.

## Interface

- `packages/mcp-server/src/server.ts` (part shown): a request handler dispatching REST routes including `/events/query`, `/events/dead-letters`, `/events/stream`, `/memory`, `/handoff`, `/drift`, `/verify`, `/docs/search`, `/docs/ingest`, `/docs/lightrag/query`, `/corpus/*`, `/cross-repo/*`, `/insights`, `/steering/*`, `/session/context`, `/worktrees/*`, `/skills/*`, and `/mcp`, with unmatched routes answered 404. Internal helpers shown are `ledgerEventFrame`, `openEventStream`, `StatelessHttpTransport`, and `handleMcp`; `handleMcp` requires POST and delegates to `createMcpServer` over a fresh transport per request.
- `packages/mcp-server/src/session-context.ts`: exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES`, `SESSION_CONTEXT_BUDGET_MS`, `HANDOFF_READ_LIMIT`, `OPEN_GRAPHS_READ_LIMIT`, and the `SessionContext*`, `*Row`, and `SessionContextSources` types. `parseSessionContextArgs` is called by the `/session/context` route in `packages/mcp-server/src/server.ts`.
- `packages/mcp-server/src/session-events.ts`: exports payload validators `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `parseTranscriptRef`, `assertPayloadWithinLedgerCap`, ID and key builders `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey`, event builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`, the `SessionEventError` class, and action, trigger, outcome, and refusal-reason constants.
- `packages/mcp-server/src/session-registry.ts`: exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, bounds `REGISTRY_NODES_MAX`, `REGISTRY_BINDINGS_MAX`, `REGISTRY_WORKTREES_MAX`, and row, entry, conflict, snapshot, and store types.

## Contracts

- In `packages/mcp-server/src/server.ts`, several routes refuse unauthenticated callers with 401 and non-operators with 403 before reading the body, including dead-letter, ingest, corpus, cross-repo compensate, merge-trigger, and skills approve routes. Writes commonly pass `auditedRest` before calling `Substrate`; scoped routes apply `scopedWriteRefusal`, `scopedRepoRefusal`, `scopedGraphRefusal`, or `scopedDocsRefusal`. Stored results map to 202 and unstored results to 503 on `/events` and `/handoff`; invalid JSON, invalid fields, and body-size failures map to 400 or 413 via the outer handler, and unknown errors map to 500 with a correlation ID.
- `packages/mcp-server/src/session-context.ts` caps each list, truncates text after `redact`, sorts newest-first with ID tie-breaks, excludes the caller's own session rows and stale presence rows, drops lapsed claims, and enforces the 24,000-byte cap by dropping oldest items in the order events, planning, handoffs, claims, sessions. Each source read is raced against one shared deadline; a missing, failing, or partial source produces an empty or partial list plus a `notes` entry rather than throwing.
- `packages/mcp-server/src/session-events.ts` rejects non-object payloads, payloads over `LEDGER_PAYLOAD_MAX_BYTES` (16,000), unknown keys, missing required keys, content-shaped keys at any depth, control characters, malformed IDs and hashes, and out-of-range integers, throwing `SessionEventError` with a `rule` and `path`. Checkpoint and rollback builders attach idempotency keys; refused-event builders attach none.
- `packages/mcp-server/src/session-registry.ts` treats a session as live only through an unexpired unclosed binding, a held lease, or a freshly reported worktree. `SessionRegistry.current` returns the last-known snapshot with `degraded: true` on store failure, or an empty degraded snapshot if none exists.

## Connections

- `packages/mcp-server/src/server.ts` depends on `Substrate` methods, `Observability`, a `GreptimeClient` and `EventBus` for streaming, and admission, audit, redaction, and RAG-state helpers passed or imported in the surrounding code.
- `packages/mcp-server/src/session-context.ts` imports `sharedDeadline`, `normalizeIdentifier` and `scopeRepoId`, `SESSION_ID_RE`, and `redact`.
- `packages/mcp-server/src/session-events.ts` imports `node:crypto`, `IDEMPOTENCY_KEY_PATTERN`, and event and surface types.
- `packages/mcp-server/src/session-registry.ts` imports lease decision functions, the worktree TTL constant, surface types, and Postgres access through `SQL` from `bun`.

## Review notes

- Check ordering on route changes in `packages/mcp-server/src/server.ts`: authentication, operator checks, body validation, audit, scope gates, and service calls occur in different orders per route, and several refusals depend on occurring before body reads.
- Check that REST and MCP paths keep the same audit names, validation, and status mapping where the handler shares a `Substrate` call.
- Check limit, byte-cap, sort, redaction, and truncation changes in `packages/mcp-server/src/session-context.ts` and `packages/mcp-server/src/session-events.ts` against both count bounds and serialized-size bounds.
- Check that `packages/mcp-server/src/session-registry.ts` entries never expose `lease_id`, that liveness uses all three sources, and that conflict output remains deterministic for identical rows.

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

- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-events.ts`
- `packages/mcp-server/src/session-registry.ts`
