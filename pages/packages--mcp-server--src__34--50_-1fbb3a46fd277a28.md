<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/50)","sourcesHash":"109f7aa23a3537fb09a3c7033d5c085b194b59d6c3c1f240dc8015b05c674ef2","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools that delegate ledger, loop-graph, and queue operations to an injected substrate object.

## Interface

No export statements are visible in this part; the visible interface is the set of names passed to `server.registerTool`, grouped by the condition enclosing them.

- Unconditional or already-open registrations visible: `loop_dependency_declare`, `loop_dependencies`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `capability_route`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`.
- Under `substrate.config.subgraphLibrary`: `subgraph_publish`, `subgraph_list`, `subgraph_get`, `subgraph_instantiate`. Under `substrate.config.loopBudget`: `loop_budget_set`, `loop_budget`. Under `substrate.config.loopReplay`: `loop_replay`. Under `substrate.config.loopHealth.enabled`: `loop_health`, `loop_observatory`. Under `substrate.config.retentionPlan.enabled`: `retention_plan`. Under `substrate.config.eventStream.enabled`: `events_stream_read`. Under `substrate.config.eventOutbox.enabled`: `events_outbox_status`, `events_outbox_reconcile`. Under the F19 block: `htil_escalate`, `htil_sweep`. Under the F15 block: `memory_subscribe`.
- Local helpers visible: `depReply`-style closures per group (`subgraphReply`, `budgetReply`, `healthReply`), `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `conformanceFor`, `closeWorkOrder`, plus constants `DEAD_LETTER_REFUSED` and `FORCE_REFUSED`. The part ends mid-registration of `session_shadow_grant`, inside its input schema.

## Contracts

- Most handlers translate a substrate reply of `{status, body}` into `json(body)` on status 200 and `{...json(body), isError: true}` otherwise; `events_query` instead maps `outcome.ok`.
- Config gates are checked in-handler in several places: `graph_state_as_of` returns an `as-of-disabled` refusal when `substrate.config.recallAsOf` is falsy, and `as-of-unavailable` when the ledger reply carries `error` or ingest times are null; `htil_ask` refuses `route_to` when `substrate.config.htil.routing` is off; `htil_escalate` and `htil_sweep` refuse when `substrate.config.htil.escalation` is off; `capability_route` passes through the substrate reply's status mapping.
- Operator checks in this file return an error object without calling the substrate for `events_outbox_reconcile`, `drill_run`, both dead-letter tools, `docs_ingest`, and forced `graph_release`/`graph_complete` (`force && !isOperator`). `retention_plan` and `cross_repo_compensate` instead pass `isOperator` to the substrate.
- Tools backed by `substrate.index` return a plain `text(...)` not-configured message when it is falsy (HTIL, actions queue, corpus, conformance, `train_citation`, `contract_registry`).
- Scope gates run before delegation and short-circuit with `isError: true`: `scopedGraphRefusal` (graph reads, lease tools), `scopedWriteRefusal` (HTIL, actions, conformance, `graph_register`, `graph_bind`), and `scopedDocsRefusal` (`docs_search`).
- Identity is derived, not taken from arguments, in several handlers: `conformance_submit` overwrites `submitted_by` with `memoryToolWriter(callerSurface, undefined)` after `surfaceClaimRefusal`, actions open/claim/close set `requester`/`claimed_by`/`actor` via `memoryToolWriter`, and `graph_claim` resolves surface via `claimAttribution`, then `bridgeBlock` and `swarmSessionRefusal`, before `claimNode`.
- Typed errors are mapped to `{error: error.rule, message}` with `isError: true` for `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`; `InvalidBindError` in `graph_bind` and `LiveSessionBoundaryError` in `docs_search` map to refusal bodies; other errors are rethrown.
- Input bounds are declared in the Zod schemas, for example `loop_replay` paging capped at 200, `subgraph_list` limit 1–100, `events_dead_letter_list` limit 1–1000, and several `z.number().int()` ranges on health, observatory, and outbox tools.

## Connections

Handlers depend on `substrate` for configuration (`config.*`), ledger and reply methods (`queryEventsFor`, `verifyGraph`, `getGraph`, the various `*Reply` methods, `loop*`/`subgraph*` methods, `readEventStream`, `eventOutboxStats`, `fabricOutboxLag`, `reconcileEventOutbox`, `eventSchemas`, `drillStatus`, `runDrills`, dead-letter and cross-repo methods), scope gates, `emit`, and `substrate.index` sub-objects (`train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `corpus()`, `conformance()`). Loop-graph answers are assembled with imported helpers combined in `loopDeps` and functions such as `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `loopGraphHealthQuery`, `graphTrace`, `graphNodeTrace`, `replayGraphUniform`, `assembleAsOf`, `stampedTransitions`, `toLoopGraph`, and `transitionEventsFromLedger`. `docs_search` and `docs_ingest` also drive the module-level `ragMachine`. Shared values used include `callerSurface`, `isOperator`, `json`/`text`/`refusal` helpers, `memoryToolWriter`, `surfaceSchema`, `EVENT_KINDS`, `ACTORS`, `NODE_STATES`, `EDGE_KINDS`, and query/lease limit constants.

## Review notes

- When adding or moving a tool, check its enclosing config `if` block still matches the substrate reply method it calls, and that the correct reply mapper is used so non-200 results surface as `isError`.
- Check gate ordering: operator and config refusals and `scopedGraphRefusal`/`scopedWriteRefusal` must precede substrate calls that read or write, and derived identity fields must not become caller-supplied.
- Check that index-backed tools handle a falsy `substrate.index` before dereferencing it, including indirect paths through `htilBusFor`, `actionsQueueFor`, and `conformanceFor`.
- For graph-query tools, check both fetch layers (`loopGraphFor` and `loopTransitionsFor`/`loopRowsFor`) for refusal propagation, and the empty-transitions and unknown-node text replies in `graph_node_history`, `graph_blocked_by`, and `graph_node_trace`.
- Recheck Zod bounds and optional-field forwarding when changing schemas, especially fields forwarded conditionally via spread, such as `stale_after_ms`, `route_to`, `verdict`, and `emit_error`.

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
