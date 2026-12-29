<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/51)","sourcesHash":"0b31d97daa9d0681d73da18b0be76ee8c6e8d312f06b47f329580dccafa3318a","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/mcp.ts` defines the MCP tool surface that exposes the substrate's memory, ledger, graph, and coordination operations to MCP clients.

## Interface

Exported names in this part are `McpCaller` and `createMcpServer`.

`McpCaller` carries `surface: Surface | null`, `isOperator: boolean`, optional `tokenedSurfaces`, optional `fabric` attribution (`principalId`, `credentialId`, `operations`), and optional `anonymousSteering` (`"confined" | "steering-calls"`).

`createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller | Surface | null`, and optional `preparedLiveDispatch`, and returns an `McpServer` named `substrate` version `0.1.0`. A bare `Surface | null` caller is normalised to `isOperator: false` with no bridge surfaces and no fabric attribution. Registered tools are invoked by MCP clients through `server.registerTool`; no internal caller of `createMcpServer` is shown in this part.

Tools registered unconditionally include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, and `capability_route`. Further tools are registered only when the matching `substrate.config` flag is set, including `events_emit_batch`, `events_ack`/`events_acks`, the `consumer_*` tools, `events_attest`, `aggregate_lease`, the `verdict_*`, `gate_precedent*`, `diff_risk*`, `failure_*`, `phase_entry`, `programme_*`, `loop_dependency*`/`loop_dependencies`, `subgraph_*`, `loop_budget*`, `loop_replay`, `loop_health`/`loop_observatory`, `retention_plan`, `events_stream_read`, and `events_outbox_status`/`events_outbox_reconcile`.

## Contracts

`isOperator` is computed as `claimsOperator && !isGuestSurface(callerSurface)` before any tool is registered. If `fabricAttribution` is present, `gateFabricTools(server, fabricAttribution.operations)` is applied; if `substrate.dataplane !== null`, `gateDataplaneCalls` is applied with `callerSurface ?? "unattributed"`.

Handlers consistently derive identity from `callerSurface`, `isOperator`, and `memoryToolWriter`/`attributedSurface` rather than from a caller-supplied `surface` argument; `memory_write` and `htil_answer`/`htil_escalate` pass `memoryToolWriter(callerSurface, ...)` into the substrate call. `surfaceClaimRefusal` refuses a brief for another surface, and scoped gates (`scopedBriefRefusal`, `scopedRepoRefusal`, `scopedGraphRefusal`, `scopedWriteRefusal`) are awaited before the corresponding substrate read or write, with a non-null gate returned as an error reply.

Operator-gated behaviour checks `isOperator` in the handler: `include_expired` on `memory_search`, `events_outbox_reconcile`, `drill_run`, `htil_sweep`, and both dead-letter tools return a structured refusal when it is false. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is given. `events_emit_batch` validates and gates every event first and returns on the first refusal with `failed_index`, so `substrate.emitBatch` is only reached with the fully prepared list. `rollbackCaller` combines `attributedSurface` and `bridgeBlock(..., "emit", ...)` and returns `{ok:false, error:{code:"not-authorized", ...}}` on refusal.

Config-gated tools that are registered regardless of their flag return a typed disabled refusal before reading, as in `session_context` (`SESSION_CONTEXT_DISABLED`), `session_snapshot` (`SESSION_SNAPSHOT_DISABLED`), and `graph_state_as_of` (`as-of-disabled`). Tools backed by `substrate.index` return a plain text message when `substrate.index` is absent instead of calling through.

Error handling is selective: `LiveSessionBoundaryError`, `CheckpointVerifyError`, `MemoryVerifyError`, `InvalidSearchError`, `TrainError`, `HtilBusError`, and `ActionsQueueError` are converted to error replies (verify errors are passed through `redact`/`redactValue` and truncated to 400 characters where shown); other thrown causes are rethrown. Several verify and rollback replies are wrapped in `redactValue` before being returned via `json(...)`.

## Connections

The module depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, and `randomUUID` from `node:crypto` at import level. It calls methods on the injected `Substrate` from `packages/mcp-server/src/service.ts` for briefs, memory, search, recall, governance, verification, checkpoints, rollback, event emission and querying, graph access, HTIL, actions queue, consumers, and the various config-gated replies.

Sibling helpers used in this part include `parseBriefProfile` and `chainBriefTrace`/`BRIEF_SOURCES`, `surfaceClaimRefusal`, `memoryToolWriter`, `attributedSurface`, and `bridgeBlock` for attribution and gating; `gateFabricTools` and `gateDataplaneCalls` for server-level gating; `redact`/`redactValue` for output handling; and the loop-graph query helpers (`toLoopGraph`, `toFrontierGraph`, `transitionEventsFromLedger`, `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `graphHealth`, `graphTrace`, `graphNodeTrace`, `replayGraphUniform`, `assembleAsOf`, `stampedTransitions`) built on `projectLoopTransitions` and the frontier/health functions from `packages/graph/src/frontier.ts`.

## Review notes

Check any change to the caller normalisation and the `isOperator` guest exclusion, since every operator gate downstream reads the derived value. Check gate ordering in each handler: config-disabled replies, surface/scope refusals, and operator checks occur in a specific order relative to parsing and to the substrate call, and reordering changes what an unauthenticated or ungranted caller can observe. Check that new tools follow the existing attribution pattern (`callerSurface`, `isOperator`, `memoryToolWriter`) instead of trusting a `surface` argument, and that write tools pass through `scopedWriteRefusal` where neighbouring tools do. Check conditional registration against the exact `substrate.config` flag used by neighbours, and confirm index-backed tools handle a missing `substrate.index`. Check error conversion: only the named error types become replies, everything else throws, and redaction/truncation is applied where the neighbouring verify and rollback tools apply it.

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
