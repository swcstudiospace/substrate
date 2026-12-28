<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/50)","sourcesHash":"b031b452488774fed0a93981d8c2319351cee95aee6a14506ddace89c99866ac","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP tool surface in `packages/mcp-server/src/mcp.ts`, exposing substrate operations as tools on an `McpServer` instance.

## Interface

The seen portion exports `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries `surface: Surface | null`, `isOperator: boolean`, optional `tokenedSurfaces`, and optional `fabric` attribution (`principalId`, `credentialId`, `operations`). `createMcpServer` also accepts a bare `Surface | null` for `caller`, normalising it to non-operator, and an optional `context.preparedLiveDispatch`. It returns an `McpServer` named `substrate` version `0.1.0` with tools registered via `server.registerTool`.

Unconditional tools in this part include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_queue`, `actions_work_order_open`, and `actions_work_order_claim`. Conditionally registered tools include `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, failure, phase-entry, programme, loop-dependency, subgraph, loop-budget, `loop_replay`, loop-health, retention, event-stream, outbox, drill, `htil_escalate`/`htil_sweep`, and `capability_route`, whose handler is cut off in the supplied source.

## Contracts

`isOperator` is derived as `claimsOperator && !isGuestSurface(callerSurface)` before handlers run. If `fabric` attribution is present, `gateFabricTools(server, fabricAttribution.operations)` is called. Several handlers derive writer/surface from the caller rather than arguments: `memory_write` and `memory_feedback` use `memoryToolWriter(callerSurface, ...)`, `events_emit` and rollback tools use `attributedSurface` plus `bridgeBlock`, and HTIL answer/escalate paths use `memoryToolWriter(callerSurface, undefined)` in routed modes.

Config-disabled features return typed refusals before reading substrate state where coded that way: `session_context`, `session_snapshot`, `graph_state_as_of`, HTIL routing/escalation, and `capability_route`. Operator-only behaviour is enforced in handlers for `memory_search` with `include_expired`, `events_outbox_reconcile`, `drill_run`, dead-letter list/replay, and `htil_sweep`. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is given. `events_emit` checks `reservedEmitRefusal`, scoped write refusal, and `emitFenceCheck` before `substrate.emit`. `events_emit_batch` prepares each event through the same checks and returns `failed_index` on the first refusal before calling `substrate.emitBatch`. Known domain errors such as `LiveSessionBoundaryError`, `CheckpointVerifyError`, `MemoryVerifyError`, `InvalidSearchError`, `TrainError`, `HtilBusError`, and `ActionsQueueError` are converted to JSON error replies in specific handlers; other exceptions are rethrown. Many replies pass through `redact`/`redactValue` or the `json`/`text`/`refusal` helpers from `packages/mcp-server/src/mcp-attribution.ts`.

## Connections

The file depends on `@​modelcontextprotocol/sdk/server/mcp.js` for `McpServer`, `zod` for schemas, `node:crypto` for `randomUUID`, `@​substrate/observability` for brief enums, and `@​substrate/corpus` for `CORPUS_PROTOCOL`. It calls many `Substrate` methods from `packages/mcp-server/src/service.ts`, including `briefConditional`, `scopedBriefRefusal`, `scopedRepoRefusal`, `scopedGraphRefusal`, `scopedWriteRefusal`, `writeMemory`, `searchMemory`, `searchMemoryPage`, `memoryReplyInGrant`, `emit`, `emitBatch`, `queryEventsFor`, `getGraph`, and numerous feature-specific reply methods. It also uses `substrate.index` for train, contract-registry, HTIL, and actions-queue facilities, returning a plain text message when `substrate.index` is absent for those tools. Loop-graph answers are assembled with helpers from `packages/mcp-server/src/loop-graph.ts`, `packages/mcp-server/src/loop-graph-query.ts`, `packages/mcp-server/src/loop-trace.ts`, `packages/mcp-server/src/loop-replay-uniform.ts`, and `packages/graph/src/frontier.ts`.

## Review notes

Check that new tools use underscore names and are registered with input/output schemas matching the handler’s actual substrate call. Verify any new caller-supplied `surface`, `writer`, `requester`, or `claimed_by` field cannot override token-derived identity. Confirm operator, guest, fabric, bridge, and scoped-repo/graph/write refusals happen before substrate reads or writes, and that config gates preserve the coded ordering relative to auth checks. Review conditional registration against `substrate.config` flags so disabled features are either absent or return the typed refusal shown by neighbouring tools. For ledger and memory reads, check `callerSurface ?? "unattributed"`, `MAX_QUERY_LIMIT`, redaction, and index-absent handling remain consistent.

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
