<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/51)","sourcesHash":"61573178b18a50fdca8aa12e3c270d1304282364daa8b1de07139980dff26bc2","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP tool surface that exposes the substrate's brief, memory, ledger, loop-graph, and operations functions to MCP clients.

## Interface

Exported names are `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries the transport-established `surface`, `isOperator`, optional `tokenedSurfaces`, optional `fabric` attribution, and optional `anonymousSteering`. `createMcpServer` builds an `McpServer` named `substrate` version `0.1.0`, applies gates, and registers tools with `server.registerTool`; no caller of `createMcpServer` is shown in this part. Tool names use underscores. Unconditionally registered tools visible here include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_queue`, `actions_work_order_open`, and `actions_work_order_claim`; a `capability_route` registration also begins at the end of the excerpt. Internal helpers shown are `liveOptions`, `liveReply`, `rollbackCaller`, `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, and `actionsQueueFor`.

## Contracts

`createMcpServer` accepts a bare surface or `null` as `caller` for compatibility, normalising it to that surface with `isOperator: false`. Effective operator status is `claimsOperator && !isGuestSurface(callerSurface)`. If `fabric` attribution is present, `gateFabricTools(server, operations)` is applied before tool registration; if `substrate.dataplane` is non-null, `gateDataplaneCalls` is applied and some schemas gain dataplane-only fields such as `memory_brief.since_trace_id`, `completeness`, and `brief_mode`. Several tools are registered only under config flags, including `events_emit_batch`, `events_ack`/`events_acks`, the `consumer_*` tools, `events_attest`, `aggregate_lease`, `verdict_*`, `gate_precedent*`, `diff_risk*`, `failure_*`, `phase_entry`, `programme_*`, `loop_dependency*`, `subgraph_*`, `loop_budget*`, `loop_replay`, `loop_health`, `loop_observatory`, `retention_plan`, `events_stream_read`, and `events_outbox_*`. Other tools are always registered but refuse when disabled, notably `session_context`, `session_snapshot`, and `graph_state_as_of`. Handlers enforce caller-derived authority rather than argument-derived authority: `memory_write` derives the writer via `memoryToolWriter(callerSurface, surface)`, `events_emit` and `events_emit_batch` check `attributedSurface`, `bridgeBlock`, `reservedEmitRefusal`, scoped write refusal, and lease-fence results, and `memory_search` refuses `include_expired` for non-operators. Known boundary errors are converted to error replies, including `LiveSessionBoundaryError`, `InvalidSearchError`, `CheckpointVerifyError`, `MemoryVerifyError`, `TrainError`, `HtilBusError`, and `ActionsQueueError`; other exceptions are rethrown.

## Connections

This part depends on `Substrate` and related types from `packages/mcp-server/src/service.ts`, the MCP SDK server type, `zod`, `node:crypto`, `@​substrate/observability` for brief enums, `@​substrate/corpus` for `CORPUS_PROTOCOL`, and many sibling modules for brief profiling and tracing, steering, loop graph/trace/replay, HTIL, actions queue, memory banks and verification, RAG flow, redaction, fabric gating/gathering, guest confinement, attribution, session context/snapshot, worktree registry, recall provenance/feedback, and drift/migration formatting. Most tool handlers delegate to methods on the injected `substrate` object; index-backed tools for train citations, contract registry, HTIL, and actions queue first check `substrate.index`.

## Review notes

Check that any new tool name matches the underscore naming constraint stated in the file header and does not introduce a dotted name. Check gate ordering: fabric gating, dataplane gating, config registration gates, disabled-feature refusals, operator checks, scoped repo/graph/write refusals, and surface-claim refusals must remain before substrate reads or writes where the existing code places them. Check that writer, surface, and operator authority still come from `callerSurface`/`isOperator`, not from tool arguments, especially for memory writes, event emission, rollback tools, HTIL answers, and actions work orders. Check error mapping so typed errors still return `isError: true` or refusal-shaped replies while unexpected errors still throw. Check schema bounds and conditional fields when changing inputs, including brief trace fields, paged memory search, event query limits, consumer/verdict/failure limits, graph reads capped through `MAX_QUERY_LIMIT`, and dataplane-only brief fields.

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
