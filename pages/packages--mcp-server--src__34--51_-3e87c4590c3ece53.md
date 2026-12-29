<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/51)","sourcesHash":"891985169c7aabe82c5b588421b3f4f37ff02e8c9a9f2b655ffc11861fcf2673","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` builds a `McpServer` named `substrate` version `0.1.0` and registers the first portion of its MCP tools against a `Substrate` backend.

## Interface

Exported names in this part are `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, optional `fabric` attribution, and optional `anonymousSteering`. `createMcpServer` also accepts a bare `Surface | null` caller and an optional `preparedLiveDispatch` in `context`. No external caller of `createMcpServer` is shown in this part; internally, tool handlers call methods on `substrate` and return `json(...)`, `text(...)`, or `refusal(...)` results, often with `isError: true`.

Tools registered here include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, conditionally `events_emit_batch`, `events_ack`, `events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, failure, phase-entry, programme, loop-dependency, subgraph, loop-budget, loop-replay, loop-health, retention, event-stream, event-outbox, drill, dead-letter, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, HTIL tools, `actions_work_order_open`, `actions_work_order_claim`, and `capability_route`. This part ends inside `closeWorkOrder`, before its registration is visible.

## Contracts

A bare-surface or null caller is normalized to non-operator. Operator status is removed when `isGuestSurface(callerSurface)` is true. If `fabric` attribution exists, `gateFabricTools(server, fabricAttribution.operations)` runs; if `substrate.dataplane !== null`, `gateDataplaneCalls(...)` runs before the registrations shown below it.

Several tools are conditional on `substrate.config`, including `eventBatch`, `eventAck`, `consumers`, `eventSign`, `aggregateLease !== "off"`, `verdicts`, `gatePrecedent`, `diffRisk`, `failureModes`, `phaseEntry`, `programmeGraph`, `loopDependencies !== "off"`, `subgraphLibrary`, `loopBudget`, `loopReplay`, `loopHealth.enabled`, `retentionPlan.enabled`, `eventStream.enabled`, and `eventOutbox.enabled`.

`session_context` and `session_snapshot` return typed disabled refusals when their config flags are off, then refuse a null `callerSurface`, then parse arguments. `memory_brief` refuses an invalid profile via `parseBriefProfile`, refuses a mismatched claimed surface via `surfaceClaimRefusal`, applies `substrate.scopedBriefRefusal`, and maps `LiveSessionBoundaryError` to its refusal with `isError: true`. `memory_search` refuses `include_expired` for non-operators and refuses a non-paged request with neither `query` nor a paged form; `InvalidSearchError` becomes a refusal. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is present. `events_emit` and `events_emit_batch` apply surface attribution, `bridgeBlock`, `reservedEmitRefusal`, `substrate.scopedWriteRefusal`, and `substrate.emitFenceCheck`; a batch refusal names `failed_index`. Rollback tools use `rollbackCaller()`, which applies `attributedSurface` and `bridgeBlock`. Non-operator callers are refused in `events_outbox_reconcile`, `drill_run`, `events_dead_letter_list`, and `events_dead_letter_replay`. Several substrate replies are converted to MCP errors when `ok` is false or HTTP-style `status` is not `200`.

## Connections

This part imports `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, `randomUUID` from `node:crypto`, `BRIEF_PROFILES` and `BRIEF_STATES` from `@​substrate/observability`, and `CORPUS_PROTOCOL` from `@​substrate/corpus`. It depends on many sibling modules under `packages/mcp-server/src`, including `brief.ts`, `brief-profile.ts`, `checkpoint-verify.ts`, `memory-verify.ts`, `redact.ts`, `service.ts`, `types.ts`, `guest-mcp.ts`, `mcp-attribution.ts`, `mcp-fabric-grants.ts`, loop, fabric, dataplane, insights, planning, recall, and worktree modules. Loop queries also import `frontier` and `graphHealth` from `packages/graph/src/frontier.ts`.

## Review notes

Check changes to caller normalization first, especially guest stripping of `isOperator`, fabric gating, dataplane gating, and ordering relative to `registerTool` calls. Review any change that lets a tool argument override token-derived surface, writer, operator status, or session binding. Confirm scoped refusals still run before substrate reads or writes where they already do, and that new tools follow the existing `json`/`refusal`/`isError` mapping. For conditionally registered tools, verify both config-on registration and the handler behaviour. For loop tools, check `loopGraphFor`, `loopTransitionsFor`, and `loopRowsFor` scope checks and `MAX_QUERY_LIMIT` use. Do not infer behaviour of the truncated `closeWorkOrder` registration or any later part of the file from this part.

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
