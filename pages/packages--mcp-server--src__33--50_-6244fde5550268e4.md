<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/50)","sourcesHash":"c981f5a66320faa97d117e8cb6294d800ff7f3708d38d1ed110d3ec1028ae9a8","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP server factory and registers the first portion of its tools against an injected `Substrate`.

## Interface

`McpCaller` carries `surface: Surface | null`, `isOperator: boolean`, optional `tokenedSurfaces`, and optional `fabric` attribution with `principalId`, `credentialId`, and `operations`. `createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller | Surface | null`, and optional `preparedLiveDispatch`, and returns an `McpServer` named `substrate` version `0.1.0`. No caller of `createMcpServer` is shown in this part; tools are invoked through the returned server's `registerTool` registrations.

Unconditionally registered tools include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, and `actions_work_order_claim`. The provided source ends inside the `capability_route` registration, so its handler is not described here.

Config-gated registrations include `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict tools, gate-precedent tools, diff-risk tools, failure tools, `phase_entry`, programme tools, loop-dependency tools, subgraph tools, loop-budget tools, `loop_replay`, loop-health tools, `retention_plan`, `events_stream_read`, and event-outbox tools.

## Contracts

A bare `Surface` or `null` caller is normalised to `isOperator: false` with no bridge or fabric fields. An explicit operator claim is cleared when `isGuestSurface(callerSurface)` is true. If `fabric` attribution is present, `gateFabricTools(server, fabricAttribution.operations)` is called; if `substrate.dataplane !== null`, `gateDataplaneCalls` is also called before tools are registered below those calls.

Several handlers return refusals as JSON with `isError: true` through `refusal`, `json`, or local reply helpers, while unhandled errors are rethrown. `memory_brief` converts `LiveSessionBoundaryError` to its refusal and rethrows other errors; `memory_search` converts `InvalidSearchError`, `checkpoint_verify` converts `CheckpointVerifyError`, and memory verification handlers convert `MemoryVerifyError`. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is supplied. `memory_write` and `memory_feedback` derive the writer from `callerSurface` via `memoryToolWriter`, discarding the `surface` argument for that purpose. `memory_search` refuses `include_expired` when `isOperator` is false. `session_context` and `session_snapshot` check their config flags before the authenticated-surface refusal. Dead-letter tools return `DEAD_LETTER_REFUSED` to non-operators; that return does not add `isError`.

## Connections

This part depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, `randomUUID` from `node:crypto`, `BRIEF_PROFILES`/`BRIEF_STATES` from `@​substrate/observability`, and the injected `Substrate` type and methods from local service modules. It imports helpers from sibling files for briefs, steering, loop graphs and traces, fabric, dataplane gating, memory banks and verification, RAG, redaction, railway approvals, session context/snapshot, worktrees, recall provenance, and guest confinement.

## Review notes

Check that new tools use underscore names and keep input/output schemas aligned with handler destructuring. Check gating order when changing caller handling: fabric gating, dataplane gating, config refusals, surface-claim refusals, scoped repo/graph/write refusals, operator checks, and bridge blocks do not occur in one uniform order across tools. Check identity-sensitive tools so caller-supplied `surface`, `answered_by`, `claimed_by`, requester, or writer fields do not override token-derived values where this part replaces them. Check `isError` consistency, especially paths returning plain `json(...)`, `text(...)`, or status-based reply helpers. When changing loop-graph tools, recheck `loopGraphFor`, `loopTransitionsFor`, and `loopRowsFor`, because scoped graph refusal, graph loading, ledger querying, and `MAX_QUERY_LIMIT` are shared by several handlers.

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
