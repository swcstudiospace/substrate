<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/49)","sourcesHash":"22b718aaf7b23ef3217d52d10cf33e460390e015c8a80c7b01999e89ee772a4c","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This fragment of `packages/mcp-server/src/mcp.ts` registers MCP tools on `server` that delegate ledger, graph, programme, docs, memory-scope, and operator operations to `substrate` and sibling loop-graph helpers.

## Interface

- Config-gated registrations: `failure_library` (fragment opens mid-registration), `phase_entry` when `substrate.config.phaseEntry` is truthy; `programme_member`, `programme_frontier` when `programmeGraph`; `loop_dependency_declare`, `loop_dependencies` when `loopDependencies !== "off"`; `subgraph_publish`, `subgraph_list`, `subgraph_get`, `subgraph_instantiate` when `subgraphLibrary`; `loop_budget_set`, `loop_budget` when `loopBudget`; `loop_replay` when `loopReplay`; `loop_health`, `loop_observatory` when `loopHealth.enabled`; `retention_plan` when `retentionPlan.enabled`; `events_stream_read` when `eventStream.enabled`; `events_outbox_status`, `events_outbox_reconcile` when `eventOutbox.enabled`.
- Ungated registrations visible here: `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `capability_route`, `actions_queue`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`. The fragment ends mid-registration of `memory_subscribe`.
- Handlers are the async callbacks passed to `server.registerTool`; several close over `callerSurface` and `isOperator`, whose definitions are outside this fragment.

## Contracts

- Most substrate-reply handlers map `reply.status === 200` to `json(reply.body)` and any other status to the same JSON plus `isError: true`; locally defined wrappers include `entryReply`, `programmeReply`, `depReply`, `subgraphReply`, `budgetReply`, `healthReply`.
- Input bounds are declared with `z`: e.g. repeated `limit` ranges (`1..100`, `1..20`, `1..200`, `1..50`), `events_query` uses `MAX_QUERY_LIMIT`/`DEFAULT_QUERY_LIMIT`, and `graph_bind` applies `CORRELATION_ID_PATTERN` and `GRAPH_ID_PATTERN`.
- Operator gates return before delegating: `events_outbox_reconcile` and `drill_run` return an `operator-required` JSON error; dead-letter tools return `json(DEAD_LETTER_REFUSED)` without `isError`; `graph_release`/`graph_complete` return `json(FORCE_REFUSED)` when `force && !isOperator`.
- Scope gates short-circuit: `scopedGraphRefusal`, `scopedWriteRefusal`, and `scopedDocsRefusal` results are returned as errors before the underlying operation in the tools that call them.
- Missing index returns plain text for train, contract-registry, HTIL, actions-queue, corpus, and conformance tools when `!substrate.index`; `graph_get` and the loop-graph helper return `text("No graph ...")` when `getGraph` returns falsy.
- Named error types are converted to JSON errors (`TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, `LiveSessionBoundaryError`); other thrown errors are rethrown.
- `graph_state_as_of` returns `as-of-disabled` when `recallAsOf` is off and `as-of-unavailable` when the ledger query errors or ingest times cannot be read.
- `events_outbox_status` swallows `fabricOutboxLag()` failure as `backlog: null`.

## Connections

- Depends on `substrate.config.*` flags, `substrate.*Reply` methods, `queryEventsFor`, `getGraph`, `scoped*Refusal`, `emit`, `verifyGraph`, dead-letter/outbox/drill/schema methods, and `substrate.index` facades `train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `conformance()`, and `corpus()`.
- Depends on `z` schemas, helpers `json`, `text`, `refusal`, `stampedTransitions`, `assembleAsOf`, and loop-graph plumbing `loopDeps`, `projectLoopTransitions`, `toLoopGraph`, `toFrontierGraph`, `transitionEventsFromLedger`, `scanRollupInputs`, `boardCorpusRollups`.
- HTIL and actions handlers build emit callbacks that call `substrate.emit`; docs handlers use `ragMachine` transitions alongside `substrate.searchDocs`/`ingestDocs`.

## Review notes

- Check any config-flag change against tool visibility, since registration itself is conditional.
- Check gate ordering: operator, scope, index-null, graph-existence, capability, and routing checks occur in different orders across tools.
- Check that non-200 and refusal paths preserve the intended `isError` behaviour, especially dead-letter and forced-release replies.
- Check error-type handling so new substrate errors are either converted deliberately or intentionally propagated.
- Check query caps and truncation handling in `loopTransitionsFor`, `loopRowsFor`, and `graph_state_as_of` when changing limits.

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
