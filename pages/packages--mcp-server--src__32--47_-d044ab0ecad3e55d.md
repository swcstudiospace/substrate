<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/47)","sourcesHash":"1eb9d58506bea89fd512aeb9d32a29ff078e680087e3627f3017523996cb2df0","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This excerpt of `packages/mcp-server/src/mcp.ts` registers MCP tools that expose substrate loop, ledger, graph, documentation, and operator functions to MCP clients.

## Interface

The excerpt begins and ends mid-registration, so only fully visible registrations are described.

Tools are registered through `server.registerTool` and invoked by the MCP server; handlers delegate to `substrate` methods:

- Conditional programme, dependency, subgraph, budget, replay, and health tools: `programme_member`, `programme_frontier`, `loop_dependency_declare`, `loop_dependencies`, `subgraph_publish`, `subgraph_list`, `subgraph_get`, `subgraph_instantiate`, `loop_budget_set`, `loop_budget`, `loop_replay`, `loop_health`, and `loop_observatory`.
- Ledger and operations tools: `retention_plan`, `events_stream_read`, `events_outbox_status`, `events_outbox_reconcile`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, and `events_verify`.
- Graph query tools: `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, and `contract_registry`.
- Collaboration and queue tools: `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `capability_route`, `actions_work_order_complete`, `actions_work_order_fail`, and `actions_queue`.
- Corpus and conformance tools: `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, and `conformance_corpus`.
- Graph lifecycle, documentation, and scope tools: `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, and the truncated start of `memory_subscribe`.

## Contracts

- Several tools are registered only when the corresponding `substrate.config` flag or mode is enabled; `loop_dependency_declare` and `loop_dependencies` require `loopDependencies !== "off"`, while `graph_state_as_of` checks `recallAsOf` inside its handler.
- Input schemas use `z` types and bounds, including integer limits, positive numbers, enums, optional fields, and patterned identifiers where specified.
- Many handlers convert a non-200 substrate reply into a JSON tool result with `isError: true`; successful replies are passed through `json`.
- Index-backed handlers return a plain `text` message when `substrate.index` is absent rather than calling the index.
- Several handlers check `substrate.scopedGraphRefusal`, `scopedWriteRefusal`, or `scopedDocsRefusal` before calling the underlying substrate operation.
- Local operator checks appear in `events_outbox_reconcile`, `drill_run`, both dead-letter tools, forced `graph_release` and `graph_complete`, and `htil_sweep`; some other tools pass `isOperator` or `callerSurface` to `substrate` instead of checking locally.
- Missing graphs or corpus entries return explanatory `text` results in handlers such as `graph_get`, loop-graph queries, `corpus_similar`, and `conformance_corpus`.
- Domain errors including `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, and `InvalidBindError` are converted to error JSON in selected handlers; unhandled errors are rethrown.
- `graph_claim` applies `claimAttribution`, `bridgeBlock`, and swarm-session checks before calling `substrate.claimNode`.
- `actions_work_order_claim` performs a capability check only when the handler first determines that an existing order is claimable.

## Connections

Handlers depend on `substrate` for configuration, event and graph queries, lease operations, documentation search and ingest, repository operations, memory scope operations, live-session operations, and status replies.

They also use `substrate.index` facades for trains, contract registry, HTIL, actions queues, corpus, and conformance; `callerSurface`, `isOperator`, and `liveCaller` for caller context; helpers including `json`, `text`, `refusal`, `memoryToolWriter`, and `refusalReply`; loop-graph helpers including `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`, `toLoopGraph`, `toFrontierGraph`, and query functions from loop-graph modules; and constants and schemas such as `EVENT_KINDS`, `ACTORS`, `NODE_STATES`, `EDGE_KINDS`, `MAX_QUERY_LIMIT`, and `ACTIONS_CLAIM_STALE_MS`.

## Review notes

- Check that each new tool has the intended configuration gate, input bounds, annotations, and non-200 error mapping.
- Verify operator and scoped-refusal checks occur before substrate or index calls, and note cases where authorization is delegated rather than checked locally.
- Preserve the distinction between `text` results for unavailable indexes or missing records and JSON results marked `isError: true`.
- Review changes to `callerSurface` defaults, writer attribution, and surface propagation into substrate and index facades.
- Check domain-error handling: selected errors are converted to tool errors, while others propagate.
- Recheck shared helpers such as `loopGraphFor`, `loopTransitionsFor`, `loopRowsFor`, `closeWorkOrder`, and `htilBusFor`, since changes affect multiple tools.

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
