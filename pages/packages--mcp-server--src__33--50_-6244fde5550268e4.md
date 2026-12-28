<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/50)","sourcesHash":"5e024d437311abd083922afc02b46d369778e0f04e4dbbf9829d8debcc209e28","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the process-wide RAG state machine and replay cache, and registers the first portion of the MCP tool surface on a new `McpServer`.

## Interface

Exported from `packages/mcp-server/src/mcp.ts`: `RagStateMachine`, `RagReport`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, `McpCaller`, and `createMcpServer(substrate, caller, context?)`.

`createMcpServer` accepts a `Substrate`, an `McpCaller | Surface | null`, and optional `preparedLiveDispatch`. It normalises a bare surface or `null` to `isOperator: false`, computes `isOperator` as claimed operator and not a guest surface, applies `gateFabricTools` when `fabric` attribution is present, and registers tools via `server.registerTool`. Tools shown include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Further tools are registered only when config flags are set: `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, failure, phase-entry, and programme tools.

Tool handlers delegate to `substrate` methods such as `briefConditional`, `writeMemory`, `searchMemory`, `recallWithAnchorProof`, `checkpointVerify`, `emit`, and `emitBatch`, wrapping results with `json`, `text`, or `refusal` from `packages/mcp-server/src/mcp-attribution.ts`.

## Contracts

`RagStateMachine.transition` returns the stored snapshot for a repeated `operationKey`, refuses transitions where `canTransitionRagState` is false by logging and returning the current snapshot, sets `openedAt` on entering `ERROR` and clears it on `IDLE`, and caps the idempotency map at 200 entries by evicting the oldest. `enterRefresh` does nothing in `ERROR`. `reportable` rejects all reports in `ERROR` and, while probing, non-probe reports. `recordFailure` increments failures, moves `CONTEXT_REFRESH`/`STEERING` to `DEGRADED`, and moves `DEGRADED` to `ERROR` at `settings.breakerThreshold`. `admitQuery` returns `refuse` while cooling or probing, `probe` for a single cooled `ERROR` query, otherwise `serve`; `settleProbe` clears `probing`.

`setCachedRagResult` stores only results where `withInferredDegraded` leaves `degraded` not true and `fallback` undefined, clones via `cloneRagResult`, expires after `RAG_RESULT_TTL_MS` (5 minutes), and caps at 200. `getCachedRagResult` deletes expired entries, evicts entries corrected to degraded or fallback, and returns a clone. `lightragReplayKey` scopes keys by caller surface or `unattributed`, using either the explicit idempotency key or a SHA-256 of question, mode, topK, entities, and relation triples. `hindsightRagFallback` always returns `degraded: true` with `fallback: "hindsight"` and slices recall hits to 10.

Handlers enforce visible refusals: `memory_brief` rejects unknown profiles and cross-surface claims; `session_context` and `session_snapshot` return typed disabled refusals when config is off and refuse a null caller surface; `memory_search` refuses `include_expired` for non-operators; `events_emit` and `events_emit_batch` check attribution, bridge blocking, reserved actions, scoped write refusal, and fence checks per event, with batch preparation returning `failed_index` on the first failure.

## Connections

This file imports `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, `createHash` from `node:crypto`, `BRIEF_PROFILES`/`BRIEF_STATES` from `@​substrate/observability`, and `CORPUS_PROTOCOL` from `@​substrate/corpus`. It depends on the `Substrate` type and helpers in `packages/mcp-server/src/service.ts`, surface and state types in `packages/mcp-server/src/types.ts`, and sibling modules for brief, drift, fabric, lease, steering, loop graph/trace/replay, memory banks, redaction, docs search, session context/snapshot, railway, skills, guest confinement, and worktree registry.

## Review notes

Check any change to `RagStateMachine` against `canTransitionRagState`, probe ownership, breaker thresholds, and idempotency eviction. Check cache changes for clone-on-store and clone-on-read, TTL/cap eviction, and the refusal to cache degraded or fallback results. Check tool changes for caller-surface attribution (especially `memoryToolWriter`, `attributedSurface`, `bridgeBlock`), operator gating decided before argument use, config-gated registration, redaction via `redact`/`redactValue`, and error mapping that converts named errors to refusals while rethrowing others.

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

- `packages/mcp-server/src/mcp.ts`
