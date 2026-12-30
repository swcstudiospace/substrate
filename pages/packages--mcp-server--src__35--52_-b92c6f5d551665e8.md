<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/52)","sourcesHash":"073a02560ee2f7ab893b71abcfc6320e12119256db5f10cc81498c2ebad05943","sourceSha":"2583958c0de05bea6be45b6ec75cc3aa4be868cc","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools on `server` that delegate reads and writes to the injected `substrate` object and related index-backed services.

## Interface

No exports are shown in this slice; the visible interface is the `server.registerTool` registrations and their handlers, plus local helpers `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `conformanceFor`, and `closeWorkOrder`. The slice opens mid-registration for a tool whose handler calls `substrate.loopObservatoryReply`, and ends mid-registration for `court_file`, whose handler is not shown.

Registered tools include ledger and health reads (`events_query`, `events_verify`, `events_schemas`, `drill_status`, `events_stream_read`, `events_outbox_status`), operator tools (`retention_plan`, `events_outbox_reconcile`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`), graph and loop reads (`graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`), registry and citation reads (`train_citation`, `contract_registry`), HTIL tools (`htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`), work-order tools (`actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `capability_route`), corpus and conformance tools, graph mutation and lease tools (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`), docs and live-session tools, cross-repo tools, scope/status tools, shadow and presence tools, and `phase_find`. Callers of these registrations outside this slice are not shown.

## Contracts

Several tools are registered only under config checks: `retention_plan` under `substrate.config.retentionPlan.enabled`, `events_stream_read` under `eventStream.enabled`, and the outbox tools under `eventOutbox.enabled`. Other handlers check flags at call time, including `recallAsOf` for `graph_state_as_of`, `htil.routing` for `route_to` and the routing branch of `htil_answer`, and `htil.escalation` for `htil_escalate` and `htil_sweep`, returning an error-shaped JSON reply before doing work.

Operator gating appears in multiple forms: `events_outbox_reconcile`, `drill_run`, `htil_sweep`, and `docs_ingest` return an error reply when `isOperator` is false; dead-letter tools return the constant `DEAD_LETTER_REFUSED`; `graph_release` and `graph_complete` return `FORCE_REFUSED` when `force` is set by a non-operator. Scope gating is delegated to `substrate.scopedGraphRefusal`, `scopedWriteRefusal`, and `scopedDocsRefusal`, and a non-null gate short-circuits the handler.

Missing index configuration is handled repeatedly: when `substrate.index` is absent, many HTIL, actions, corpus, conformance, train, and contract handlers return a plain text “not configured” message instead of calling the service. Error mapping varies by tool family: reply objects with non-200 status are commonly spread into `json(...)` with `isError: true`; `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, and `InvalidBindError` are converted to error JSON or `refusal(...)`, while other thrown errors are rethrown. In `graph_claim`, attribution, bridge blocking, and swarm session checks run before the scoped graph refusal and `substrate.claimNode`.

## Connections

Handlers depend on `substrate` methods for querying, verification, graph access, leasing, docs, memory scope, presence, cross-repo operations, drills, dead letters, and capability routing. Index-backed features depend on `substrate.index` factories such as `train()`, `contractRegistry()`, `htilBus()`, `actionsQueue()`, `corpus()`, and `conformance()`. Loop-graph answers depend on local adaptation through `toLoopGraph`, `toFrontierGraph`, `transitionEventsFromLedger`, `stampedTransitions`, `assembleAsOf`, and query functions including `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `loopGraphHealthQuery`, `graphTrace`, `graphNodeTrace`, and `replayGraphUniform`. Input validation is expressed inline with `z` schemas and shared schema/constants whose definitions are not shown in this slice.

## Review notes

When this slice changes, check that every new or altered tool preserves its registration condition, config-flag check, operator check, and scope-gate ordering relative to the underlying `substrate` call. Verify that non-200 replies, refusal bodies, and domain error classes still map to the intended `isError` or plain-text result, and that unexpected errors are still rethrown rather than swallowed. Check `substrate.index === null` paths for each index-backed tool, since the fallback is repeated manually. For lease tools, recheck the order of attribution, bridge, swarm, scope, and force checks. For loop tools, confirm changes to `loopTransitionsFor`, `loopRowsFor`, and `loopGraphFor` keep graph resolution, truncation handling, and refusal propagation consistent across all dependent registrations.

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
