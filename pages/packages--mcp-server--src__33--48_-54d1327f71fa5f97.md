<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/48)","sourcesHash":"f8e5c47e52adfae62c49280c5b26b3243892165d696bb66b6765cf649c756188","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (33/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers a large group of MCP tools on `server`, mostly delegating each call to a method on `substrate` and converting its reply into the tool result.

## Interface

All entries are `server.registerTool(name, {title, description, inputSchema, annotations}, handler)` calls in `packages/mcp-server/src/mcp.ts`; handlers receive validated `args` and typically invoke `substrate.<​name>Reply({surface: callerSurface}, args)` or a related `substrate` method. The visible fragment begins mid-registration for a failure-preflight tool, then registers `failure_library`; conditionally, `phase_entry`; `programme_member` and `programme_frontier`; `loop_dependency_declare` and `loop_dependencies`; `subgraph_publish`, `subgraph_list`, `subgraph_get`, `subgraph_instantiate`; `loop_budget_set` and `loop_budget`; `loop_replay`; `loop_health` and `loop_observatory`; `retention_plan`; `events_stream_read`; `events_outbox_status` and `events_outbox_reconcile`; and unconditionally in this slice `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`. It then registers the loop-graph reads `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, plus `train_citation` and `contract_registry`; the HTIL tools `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`; the work-order tools `actions_work_order_open`, `actions_work_order_claim`, `actions_work_order_complete`, `actions_work_order_fail`, `actions_queue` and `capability_route`; the corpus and conformance tools `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`; the graph and lease tools `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find` and `issue_get`; the docs tools `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`; and `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status` and `memory_scope_grant`, whose input schema is cut off at the end of this part.

## Contracts

Registration is gated by `substrate.config` flags read at registration time: `phaseEntry`, `programmeGraph`, `loopDependencies !== "off"`, `subgraphLibrary`, `loopBudget`, `loopReplay`, `loopHealth.enabled`, `retentionPlan.enabled`, `eventStream.enabled` and `eventOutbox.enabled`; the corresponding tools do not exist on `server` when the flag is off. Input bounds are enforced by the `z` schemas, for example `failure_library` limit 1–100, `phase_entry` limit 1–20, `events_query` `kind_in`/`surface_in`/`repo_in` arrays of 1–12, and lease `ttl_seconds` between `MIN_LEASE_TTL_SECONDS` and `MAX_LEASE_TTL_SECONDS`. Most substrate-backed handlers map a non-200 reply to `{...json(reply.body), isError: true}` and a 200 reply to `json(reply.body)`. Operator-only handlers check `isOperator` before acting: `events_outbox_reconcile`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay` and `htil_sweep` return an `operator-required` error body, and `graph_release`/`graph_complete` return `FORCE_REFUSED` when `force` is set without operator status. Several handlers refuse before delegating: `graph_get` and the loop-graph reads call `substrate.scopedGraphRefusal` via `loopGraphFor`, write tools call `substrate.scopedWriteRefusal`, `graph_state_as_of` returns `as-of-disabled` when `substrate.config.recallAsOf` is off and `as-of-unavailable` when the ledger or ingest records cannot be read, and tools backed by `substrate.index` return a plain `text(...)` message when the index is absent. Named error types are converted to error replies — `TrainError`, `HtilBusError`, `ConformanceError`, `ActionsQueueError`, `InvalidBindError` — while other thrown errors propagate. `graph_claim` refuses via `claimAttribution`, `bridgeBlock` and `swarmSessionRefusal` before calling `substrate.claimNode`.

## Connections

Handlers depend on `substrate` for configuration, replies, index access (`substrate.index.corpus()`, `.contractRegistry()`, `.htilBus()`, `.actionsQueue()`, `.conformance()`, `.train()`), event emission (`substrate.emit`), scope gates (`scopedGraphRefusal`, `scopedWriteRefusal`, `scopedDocsRefusal`), and helpers such as `memoryToolWriter`, `surfaceClaimRefusal`, `capabilityClaimCheck` and `capabilityRoute`. The loop-graph section builds a local `loopDeps` from `projectLoopTransitions`, `loopFrontier`, `loopGraphHealth` and `toFrontierGraph`, fetches ledger rows through `substrate.queryEventsFor` capped at `MAX_QUERY_LIMIT`, and assembles answers with `graphFrontier`, `graphNodeHistory`, `graphBlockedBy`, `loopGraphHealthQuery`, `graphTrace`, `graphNodeTrace`, `replayGraphUniform` and `assembleAsOf`. Replies are shaped by the local `json` and `text` helpers and by per-group reply wrappers (`failureReply`, `entryReply`, `programmeReply`, `depReply`, `subgraphReply`, `budgetReply`, `healthReply`). `docs_search` additionally drives the shared `ragMachine` state machine.

## Review notes

When changing a tool here, check that its config gate, `z` bounds and `annotations` still match its handler, that non-200 and refusal paths still set `isError: true` rather than returning a success-shaped body, and that operator and scope checks (`isOperator`, `scopedGraphRefusal`, `scopedWriteRefusal`) still run before any `substrate` read or write. Check that handlers backed by `substrate.index` still handle its absence, that only the named error types are converted while others still throw, and that identity fields taken from `callerSurface` (for example `memoryToolWriter(callerSurface, undefined)` in HTIL, work-order and conformance handlers) are not replaced by caller-supplied arguments. For the loop-graph tools, check that `loopGraphFor` gating, the `MAX_QUERY_LIMIT` fetch and the not-found `text(...)` replies are preserved, since several handlers resolve the graph from the first returned transition when `graph_id` is omitted.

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
