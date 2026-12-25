<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/48)","sourcesHash":"01e1e28b8dcab583270935a774f7ce825806aaffe25425abf7799b083604461b","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts"]} -->
# packages/mcp-server/src (44/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides HTTP REST and MCP routing in `packages/mcp-server/src/server.ts` plus pure session-context, checkpoint-event, and live-session registry logic for the substrate server.

## Interface

In the shown part of `packages/mcp-server/src/server.ts`, the request handler dispatches REST routes including `POST /events`, `POST /events/query`, dead-letter list/replay, `GET /events/stream`, `POST /memory` and `/memory/recall`, `/handoff`, `/handoffs`, `/drift`, `/verify`, docs search/ingest/lightrag/merge-trigger routes, corpus, cross-repo, insights, skills, steering, session-context, and worktree routes, then falls through to `handleMcp` for `/mcp` or `404`. Also shown are `ledgerEventFrame`, `openEventStream`, `StatelessHttpTransport`, and `handleMcp`, none marked exported there.

`packages/mcp-server/src/session-context.ts` exports constants `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES`, `SESSION_CONTEXT_TEXT_MAX`, `SESSION_CONTEXT_BUDGET_MS`, `HANDOFF_READ_LIMIT`, `OPEN_GRAPHS_READ_LIMIT`, `SESSION_CONTEXT_DISABLED`, and functions `assembleSessionContext`, `parseSessionContextArgs`, and `planningChangedCount`, plus source and digest types. `packages/mcp-server/src/session-events.ts` exports action/trigger/outcome/reason constants, `SessionEventError`, payload parsers `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload`, `assertPayloadWithinLedgerCap`, ID and key builders `newCheckpointId`, `newRollbackId`, `checkpointIdempotencyKey`, `rollbackIdempotencyKey`, and event builders `buildCheckpointEvent`, `buildRollbackEvent`, `buildRollbackRefusedEvent`. `packages/mcp-server/src/session-registry.ts` exports `buildSessionRegistry`, `detectSessionConflicts`, `registryTake`, `registryRelease`, `SessionRegistry`, `PgSessionRegistry`, `MemorySessionRegistry`, row/entry/snapshot types, and re-exports lease decision types and `episodicIndex`.

## Contracts

`packages/mcp-server/src/server.ts` enforces per-route surface/operator checks, some returning `401` or `403` before body reading or audit, input-shape checks returning `400`, and status mappings such as stored writes `202` versus `503`, dead-letter replay `200`/`404`/`503`, and stream setup failure `503`. `handleMcp` rejects non-`POST` with `405`, rejects declared bodies over `DOCS_MAX_BODY_BYTES` with `413`, and maps `ZodError` to `400`, listed `BodyTooLargeError` routes to `413`, and other errors to `500` with a correlation ID.

`packages/mcp-server/src/session-context.ts` caps each list, caps serialized output at 24,000 bytes by dropping oldest items from events, planning, handoffs, claims, then sessions, redacts and truncates strings, excludes the requesting session and stale presence rows, excludes lapsed leases, sorts newest-first with deterministic tie-breakers, and converts missing/failed sources into `notes` entries. `packages/mcp-server/src/session-events.ts` rejects non-plain objects, payloads over 16,000 UTF-8 bytes, content-shaped keys at any depth, unknown or missing keys, invalid enums, malformed IDs and hashes, unsafe integers, and control characters via `SessionEventError` with `rule` and `path`; rollback refusal drafts carry no `idempotency_key`. `packages/mcp-server/src/session-registry.ts` deduplicates entries by session/worktree/graph/node, sorts deterministically, reports conflicts only for the same worktree and file touched by at least two distinct sessions, omits `lease_id` from `RegistryEntry`, and makes `SessionRegistry.current` return a degraded last-known or empty snapshot on store failure instead of throwing.

## Connections

`packages/mcp-server/src/server.ts` calls injected `substrate`, `observability`, `config`, `ragMachine`, Greptime, and event-bus interfaces. `packages/mcp-server/src/session-context.ts` imports `sharedDeadline` from `deadline.ts`, identifier helpers from `event.ts`, `SESSION_ID_RE` from `planning/presence.ts`, and `redact` from `redact.ts`. `packages/mcp-server/src/session-events.ts` imports `createHash` from `node:crypto`, `IDEMPOTENCY_KEY_PATTERN` from `event.ts`, and surface/event types from `types.ts`. `packages/mcp-server/src/session-registry.ts` imports Bun `SQL`, worktree TTL constants, lease decision logic from `lease.ts`, `Surface` from `types.ts`, and `episodicIndex` from `fabric/episodic.ts`.

## Review notes

Check REST and MCP audit names, admission order, and status-code mappings stay paired when `packages/mcp-server/src/server.ts` changes. When changing bounds in `packages/mcp-server/src/session-context.ts` or `packages/mcp-server/src/session-registry.ts`, check every `truncated` flag, sorting key, and byte/count cap together. When adding fields in `packages/mcp-server/src/session-events.ts`, check the content-key rejection, key allowlists, patterns, and idempotency-key format.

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
