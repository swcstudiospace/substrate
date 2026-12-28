<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/48)","sourcesHash":"4849dbc7a9984ee1f0a23fce203239fb89dc9c12f8c75ff5b4fda1e709b2948a","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts"]} -->
# packages/mcp-server/src (44/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` exposes the server's REST and MCP request handling alongside pure session-context, session-event, and live-session registry logic.

## Interface

- `packages/mcp-server/src/server.ts` (part 2 of 2): the request handler dispatches REST routes for events and dead letters, `/events/stream`, memory, handoffs, drift, verify, docs search/ingest and LightRAG query, corpus operations, cross-repo fan-out and compensation, insights, repo-scope status, skills, steering, `/session/context`, worktrees, and `/mcp`; unmatched routes return 404. Internal helpers shown are `ledgerEventFrame`, `openEventStream`, `StatelessHttpTransport`, and `handleMcp`, which creates a fresh MCP server and transport per POST to `/mcp`.
- `packages/mcp-server/src/session-context.ts`: exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits including `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES`, and `SESSION_CONTEXT_BUDGET_MS`, and the source and digest types consumed by callers injecting `SessionContextSources`.
- `packages/mcp-server/src/session-events.ts`: exports payload parsers `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `parseTranscriptRef`, builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`, ID generators `newCheckpointId` and `newRollbackId`, idempotency-key builders, `assertPayloadWithinLedgerCap`, and `SessionEventError`.
- `packages/mcp-server/src/session-registry.ts`: exports pure `buildSessionRegistry` and `detectSessionConflicts`, lease wrappers `registryTake` and `registryRelease`, gate-aware `SessionRegistry`, store port `SessionRegistryStore`, and adapters `PgSessionRegistry` and `MemorySessionRegistry`.

## Contracts

- Several `server.ts` routes check `surface === null` and return 401, and operator-only routes also check `caller.isOperator` and return 403, before reading the body or calling `auditedRest`; routes shown call `auditedRest` and return without further work when it returns false. Validated writes map unstored results to 503 and stored results to 202 in the event-emit fragment and `/handoff`; `/events/query` returns 503 only when its result carries `error`.
- `session-context.ts` caps each list by `SESSION_CONTEXT_LIMITS` and any caller `limit`, drops oldest items in `events`, `planning`, `handoffs`, `claims`, `sessions` order until JSON fits `SESSION_CONTEXT_MAX_BYTES`, sets `truncated` flags for count, byte-cap, and source cuts, filters stale presence rows, expired claims, and the requesting session's own rows, applies `redact` through `clean`, and converts a null, rejecting, or deadline-missing source into an empty contribution plus a `notes` entry inside `assembleSessionContext`.
- `session-events.ts` validators reject non-plain objects, payloads over `LEDGER_PAYLOAD_MAX_BYTES`, content-shaped keys at any depth, unknown or missing keys, control characters, non-opaque IDs, out-of-range integers, and values outside the exported enums, throwing `SessionEventError` with `rule` and `path`; `parseSessionEventPayload` drops a stored `_ik` key only when `stored: true` is passed.
- `session-registry.ts` treats a binding as live only when unclosed and unexpired, a node only when `leaseState` returns `"held"`, and a worktree only within its TTL; `RegistryEntry` has no `lease_id` field, and `SessionRegistry.current` returns the last successful snapshot with `degraded: true`, or an empty degraded snapshot, when the store throws.

## Connections

- `server.ts` depends on the injected `substrate` object for service calls such as `emit`, `queryEventsFor`, `scopedWriteRefusal`, `writeMemory`, and `lightragQuery`, on `observability` and `auditedRest` for audit gating, on `ragMachine` for docs and LightRAG admission and outcome recording, and on `GreptimeClient` and `EventBus` in `openEventStream`.
- `session-context.ts` imports `sharedDeadline` from `deadline.ts`, `normalizeIdentifier` and `scopeRepoId` from `event.ts`, `SESSION_ID_RE` from `planning/presence.ts`, and `redact` from `redact.ts`; its sources are injected functions rather than direct store reads.
- `session-events.ts` imports `createHash` from `node:crypto`, `IDEMPOTENCY_KEY_PATTERN` from `event.ts`, and `SURFACES`, `EventInput`, `EventKind`, and `Surface` from `types.ts`.
- `session-registry.ts` imports `SQL` from `bun`, worktree TTL constants, lease decision functions from `lease.ts`, `Surface` from `types.ts`, and re-exports `episodicIndex` and `EpisodicSession` from `fabric/episodic.ts`; `PgSessionRegistry` reads `graph_nodes`, `live_session_bindings`, and `worktrees` rows through its injected SQL handle and gate runner.

## Review notes

- When changing a `server.ts` route, check the order of surface and operator checks relative to `readBody` and `auditedRest`, the audit name passed, status-code mapping, and any scope refusal such as `scopedWriteRefusal`, `scopedRepoRefusal`, or `scopedDocsRefusal`.
- When changing `/events/stream` or `openEventStream`, check cursor resolution before headers are written, cleanup on `close` and `error`, backlog destruction past `maxBacklogBytes`, and that ledger failures after headers are written only skip a tick in the shown code.
- When changing `session-context.ts`, check every `truncated` input, the shared deadline across all source reads including handoffs, deterministic `newestFirst` tie-breaking, and that new digest fields pass through `clean` or `cleanOrNull`.
- When changing `session-events.ts`, check allowed-key lists against the payload interfaces, the content-key suffix rule, `prev_ckpt_id !== ckpt_id`, and idempotency-key format against `IDEMPOTENCY_KEY_PATTERN`.
- When changing `session-registry.ts`, check the bounded SQL limits, liveness filters in `buildSessionRegistry`, conflict grouping by `(worktree_path, file)`, and the degraded fallback in `SessionRegistry.current`.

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
