<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/50)","sourcesHash":"acb1dd87c1070dad10fed8b4dd577b992da7922b58639110b60a5b5801e71538","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This portion of `packages/mcp-server/src/mcp.ts` constructs the substrate MCP server and registers its first set of tools, translating authenticated caller context and tool arguments into calls on the injected substrate service.

## Interface

The supplied portion exports `McpCaller` and `createMcpServer(substrate, caller, context?)` from `packages/mcp-server/src/mcp.ts`; no caller of `createMcpServer` is shown in this portion. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, and optional `fabric` attribution with `principalId`, `credentialId`, and `operations`. `createMcpServer` also accepts a bare `Surface` or `null` caller and an optional `preparedLiveDispatch`.

It creates an `McpServer` named `substrate` version `0.1.0` and registers tools including `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_query`, `events_verify`, `graph_get`, loop-graph queries, `train_citation`, `contract_registry`, HTIL tools, and work-order tools. Some registrations are conditional on `substrate.config`, including `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `aggregate_lease`, verdict, precedent, diff-risk, failure, programme, loop-dependency, subgraph, budget, replay, health, retention, stream, and outbox tools.

## Contracts

A bare surface or `null` caller is normalized to `isOperator: false`; operator authority is then cleared for guest surfaces by `isOperator = claimsOperator && !isGuestSurface(callerSurface)`. If `fabric` attribution is present, `gateFabricTools(server, fabricAttribution.operations)` is applied before tools are registered.

Several handlers refuse before delegating: `memory_brief` rejects an unknown profile and a `surface` claim for another tokened surface; `session_context` and `session_snapshot` return disabled refusals when their config flags are off and refuse anonymous callers; `memory_search` refuses `include_expired` for non-operators; dead-letter, drill-run, outbox-reconcile, and HTIL sweep handlers check `isOperator`. Many handlers call scoped refusal methods such as `substrate.scopedBriefRefusal`, `scopedRepoRefusal`, `scopedGraphRefusal`, or `scopedWriteRefusal` and return the refusal body with `isError: true`.

Specific errors are converted to tool errors: `LiveSessionBoundaryError` in live paths, `CheckpointVerifyError`, `MemoryVerifyError`, and `InvalidSearchError`. Other exceptions are rethrown. Several verification and rollback replies pass through `redactValue`, and some refusal messages through `redact(...).slice(0, 400)`.

## Connections

This portion depends on the injected `Substrate` object for brief, memory, ledger, graph, index, HTIL, work-order, and capability operations, and on `substrate.config` for feature gating. It uses `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, enums and patterns from `packages/mcp-server/src/types.ts` and related local modules, attribution helpers from `packages/mcp-server/src/mcp-attribution.ts`, fabric gating from `packages/mcp-server/src/mcp-fabric-grants.ts`, and loop helpers from `packages/mcp-server/src/loop-graph-query.ts`, `packages/mcp-server/src/loop-trace.ts`, and `packages/mcp-server/src/loop-state-as-of.ts`.

## Review notes

Check that new tools derive authority from the normalized caller rather than from a `surface` argument, preserve guest and anonymous handling, and apply any required scoped refusal before reading or writing. Check whether a tool should be conditionally registered or registered with a disabled refusal, matching nearby handlers. Verify error mapping keeps unexpected exceptions propagating while expected refusal types return `isError: true`, and that outputs carrying hashes, proofs, or rollback data still pass through the redaction helpers used by adjacent tools.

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
