<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/49)","sourcesHash":"26efde5580fd0535003912e7d7dc15a54f5c5f2b29395ca6210ece8509c8bdaa","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools on `server`, mostly as thin handlers that validate gates locally and delegate to `substrate`.

## Interface

No exports are shown in this excerpt; the interface is the `server.registerTool` registrations and their callbacks.

Feature-gated groups register only when the corresponding `substrate.config` value permits: `phase_entry`, `programme_member`/`programme_frontier`, `loop_dependency_declare`/`loop_dependencies` when `loopDependencies !== "off"`, `subgraph_publish`/`subgraph_list`/`subgraph_get`/`subgraph_instantiate`, `loop_budget_set`/`loop_budget`, `loop_replay`, `loop_health`/`loop_observatory`, `retention_plan`, `events_stream_read`, and `events_outbox_status`/`events_outbox_reconcile`. Ungated registrations shown include `failure_record`/`failure_preflight`/`failure_library`, `events_schemas`, `drill_status`/`drill_run`, `events_dead_letter_list`/`events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, loop-graph reads (`graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`), `train_citation`, `contract_registry`, HTIL tools (`htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`), Actions queue tools (`actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `capability_route`), corpus and conformance tools, core graph tools (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`), docs tools (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`), cross-repo tools, `repo_scope_status`, and `memory_scope_status`. The excerpt ends during `memory_scope_grant` registration, so its handler is not described here.

Internal helpers shown are `loopDeps`, `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `conformanceFor`, and `closeWorkOrder`.

## Contracts

Most delegated replies follow one pattern in code: `status === 200` returns `json(reply.body)`, otherwise the same JSON with `isError: true`. Several substrate calls receive `{ surface: callerSurface }` as their first argument.

Operator checks occur in handlers before delegation for `events_outbox_reconcile`, `drill_run`, both dead-letter tools, `docs_ingest`, and forced `graph_release`/`graph_complete`; `htil_sweep` returns an operator-required error when `!isOperator`. Dead-letter refusal returns `DEAD_LETTER_REFUSED` as plain JSON without `isError`. Index-backed tools return a plain `text(...)` message when `substrate.index` is absent rather than calling the index.

Scoped gates run before work in several handlers: `scopedGraphRefusal` for graph reads and lease tools, `scopedWriteRefusal` for writes including HTIL, Actions, conformance, `graph_register`, and `graph_bind`, and `scopedDocsRefusal` for `docs_search`. `graph_claim` derives attribution via `claimAttribution`, applies `bridgeBlock`, and applies `swarmSessionRefusal` for swarm surfaces before delegating. `graph_bind` converts only `InvalidBindError` to a refusal and rethrows other errors; HTIL, Actions, and conformance handlers similarly convert their named error types to error JSON and rethrow others.

Loop-graph reads fetch transitions or rows through `loopTransitionsFor`/`loopRowsFor`, which call `substrate.queryEventsFor` with ascending order, `MAX_QUERY_LIMIT`, and payloads included. `graph_node_history` and `graph_blocked_by` return text when no transitions exist and resolve the graph from the first transition when `graph_id` is omitted. `graph_state_as_of` refuses when `recallAsOf` is off, and returns `as-of-unavailable` when the ledger outcome carries an error or ingest times cannot be read for a timestamp cut.

## Connections

Handlers depend on `substrate` reply methods, `substrate.queryEventsFor`, `substrate.getGraph`, `substrate.scoped*Refusal`, `substrate.config`, `substrate.index` sub-APIs (`train`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `corpus`), `substrate.emit`, and index presence. Loop-graph answers call injected helpers including `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth`, `toFrontierGraph`, `toLoopGraph`, `transitionEventsFromLedger`, `stampedTransitions`, `assembleAsOf`, and query functions from loop-graph modules. Other named dependencies include `z` schemas, `json`/`text` response helpers, `ragMachine`, `memoryToolWriter`, `surfaceClaimRefusal`, `claimAttribution`, `bridgeBlock`, `isSwarmSurface`, and `swarmSessionRefusal`.

## Review notes

Check that config gates still wrap the intended registrations, especially groups whose reply helper is defined inside the gate. Verify every new handler preserves `callerSurface` propagation, places operator and scoped-refusal checks before delegating or emitting, and keeps non-200 replies marked `isError` where that pattern applies. Review any change to `loopTransitionsFor`, `loopRowsFor`, or `MAX_QUERY_LIMIT` for its effect on all loop-graph reads. For HTIL, Actions, and conformance, confirm named errors are converted while unexpected errors still propagate, and that caller-supplied identity fields remain overridden by `memoryToolWriter` or rejected by `surfaceClaimRefusal` where the code does so.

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
