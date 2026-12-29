<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/51)","sourcesHash":"9617634ea705f2a9db129c2305bdda62751ac57cf38ba9af9084de6c987957cf","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers MCP tools on a `server` object and adapts their calls to substrate operations.

## Interface

The visible code calls `server.registerTool` for work-order tools (`actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`); corpus and conformance tools (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`); graph and lease tools (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`); docs tools (`docs_search`, `docs_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`); live-session and steering tools (`docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, and conditionally `steering_queue`, `steering_acknowledge`, `steering_list` and nested steering-message and steering-phase tools); cross-repository tools (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`); scope and memory tools (`repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `memory_forget_plan`, `memory_forget_commit`); coordination and collaboration tools (`coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `coord_reap_leases`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`, `court_file`, `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `planning_section_write`, `planning_section_read`); artefact, skill, corpus-plane, FSM, crew, migration, worktree, registry, Railway, fabric, warehouse, planning, desktop, insight, context, and status tools (`artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `fsm_contract_publish`, `fsm_contract_status`, `crew_status`, `crew_declare`, `migration_health`, `skills_propose`, `skills_approve`, `skills_list`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`, `desktop_run`, `context_peek`, `next_action`, `mesh_describe`, `memory_space_describe`). It also calls `registerContextWindowTools`, conditionally calls `registerDataplaneTools`, and finally applies `confineTools` for `ANONYMOUS_SURFACE` and `confineGuestTools` for guest surfaces.

## Contracts

Several corpus, queue, and conformance handlers return a plain `text` result when `substrate.index` is absent; they do not set `isError` on that branch. Where handlers call `substrate.scopedWriteRefusal`, `substrate.scopedGraphRefusal`, or `substrate.scopedDocsRefusal`, a non-null refusal is returned as JSON with `isError: true` before the main substrate call. `ActionsQueueError` and `ConformanceError` are converted to `{error, message}` JSON with `isError: true`; other errors from those handlers are rethrown. `graph_bind` converts `InvalidBindError` through `refusal`; `docs_search` converts `LiveSessionBoundaryError` to its refusal with `isError: true`.

`conformance_submit` replaces caller-supplied `submitted_by` with `memoryToolWriter(callerSurface, undefined)` after checking `surfaceClaimRefusal`. `graph_register` selects the stored surface from `isOperator`, `args.surface`, and `callerSurface`. In `graph_release` and `graph_complete`, `force && !isOperator` returns `FORCE_REFUSED` before the lease gate. `docs_ingest` returns an operator-required JSON error when `isOperator` is false. Many newer handlers delegate to substrate methods returning `{status, body}` and map non-200 statuses to `isError: true`; `room_post` instead treats any status below 300 as success. `conformance_verdicts` reports `count` from the full array but serialises only `verdicts.slice(0, 50)`.

Registration is conditional in places: steering tools require `substrate.steering.enabled`, steering messaging and phases require their config flags, insight tools require `substrate.config.insights`, and dataplane tools require `substrate.dataplane !== null`. Guest and anonymous confinement calls are placed after the registrations shown.

## Connections

Handlers depend on `substrate` methods for graph storage, leases, docs, memory scopes, corpus, conformance, coordination, Railway, warehouse, planning, desktop, and status operations. They also use `substrate.index.corpus()`, `substrate.index.conformance()`, `substrate.index.contractRegistry()`, `substrate.config`, `substrate.dataplane`, `substrate.steering`, `substrate.railway`, `substrate.planning`, and `substrate.emit`. Local helpers and imported functions visible here include `json`, `text`, `refusal`, `actionsQueueFor`, `loopTransitionsFor`, `scanRollupInputs`, `boardCorpusRollups`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `formatDrift`, and `formatMigrationHealth`. Tool inputs use `z` schemas and constants such as `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, `GRAPH_ID_PATTERN`, and lease TTL bounds, whose definitions are not in this fragment.

## Review notes

Check that gates run before substrate mutations, especially scoped-write, scoped-graph, surface-claim, bridge, swarm-session, and operator checks. Check consistency of error representation: some missing-index branches return plain text, some return JSON, and the `FORCE_REFUSED` branch returns JSON without `isError`. Check defaulting that changes identity or selection, including `callerSurface ?? "claude-code"`, `callerSurface ?? "unattributed"`, and conformance defaults of `loop-contract` version `1`. Check status-mapping exceptions such as `room_post`. Check bounded output against reported counts, particularly `conformance_verdicts`. Check conditional registration and keep anonymous and guest confinement after all tool registration.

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
