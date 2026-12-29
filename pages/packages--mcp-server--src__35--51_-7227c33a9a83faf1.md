<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/51)","sourcesHash":"b3ffb3874b18e3143e8fc6d6ef52ed299b59d86f53c631ac5bf8a6ab32d11f81","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers the later portion of the MCP tool surface on `server` and returns `server` after caller-based confinement is applied.

## Interface

No exports are shown in this part; the visible interface is the set of `server.registerTool` calls and their handlers.

Work orders and conformance: `actions_work_order_complete` and `actions_work_order_fail` share `closeWorkOrder`; `actions_queue`, `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, and `conformance_corpus`.

Graph and coordination: `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `issue_get`, `graph_resume`, `graph_continuum`, `graph_fence`, `coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `coord_reap_leases`, `migration_health`, `crew_status`, and `crew_declare`.

Docs, memory, and governance: `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `memory_forget_plan`, `memory_forget_commit`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `court_file`, `court_rule`, `court_cases`, `phase_find`, `planning_section_write`, `planning_section_read`, `artefact_put`, `artefact_get`, and `artefact_list`.

Cross-cutting and operator surfaces: `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `skills_propose`, `skills_approve`, `skills_list`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`, `desktop_run`, `fsm_contract_publish`, and `fsm_contract_status`. Conditional blocks add steering tools, `insight_list`/`insight_run`, context-window tools, and dataplane tools.

## Contracts

Many index-backed handlers first check `substrate.index` and return a plain `text(...)` response when it is absent. Several write handlers call `substrate.scopedWriteRefusal`, `substrate.scopedGraphRefusal`, or `substrate.scopedDocsRefusal` before delegating, returning the gate body with `isError: true` when non-null.

Identity is constructed in handlers rather than taken directly from tool arguments in `closeWorkOrder`, `conformance_submit`, `graph_register`, and `coord_handoff`. `graph_release` and `graph_complete` return `FORCE_REFUSED` when `force` is set and `isOperator` is false.

Error handling is selective: `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, `LiveSessionBoundaryError`, and `RailwayRequestError` are converted to tool errors in specific handlers; unrecognised errors are rethrown. Many substrate replies map non-`200` status to `isError: true`, while `room_post` accepts status `<​ 300` and a few corpus/docs handlers branch on `reply.ok`.

## Connections

Handlers depend mainly on `substrate` methods and properties including `substrate.index`, `substrate.emit`, `substrate.config`, `substrate.railway`, `substrate.planning`, `substrate.steering`, and numerous domain operations. They also use helpers visible in this part such as `json`, `text`, `refusal`, `actionsQueueFor`, `memoryToolWriter`, `surfaceClaimRefusal`, `claimAttribution`, `bridgeBlock`, `swarmSessionRefusal`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `scanRollupInputs`, `boardCorpusRollups`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, and `buildFabricCompliance`.

## Review notes

Check that new tools are registered before the final `confineTools` and `confineGuestTools` calls. Verify gate placement before any mutating substrate call, especially for scoped writes, graph leases, operator-only paths, and force paths. Preserve each handler’s distinct reply mapping, index-absent behaviour, selective error conversion, conditional registration conditions, and any handler-side truncation or defaults such as the conformance verdict slice and corpus defaults.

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
