<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/52)","sourcesHash":"e329004b7b8536a44715f19d3db4f327c294aceda3f6c68dac21cfe6e1d58852","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers MCP tool handlers that expose the substrate's ledger, graph, coordination, and docs services to callers.

## Interface

In this part, the interface is the set of callbacks passed to `server.registerTool`; no exported declarations are shown, and the first lines are the tail of a registration whose name is outside this part.

- Ledger and operator reads: `retention_plan` (only when `substrate.config.retentionPlan.enabled`), `events_stream_read` (only when `eventStream.enabled`), `events_outbox_status` and `events_outbox_reconcile` (only when `eventOutbox.enabled`), `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`.
- Graph and loop reads: `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`.
- Writes and coordination: `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `capability_route`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`.
- Docs, memory, and miscellany: `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`, `court_file`.

Handlers receive validated `args` plus closure state (`substrate`, `callerSurface`, `isOperator`) and return `json(...)`, `text(...)`, or those with `isError: true` added.

## Contracts

Many handlers map a substrate reply by status: `reply.status === 200 ? json(reply.body) : { ...json(reply.body), isError: true }`; others always return `json(...)` on success and add `isError` only on a mapped refusal.

Operator gating is applied per handler, not uniformly: `drill_run`, `events_outbox_reconcile`, `htil_sweep`, and `docs_ingest` check `isOperator` in the handler, `retention_plan` passes `isOperator` into `substrate.retentionPlanReply`, and `graph_release`/`graph_complete` check `force && !isOperator`. Dead-letter tools return `json(DEAD_LETTER_REFUSED)` without adding `isError`; the force refusal `FORCE_REFUSED` is also returned via plain `json(...)`.

Scoping gates recur before work: `substrate.scopedGraphRefusal` guards graph and lease tools via the local `loopGraphFor`/`refusalReply` helpers, `substrate.scopedWriteRefusal` guards HTIL, actions, conformance, `graph_register`, and `graph_bind`, and `substrate.scopedDocsRefusal` guards `docs_search`. Several index-backed tools return a `text(...)` message when `substrate.index` is absent instead of an error object.

Local helpers fix fetch discipline for loop queries: `loopTransitionsFor` and `loopRowsFor` call `substrate.queryEventsFor` with `order: "asc"`, `limit: MAX_QUERY_LIMIT`, `include_payload: true`, and propagate `outcome.body` on failure. `graph_state_as_of` refuses with `as-of-disabled` when `substrate.config.recallAsOf` is off, and with `as-of-unavailable` when the query carries an `error` or when `firstIngestTimes` returns `null` for a timestamp cut. `graph_node_trace` returns a `text(...)` not-found message only when the node is absent from the graph and the trace has no entries and every layer is `absent`.

Identity is derived, not taken from arguments, in several handlers: `htil_answer`, `actions_work_order_open`, `actions_work_order_claim`, and the shared `closeWorkOrder` compute the writer via `memoryToolWriter(callerSurface, undefined)`, `conformance_submit` overwrites `submitted_by` the same way after `surfaceClaimRefusal(callerSurface, args.submitted_by)`, and `graph_register` substitutes `callerSurface` for the supplied surface unless `isOperator`. `graph_claim` runs `claimAttribution`, `bridgeBlock`, and, for swarm surfaces, `swarmSessionRefusal` before calling `substrate.claimNode`. `htil_ask` refuses when `route_to` is given while `substrate.config.htil.routing` is off; `htil_escalate` and `htil_sweep` refuse while `substrate.config.htil.escalation` is off.

Domain errors are mapped selectively: `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, and `InvalidBindError` become `isError` replies carrying `error.rule`/`message` or the message, while other thrown errors are rethrown. `LiveSessionBoundaryError` in `docs_search` returns `cause.refusal` as an error.

## Connections

Handlers depend on the `substrate` object for config flags (`retentionPlan`, `eventStream`, `eventOutbox`, `recallAsOf`, `htil`, `ragMachine`, `docsBackend`), queries, gates, and on `substrate.index` sub-objects: `train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `conformance()`, and `corpus()`. `htilBusFor`, `actionsQueueFor`, and `conformanceFor` build those facades with an `emit` callback that writes back through `substrate.emit`, with `htilEventInput` shaping HTIL records.

Loop answers are assembled from injected helpers collected in `loopDeps` (`projectLoopTransitions`, `loopFrontier` via `toFrontierGraph`, `loopGraphHealth`) plus `toLoopGraph`, `transitionEventsFromLedger`, `stampedTransitions`, `assembleAsOf`, and the query functions `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `loopGraphHealthQuery`, `graphTrace`, `graphNodeTrace`, and `replayGraphUniform`. Corpus rollups go through `scanRollupInputs` and `boardCorpusRollups`; docs go through `searchThroughRag`, `ingestThroughRag`, and `liveOptions`/`liveReply`.

## Review notes

Check conditional registrations when changing config shape: a renamed or defaulted flag silently adds or removes `retention_plan`, `events_stream_read`, or the outbox tools. When adding or editing a handler, verify its refusal shape explicitly, since this part mixes `isError` replies, plain `json(...)` refusals, and `text(...)` messages for missing index or missing graphs.

Review any change to `callerSurface` handling: `null` is repeatedly defaulted (`?? "claude-code"`, `?? "unattributed"`), and identity, scoping, and attribution all flow from it. Check changes to `loopTransitionsFor`/`loopRowsFor` caps and ordering, since frontier, trace, replay, history, and rollup answers all inherit `MAX_QUERY_LIMIT` and ascending order from them. In `actions_work_order_claim`, the capability check reads the stored order before `queue.claim` runs, so re-check that ordering when touching claim logic.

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
