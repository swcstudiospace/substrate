<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/48)","sourcesHash":"22b718aaf7b23ef3217d52d10cf33e460390e015c8a80c7b01999e89ee772a4c","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools on `server`, mostly as thin handlers that validate input, apply caller gates, delegate to `substrate`, and map the result to JSON or an error reply.

## Interface

All entries are `server.registerTool(name, {title, description, inputSchema, annotations}, handler)` calls made in this excerpt of `packages/mcp-server/src/mcp.ts`. Tools and their delegation targets include: `failure_library` → `failureLibraryReply`; `phase_entry` → `phaseEntryReply`; `programme_member`/`programme_frontier` → `programmeMemberReply`/`programmeFrontierReply`; `loop_dependency_declare`/`loop_dependencies` → the matching `substrate` replies; `subgraph_publish`/`subgraph_list`/`subgraph_get`/`subgraph_instantiate` → the `subgraph*Reply` methods; `loop_budget_set`/`loop_budget`, `loop_replay`, and `loop_health`/`loop_observatory` → their `substrate` replies; `retention_plan`, `events_stream_read`, `events_outbox_status`, `events_schemas`, `drill_status`, `events_query`, and `events_verify` → `retentionPlanReply`, `readEventStream`, `eventOutboxStats`/`fabricOutboxLag`, `eventSchemas`, `drillStatus`, `queryEventsFor`, and `verifyGraph`. Direct-handler tools include `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, the `htil_*` and `actions_work_order_*`/`actions_queue` families, `capability_route`, `corpus_*` and `conformance_*`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`/`cross_repo_status`/`cross_repo_compensate`, `repo_scope_status`, and `memory_scope_status`/`memory_scope_grant`. The excerpt ends mid-registration of `memory_subscribe`, whose handler is not shown.

## Contracts

Several tools are registered only under config gates read here: `phaseEntry`, `programmeGraph`, `loopDependencies !== "off"`, `subgraphLibrary`, `loopBudget`, `loopReplay`, `loopHealth.enabled`, `retentionPlan.enabled`, `eventStream.enabled`, and `eventOutbox.enabled`. Input contracts are Zod schemas with explicit bounds, e.g. limits capped at 100, 20, 200, or 50 depending on tool, and enums for kinds, actors, severity, and drill names. Where a handler wraps a `{status, body}` reply, `status === 200` returns `json(body)` and anything else returns the same JSON with `isError: true`. Operator checks in the handler return an error object before delegating for `events_outbox_reconcile`, `drill_run`, both dead-letter tools, `htil_sweep`, and forced `graph_release`/`graph_complete`. Scope gates `scopedGraphRefusal`, `scopedWriteRefusal`, and `scopedDocsRefusal` short-circuit with an `isError` reply when non-null. Tools backed by `substrate.index` return a plain `text(...)` message when `substrate.index` is absent. Known error classes (`TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, `LiveSessionBoundaryError`) are converted to error JSON; other thrown errors propagate.

## Connections

Handlers depend on `substrate` for config, scope refusals, event/ledger/graph operations, and reply builders, and on `substrate.index` sub-facades `train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `conformance()`, and `corpus()`. Loop-graph tools use locally built `loopDeps` from `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`, and `toFrontierGraph`, plus helpers `toLoopGraph`, `transitionEventsFromLedger`, `assembleAsOf`, `stampedTransitions`, and `scanRollupInputs`/`boardCorpusRollups`. Shared helpers include `json`, `text`, `refusal`/`refusalReply`, `memoryToolWriter`, `claimAttribution`, `bridgeBlock`, `swarmSessionRefusal`, `surfaceClaimRefusal`, `htilEventInput`, `liveOptions`/`liveReply`, and the `ragMachine` state helpers for docs search/ingest.

## Review notes

When changing a tool here, check that its config gate, operator gate, and scope gate run before any delegating call that writes, and that `callerSurface`/`isOperator` are passed unchanged. Verify new Zod bounds match the reply caps, that `readOnlyHint` annotations agree with whether the handler can write (notably `loop_budget` and `loop_health`, annotated non-read-only), and that error mapping does not swallow unknown exceptions. Check both branches of helpers that fetch a graph or order before gating, and confirm `text(...)` not-found replies versus `isError` JSON refusals remain distinguishable to callers.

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
