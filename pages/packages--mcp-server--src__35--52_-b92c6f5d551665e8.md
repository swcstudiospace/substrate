<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/52)","sourcesHash":"093c14a4adc4f1da9cf4d8498822c82fdd96cccd359c4e7f37fdda78803cf7f2","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This excerpt of `packages/mcp-server/src/mcp.ts` registers substrate-backed MCP tools for ledger, graph, loop, HTIL, work-order, corpus, conformance, docs, and cross-repository operations.

## Interface

All exports in this excerpt are `server.registerTool(name, {title, description, inputSchema, annotations}, handler)` registrations, plus local helpers they close over. Conditional registrations: `retention_plan` only when `substrate.config.retentionPlan.enabled`, `events_stream_read` only when `substrate.config.eventStream.enabled`, and `events_outbox_status`/`events_outbox_reconcile` only when `substrate.config.eventOutbox.enabled`. Unconditional groups include ledger reads (`events_schemas`, `events_query`, `events_verify`, `events_dead_letter_list`); drills (`drill_status`, `drill_run`); graph reads (`graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`); graph writes and leases (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`); HTIL (`htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`); Actions work orders (`actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `capability_route`); corpus and conformance (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`); docs (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`); cross-repo and scope tools (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`). A `court_file` registration begins at the end; its handler is not in this excerpt. Local helpers include `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `conformanceFor`, and shared `closeWorkOrder`.

## Contracts

Handlers map a non-200 reply object to `{...json(body), isError: true}` where the callee returns a status, and map specifically typed errors (`TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, `LiveSessionBoundaryError`) to error replies while rethrowing other errors. Operator-only behaviour enforced here includes inline refusals for `events_outbox_reconcile`, `drill_run`, forced `graph_release`/`graph_complete`, `events_dead_letter_list`/`events_dead_letter_replay` via the constant `DEAD_LETTER_REFUSED`, and `docs_ingest`; other tools pass `isOperator` or `callerSurface` into the substrate call. Several handlers call a scope gate first (`scopedGraphRefusal`, `scopedWriteRefusal`, `scopedDocsRefusal`) and return its body as an error without calling further. Tools backed by `substrate.index` return a `text(...)` not-configured message when it is falsy rather than an error object. Feature-off replies enforced here include `graph_state_as_of` when `substrate.config.recallAsOf` is falsy, `htil_ask` with `route_to` when routing is off, and `htil_escalate`/`htil_sweep` when escalation is off. Input bounds are set in the Zod schemas, e.g. `events_query` limits, `kind_in`/`surface_in`/`repo_in` arrays of 1–12, and lease `ttl_seconds` between the named min/max constants. `graph_claim` refuses via `claimAttribution`, `bridgeBlock`, and `swarmSessionRefusal` before calling `substrate.claimNode`; node-scoped loop tools resolve a missing `graph_id` from the first transition's `graph_id` and return a `text(...)` no-transitions message when none exist.

## Connections

Handlers depend on the injected `substrate` object: its `config`, `index` (for `train()`, `contractRegistry()`, `corpus()`, `htilBus()`, `actionsQueue()`, `conformance()`), `dataplane`, and methods such as `queryEventsFor`, `getGraph`, `scopedGraphRefusal`, `scopedWriteRefusal`, `emit`, `listDeadLetters`, `replayDeadLetter`, `verifyGraph`, and `retentionPlanReply`. Loop tools depend on sibling helpers passed through `loopDeps` (`projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`) and call `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `graphTrace`, `graphNodeTrace`, and `replayGraphUniform` with results from `loopTransitionsFor`/`loopRowsFor`. Docs search routes through `searchThroughRag` and `ingestThroughRag` using `substrate.config.ragMachine`. `htil_sweep` optionally runs under `substrate.dataplane.serverContext().lock(HTIL_SWEEP_LOCK, ...)` when the operations dataplane is present.

## Review notes

Check that every new write tool adds the matching scope gate before any substrate or index call, and that operator checks happen before side effects, not after. Check that status-bearing callees keep the 200-vs-error mapping and that text not-configured replies are not silently changed to errors. Check conditional schema fields tied to `substrate.dataplane === null`, the `callerSurface ?? "claude-code"` and `callerSurface ?? "unattributed"` fallbacks, and places where identity is derived from the caller rather than arguments (`memoryToolWriter`, `surfaceClaimRefusal`). Check cap behaviour at `MAX_QUERY_LIMIT`, unknown-graph and unknown-node text replies in the loop tools, and that caught error types stay narrow with other errors rethrown.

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
