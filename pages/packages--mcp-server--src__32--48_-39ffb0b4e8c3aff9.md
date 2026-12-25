<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/48)","sourcesHash":"0d027637e9aca62635163ec24b4aa98238cc0991be37e5f764e44a9306d6fc17","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines attribution helpers, the process-wide RAG state machine and result cache, and the first portion of the MCP tool registrations built by `createMcpServer`.

## Interface

Exported from `packages/mcp-server/src/mcp.ts` are `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, `RagStateMachine`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, the types `Attribution`, `RagReport`, `McpCaller`, and `createMcpServer`.

`createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller`, a bare `Surface`, or `null`, constructs an `McpServer` named `substrate`, and registers tools whose handlers call methods on `substrate`. Tools visible in this portion include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`, plus flag-gated registrations for `events_emit_batch`, `events_ack`, `events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, and failure tools.

## Contracts

`memoryToolWriter` ignores its surface argument and returns `callerSurface ?? "unknown"`. `attributedSurface` refuses a differing supplied surface for swarm surfaces and `substrate`, otherwise resolves supplied surface, then caller surface, then `claude-code`. `claimAttribution` adds a refusal when an authenticated caller resolves to a different swarm surface. `surfaceClaimRefusal` returns `null` for untokened callers, absent claims, or claims equal to the caller surface, and otherwise builds a refusal naming the caller and the claimed or unrecognised surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graph_id>`, derives the agent from the surface, validates the replica against `SWARM_REPLICA_PATTERN`, and compares the trailing graph by equality with `graphId`.

`RagStateMachine.transition` returns a stored snapshot for a repeated `operationKey`, logs and returns the current snapshot for transitions rejected by `canTransitionRagState`, and otherwise updates state, reason, timestamps, and `openedAt`. Its idempotency map evicts the oldest entry at 200 entries. `enterRefresh` does nothing in `ERROR`; `recordSuccess` and `recordFailure` are suppressed by `reportable` while in `ERROR` or while a non-probe report arrives during probing. `admitQuery` returns `refuse` while cooling or probing, `serve` outside `ERROR`, and `probe` after cooldown in `ERROR`, setting `probing` until `settleProbe`. The LightRAG result cache expires entries after five minutes, caps at 200 entries, and `setCachedRagResult` skips degraded or fallback results. `lightragReplayKey` prefixes explicit keys and request hashes with the caller surface or `unattributed`. `resetRagMachine` resets the machine and clears that cache.

In `createMcpServer`, a bare caller becomes non-operator; operator authority is `claimsOperator && !isGuestSurface(callerSurface)`. When `fabric` attribution is present, both `registerTool` and the `tool` alias are wrapped to return an `operation-not-granted` error result for ungranted tool names. `bridgeBlock` applies only when `callerSurface` is `null` and `tokenedSurfaces` is set.

## Connections

`packages/mcp-server/src/mcp.ts` depends on `node:crypto`, `@​modelcontextprotocol/sdk/server/mcp.js`, `zod`, `@​substrate/observability`, `@​substrate/corpus`, and many sibling modules under `packages/mcp-server/src` for briefs, drift, fabric, steering, loop graphs, memory banks, redaction, session context, and related domains. Handlers delegate persistence and domain work to the injected `Substrate` from `packages/mcp-server/src/service.ts`.

## Review notes

Check attribution precedence and refusal paths for every new tool, especially swarm, `substrate`, guest, operator, fabric-granted, and untokened-bridge callers. Check config-gate ordering against authentication and scope refusals, error mapping to `isError` results, redaction through `redact` and `redactValue`, cache and idempotency eviction, and breaker probe ownership when changing `RagStateMachine`.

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
