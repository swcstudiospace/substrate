<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/52)","sourcesHash":"9843434a6b429f7bdaca6c159d703542dd2437539be8d0d1690710038bc1aa02","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of tools on an MCP server, wiring tool handlers to a `substrate` object and to loop-graph, HTIL, work-order, corpus, and conformance helpers.

## Interface

No exported declaration is visible in this slice; the visible surface is `server.registerTool` calls made inside an enclosing scope that has `server`, `substrate`, `callerSurface`, `isOperator`, and `bridgeSurfaces` in scope.

- The slice opens mid-registration: a handler calls `substrate.loopObservatoryReply({ surface: callerSurface }, args)` via `healthReply`.
- Conditionally registered, by `substrate.config`: `retention_plan` (`retentionPlan.enabled`), `events_stream_read` (`eventStream.enabled`), `events_outbox_status` and `events_outbox_reconcile` (`eventOutbox.enabled`).
- Always registered in this slice: `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `capability_route`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`.
- A `court_file` registration begins at the end of the slice; its handler and schema tail are not shown.

## Contracts

- Input bounds are enforced by the inline `z` schemas, for example `events_query.limit` capped at `MAX_QUERY_LIMIT`, `events_stream_read.count` between 1 and 100, and `graph_claim` `ttl_seconds` between `MIN_LEASE_TTL_SECONDS` and `MAX_LEASE_TTL_SECONDS`.
- Operator gating is done inline: `events_outbox_reconcile`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `docs_ingest`, `htil_sweep`, and forced `graph_release`/`graph_complete` return a refusal body when `isOperator` is false.
- Several handlers first call a substrate gate and short-circuit on a non-null refusal: `scopedGraphRefusal` (`graph_get`, loop-graph tools, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`), `scopedWriteRefusal` (`htil_*`, `actions_work_order_*`, `conformance_*`, `graph_register`), `scopedDocsRefusal` (`docs_search`), and `scopedWriteRefusal` inside `graph_bind`.
- Config gating inside handlers returns an error body rather than throwing: `graph_state_as_of` checks `substrate.config.recallAsOf`; `htil_ask` checks `substrate.config.htil.routing` when `route_to` is given; `htil_escalate` and `htil_sweep` check `substrate.config.htil.escalation`.
- Where `substrate.index` is null, HTIL, work-order, conformance, corpus, `train_citation`, and `contract_registry` handlers return a plain `text(...)` message instead of calling the index.
- Error mapping is selective: `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, and `LiveSessionBoundaryError` are converted to JSON error replies; other thrown errors propagate. Reply-style substrate results map `status !== 200` to `isError: true`.
- Identity is not taken from tool arguments where the code overrides it: `graph_register` forces `surface` for non-operators, `htil_ask`/`actions_work_order_*` derive the writer with `memoryToolWriter(callerSurface, undefined)`, and `conformance_submit` overwrites `submitted_by` the same way.

## Connections

- The substrate facade: `queryEventsFor`, `verifyGraph`, `getGraph`, `scopedGraphRefusal`, `firstIngestTimes`, `claimNode`, `heartbeatNode`, `releaseNode`, `completeNode`, `findNode`, `getIssue`, `searchDocs`, `ingestDocs`, `emit`, and reply-style methods such as `retentionPlanReply`, `readEventStream`, `presencePublish`.
- The index, when present: `substrate.index.train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `conformance()`, and `corpus()`.
- Loop-graph helpers used directly: `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`, `toFrontierGraph`, `toLoopGraph`, `transitionEventsFromLedger`, `stampedTransitions`, `assembleAsOf`, `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `graphTrace`, `graphNodeTrace`, and `replayGraphUniform`, assembled through a local `loopDeps: LoopGraphDeps`.
- Local reply helpers `json`, `text`, `refusal`, and `refusalReply`; RAG wrappers `searchThroughRag` and `ingestThroughRag` for `docs_search` and `docs_ingest`.

## Review notes

- Check refusal shapes for consistency: dead-letter and force refusals are returned with `json(...)` and no `isError` flag, while most other refusals set `isError: true`.
- Check every new tool for the missing-index and missing-config paths, since both patterns recur and are handled differently (`text(...)` vs error JSON).
- Check `callerSurface` fallbacks (`"claude-code"`, `"unattributed"`) wherever a handler substitutes a default surface.
- Check loop-graph handlers for the repeated sequence of scope gate, transition fetch capped at `MAX_QUERY_LIMIT`, and `refusalReply` on fetch failure; `graph_node_history` and `graph_blocked_by` additionally resolve the graph from the first transition when `graph_id` is absent.
- Check `actions_work_order_claim`, which reads the order with `queue.get` before calling `queue.claim`, and applies `capabilityClaimCheck` only when the read order is claimable.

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
