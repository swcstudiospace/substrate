<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/52)","sourcesHash":"18ba5f314afe651bbcdc21027dd86e3e4ca534916744a2d3f81fd3c8fc595be5","sourceSha":"e08d23b963498fbd672d976f2fc377982b5c45b5","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools on `server`, wiring tool handlers to the `substrate` object, its optional index, and loop-graph query helpers.

## Interface

- Config-gated tools: `retention_plan` when `substrate.config.retentionPlan.enabled`; `events_stream_read` when `eventStream.enabled`; `events_outbox_status` and `events_outbox_reconcile` when `eventOutbox.enabled`; `graph_state_as_of` is always registered but refuses when `substrate.config.recallAsOf` is false; `htil_escalate` and `htil_sweep` check `substrate.config.htil.escalation` inside the handler.
- Ledger and graph reads: `events_schemas`, `drill_status`, `events_dead_letter_list`, `events_query`, `events_verify`, `graph_get`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`.
- Operator or write tools: `drill_run`, `events_dead_letter_replay`, `events_outbox_reconcile`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_compensate`, `memory_scope_grant`, `htil_ask`, `htil_answer`, `actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `conformance_submit`, `conformance_evaluate`.
- Index-backed reads and queues: `train_citation`, `contract_registry`, `htil_queue`, `actions_queue`, `capability_route`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_verdicts`, `conformance_corpus`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `cross_repo_status`, `repo_scope_status`, `memory_scope_status`, `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`. `court_file` registration begins at the end of the excerpt; its handler is not shown.
- Local helpers defined here: `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `closeWorkOrder`, `conformanceFor`, plus constants `DEAD_LETTER_REFUSED` and `FORCE_REFUSED`.

## Contracts

- Many handlers map a substrate reply by status: status 200 returns `json(reply.body)`, otherwise the same body with `isError: true`. Others always return `json(...)`, including some refusals.
- Operator checks visible in this slice guard `events_outbox_reconcile`, `drill_run`, both dead-letter tools, `docs_ingest`, `htil_sweep`, and `force` in `graph_release`/`graph_complete`. Dead-letter refusals return `json(DEAD_LETTER_REFUSED)` without setting `isError`; forced lease refusals return `json(FORCE_REFUSED)`, also without `isError`.
- Scoped gates return early when non-null: `scopedGraphRefusal`, `scopedWriteRefusal`, and `scopedDocsRefusal` produce `{ ...json(body), isError: true }` in most call sites. `graph_find` is an exception: a gate failure is converted to `json({ found: false, reason: "no registered node for that issue" })`.
- Missing index is handled by returning plain `text(...)` in tools such as `train_citation`, `contract_registry`, HTIL, actions, and conformance tools, rather than an error result.
- Typed errors are mapped to `{ error: error.rule, message: error.message }` with `isError: true` for `TrainError`, `HtilBusError`, `ActionsQueueError`, and `ConformanceError`; other errors are rethrown. `graph_bind` maps only `InvalidBindError` to a refusal. `docs_search` maps `LiveSessionBoundaryError` to its refusal body.
- Input bounds are declared with `zod` schemas, for example query limits, enum kinds/actors, HTIL severity, actions trigger kinds, node/edge enums, and lease TTL via `ttlSchema`.
- Loop helpers fetch ledger rows through `substrate.queryEventsFor` with ascending order, `MAX_QUERY_LIMIT`, and payloads included. `graph_node_history` and `graph_blocked_by` return text when no transitions are found; otherwise they resolve the graph from the argument or the first transition.

## Connections

- Depends on `substrate` methods including `queryEventsFor`, `getGraph`, `scopedGraphRefusal`, `scopedWriteRefusal`, `scopedDocsRefusal`, `verifyGraph`, `retentionPlanReply`, `readEventStream`, `eventOutboxStats`, `fabricOutboxLag`, `reconcileEventOutbox`, `listDeadLetters`, `replayDeadLetter`, `firstIngestTimes`, `claimNode`, `heartbeatNode`, `releaseNode`, `completeNode`, `findNode`, `getIssue`, `searchDocs`, `ingestDocs`, and presence/scope/shadow/phase/cross-repo reply methods.
- Uses `substrate.index` facades: `train()`, `contractRegistry()`, `corpus()`, `htilBus()`, `actionsQueue()`, and `conformance()`.
- Uses loop/query symbols `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`, `toFrontierGraph`, `toLoopGraph`, `transitionEventsFromLedger`, `stampedTransitions`, `assembleAsOf`, `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `loopGraphHealthQuery`, `graphTrace`, `graphNodeTrace`, `replayGraphUniform`, `scanRollupInputs`, and `boardCorpusRollups`.
- Uses RAG/session plumbing `searchThroughRag`, `ingestThroughRag`, `liveReply`, `liveOptions`, and identity helpers `memoryToolWriter`, `claimAttribution`, `bridgeBlock`, `swarmSessionRefusal`, `surfaceClaimRefusal`.

## Review notes

- Check gate ordering: operator, config, index-presence, scoped-write/graph, and surface-claim checks occur in different orders across tools; verify no side-effecting substrate/index call runs before its intended gate.
- Check reply-shape consistency when changing a tool: status-mapped `isError`, plain `text(...)` for missing index or missing graph, and non-error `json(...)` refusals for dead-letter and force cases are not uniform.
- Check loop reads for silent truncation: several handlers request `MAX_QUERY_LIMIT` rows and pass results onward; only `graph_state_as_of` visibly forwards `outcome.result.truncated` into its assembler in this excerpt.
- Check `actions_work_order_claim`: capability checking reads the existing order first, then `queue.claim` runs; re-review that split when claimability, capability state, or counting changes.
- Check HTIL routing/escalation branches: `htil_answer` changes who is recorded as answerer when routing is on, and `htil_ask` rejects `route_to` when routing is disabled.
- The excerpt ends inside `court_file`'s schema, so its handler behaviour is not described here.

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
