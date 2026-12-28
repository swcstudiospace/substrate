<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/49)","sourcesHash":"525256abf1e937f5948e2b29bf77991574e3901c06d4661567d2904b913173e3","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large set of MCP tools that delegate to the injected `substrate` object and translate its replies into MCP results.

## Interface

No exports are shown in this excerpt; the interface is the tools registered on `server`, plus internal helpers `loopTransitionsFor`, `loopRowsFor`, `loopGraphFor`, `refusalReply`, `htilBusFor`, `actionsQueueFor`, `conformanceFor`, and `closeWorkOrder`.

Conditionally registered, gated by `substrate.config`: a failure-library tool whose name is cut off at the start of the excerpt; `phase_entry`; `programme_member` and `programme_frontier`; `loop_dependency_declare` and `loop_dependencies`; `subgraph_publish`, `subgraph_list`, `subgraph_get`, and `subgraph_instantiate`; `loop_budget_set` and `loop_budget`; `loop_replay`; `loop_health` and `loop_observatory`; `retention_plan`; `events_stream_read`; `events_outbox_status` and `events_outbox_reconcile`; `graph_state_as_of` is registered unconditionally but refuses at call time when `substrate.config.recallAsOf` is off; `htil_escalate` and `htil_sweep` similarly refuse when escalation config is off; `capability_route` delegates its disabled check to `substrate.capabilityRoute`.

Unconditionally registered: `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_queue`, `actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, and `memory_scope_grant`. A `memory_subscribe` registration begins at the end of the excerpt; its handler is not shown.

## Contracts

Most handlers either call a `substrate.*Reply` method with `{ surface: callerSurface }` and map a non-200 status to `{ ...json(reply.body), isError: true }`, or call a direct `substrate` method and wrap the result with `json(...)`, sometimes returning `text(...)` for a missing graph or unconfigured index.

Input bounds are declared with `zod` schemas on each tool, for example integer limits with explicit minima and maxima on pagination, budget, health-policy, and query parameters.

Several handlers check preconditions before delegating: operator status for `events_outbox_reconcile`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `docs_ingest`, forced `graph_release`/`graph_complete`, and `htil_sweep`; `substrate.scopedGraphRefusal`, `scopedWriteRefusal`, or `scopedDocsRefusal` results short-circuit `graph_get`, the loop-graph queries, write tools, and `docs_search`; a null `substrate.index` short-circuits the HTIL, actions-queue, corpus, conformance, and train tools. Non-operator dead-letter calls return the `DEAD_LETTER_REFUSED` body via `json(...)` without setting `isError`, and a forced release without operator status returns `FORCE_REFUSED` the same way, while several other refusals in this excerpt do set `isError: true`.

Typed errors from delegated calls are converted to error replies for `TrainError`, `HtilBusError`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, and `LiveSessionBoundaryError`; other thrown errors propagate. `graph_node_trace` returns a `text(...)` not-found reply only when the node is absent from the graph and the trace answer is empty with every layer absent.

## Connections

This code depends on `server.registerTool`, the `json` and `text` reply helpers, `zod`, `callerSurface`, `isOperator`, and the `substrate` object's config flags, reply methods, event/query methods, and optional `index` facades for train, contract registry, HTIL, actions queue, conformance, and corpus data. The loop-graph tools build a local `LoopGraphDeps` value from `projectLoopTransitions`, `loopFrontier`, `toFrontierGraph`, `loopGraphHealth`, and `toLoopGraph`, and fetch ledger rows through `substrate.queryEventsFor`. The `docs_search` handler also drives a `ragMachine` state object around the delegated search.

## Review notes

Check that any tool added or changed keeps its config gate, operator gate, and scope gate in the same position relative to the delegated call, since several handlers perform those checks before calling `substrate`. Check that non-200 and refusal paths set `isError` consistently with neighbouring tools. Check that new `zod` bounds match the delegated method's expected ranges, and that handlers which read through `loopTransitionsFor`, `loopRowsFor`, or `loopGraphFor` handle the `{ ok: false }` branch before using events, rows, or the graph.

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
