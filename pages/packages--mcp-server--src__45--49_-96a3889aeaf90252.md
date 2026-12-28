<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/49)","sourcesHash":"4849dbc7a9984ee1f0a23fce203239fb89dc9c12f8c75ff5b4fda1e709b2948a","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts"]} -->
# packages/mcp-server/src (45/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides HTTP REST and MCP request handling alongside pure modules for session-context digests, checkpoint/rollback ledger events, and live-session registry views.

## Interface

- In the shown portion of `packages/mcp-server/src/server.ts`: REST routes for `/events` handling, `/events/query`, `/events/dead-letters`, `/events/dead-letters/replay`, `/events/stream`, `/memory`, `/memory/recall`, `/handoff`, `/handoffs`, `/drift`, `/verify`, `/docs/search`, `/docs/ingest`, `/docs/lightrag/query`, `/docs/merge-trigger`, corpus, cross-repo, insights, repo-scope, skills, steering, `/session/context`, and worktree routes, plus fallback `/mcp` and 404 handling. Internal helpers shown are `ledgerEventFrame`, `openEventStream`, `StatelessHttpTransport`, and `handleMcp`; the shown code returns an HTTP `server` with an overridden `close`.
- `packages/mcp-server/src/session-context.ts` exports `assembleSessionContext`, `parseSessionContextArgs`, `planningChangedCount`, limits/constants including `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES`, and source/digest types.
- `packages/mcp-server/src/session-events.ts` exports `SessionEventError`, payload parsers `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `assertPayloadWithinLedgerCap`, ID/key helpers, and builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`.
- `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, row/entry/snapshot types, and registry size constants. The `/session/context` route in `packages/mcp-server/src/server.ts` calls `parseSessionContextArgs` and `substrate.sessionContext`.

## Contracts

- `packages/mcp-server/src/server.ts` validates shapes before substrate calls on several routes, returning 400 for non-object bodies, missing required fields, invalid limits, invalid JSON where explicitly caught, and invalid steering/session-context queries. Operator-only routes shown return 401 when `surface === null` and 403 when `!caller.isOperator` before body parsing for dead-letter replay/list, cross-repo compensate, and skills approve.
- Event writes return 202 when `result.stored` is true and 503 otherwise; dead-letter replay maps `ok` to 200, `not-found` to 404, and other failures to 503; `/events/query` returns 503 when `result.error` is present, otherwise 200.
- `packages/mcp-server/src/session-context.ts` caps each list by `SESSION_CONTEXT_LIMITS` and optional `limit`, applies `redact` and length cuts to strings, excludes the requesting session and stale presence rows, drops expired claims, sorts newest-first with tie-breakers, and `fitBytes` pops oldest items in `DROP_ORDER` until JSON is at most `SESSION_CONTEXT_MAX_BYTES`. Source failures are caught per source and recorded in `notes`.
- `packages/mcp-server/src/session-events.ts` rejects non-plain objects, payloads over `LEDGER_PAYLOAD_MAX_BYTES`, content-shaped keys at any depth, unknown keys, missing required keys, bad patterns/enums/ranges, and `prev_ckpt_id === ckpt_id`. Refused events carry no `idempotency_key`; checkpoint and rollback builders set one.
- `packages/mcp-server/src/session-registry.ts` treats bindings as live only when unclosed and unexpired, nodes only when `leaseState` returns `"held"`, and worktrees only within TTL. `RegistryEntry` has no `lease_id` field. `SessionRegistry.current` returns the last snapshot with `degraded: true` on store failure, or an empty degraded snapshot if none exists.

## Connections

- `packages/mcp-server/src/server.ts` depends on a `Substrate` object, `GreptimeClient`, optional `EventBus`, observability/audit helpers, `ragMachine`, configuration, and MCP server/transport types shown in the excerpt.
- `packages/mcp-server/src/session-context.ts` imports `sharedDeadline`, `normalizeIdentifier`, `scopeRepoId`, `SESSION_ID_RE`, and `redact`.
- `packages/mcp-server/src/session-events.ts` imports `createHash`, `IDEMPOTENCY_KEY_PATTERN`, `SURFACES`, and event types.
- `packages/mcp-server/src/session-registry.ts` imports Bun `SQL` types, worktree TTL, lease decision helpers, surface types, and episodic fabric types.

## Review notes

- Check REST and MCP audit names, refusal ordering, and status mapping stay aligned when routes change, especially 401/403 checks placed before body reads.
- Check any new session-context source updates caps, `truncated`, notes, sorting, redaction, and byte-fitting together.
- Check session-event key allowlists, content-key rejection, ID patterns, and idempotency-key construction change together.
- Check registry liveness rules, deterministic sorting, conflict grouping, bounded SQL limits, and degraded fallback when store reads change.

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
