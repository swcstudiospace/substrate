<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/51)","sourcesHash":"6843f261e04bc78984d0cebfebcab6f57d752bef8a9f5dec8e690e5e9fa59dcc","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers the majority of the MCP tools on a server instance and wires each tool handler to substrate operations, applying caller-identity, gating, and error-mapping logic before delegating.

## Interface

No export statement is visible in this part; the fragment ends with `return server` after registrations. Tools are registered via `server.registerTool(name, {title, description, inputSchema, annotations}, handler)`, so they are invoked by MCP clients connected to that server, with `callerSurface`, `isOperator`, `bridgeSurfaces`, `liveCaller`, `context`, and `substrate` supplied from surrounding closure code not shown here.

Visible registrations cover: work orders (`actions_work_order_complete`, `actions_work_order_fail` sharing the local `closeWorkOrder` factory, `actions_queue`); corpus and conformance (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, plus the local `conformanceFor` factory); graph leasing (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`); docs and live sessions (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_lightrag_query`, `docs_rag_state`, `issue_get`); cross-repo and scope status (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`); presence, court, blackboard, rooms, and huddles (`presence_publish`, `presence_who`, `phase_find`, `court_file`, `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`); planning, artefacts, and skills (`planning_section_write`, `planning_section_read`, `artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `skills_propose`, `skills_approve`, `skills_list`); corpus and handoff (`corpus_status`, `corpus_ingest`, `docs_feedback`, `coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`); FSM, crew, forget, and operations (`fsm_contract_publish`, `fsm_contract_status`, `crew_status`, `crew_declare`, `memory_forget_plan`, `memory_forget_commit`, `migration_health`, `worktree_list`, `session_registry`, `coord_reap_leases`, `desktop_run`); and Railway, fabric, warehouse, and planning reads/writes (`railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`). Conditionally, when `substrate.steering.enabled`, steering tools are added (`steering_queue`, `steering_acknowledge`, `steering_list`, with nested conditions for `steering_message`/`steering_receipts`/`steering_mark_read` and phase variants); when `substrate.config.insights` is truthy, `insight_list` and `insight_run`; and when `substrate.dataplane !== null`, `registerDataplaneTools` is called. `registerContextWindowTools` is called unconditionally near the end. The fragment opens mid-registration of a capability-routing tool whose name is not visible.

## Contracts

Handlers that need the index first check `substrate.index` (or a factory result such as `actionsQueueFor`/`conformanceFor`) and return a plain `text(...)` message when it is absent, rather than an error object. Many write handlers call `substrate.scopedWriteRefusal`, `scopedGraphRefusal`, or `scopedDocsRefusal` first and return `{...json(body), isError: true}` when the gate returns non-null, before any substrate mutation. Actor identity is derived in this layer, not taken from arguments: `closeWorkOrder` and `conformance_submit` set the actor via `memoryToolWriter(callerSurface, undefined)`, `conformance_submit` additionally rejects a mismatched caller-supplied surface via `surfaceClaimRefusal`, `graph_claim` resolves identity via `claimAttribution` plus `bridgeBlock` and `swarmSessionRefusal`, and `coord_handoff` rejects a blocked bridge caller and builds `from` from `callerSurface ?? "claude-code"`. `graph_register` overwrites the requested surface with `callerSurface` for non-operators and honours it only for operators. `force` in `graph_release`/`graph_complete` returns the constant `FORCE_REFUSED` object when `!isOperator`. `docs_ingest` and `docs_feedback`-adjacent operator tools check `isOperator` locally; several other operator-labelled tools pass `isOperator` into the substrate call instead. Error mapping is selective: `ActionsQueueError` and `ConformanceError` become `{error: error.rule, message}` with `isError: true`, `InvalidBindError` in `graph_bind` becomes `refusal(...)`, `RailwayRequestError` is mapped in the local `railwayRead`/`railwayWrite` helpers, and other thrown errors are re-thrown. Reply-shape mapping varies by family: most substrate replies use `status === 200` ( `room_post` uses `status <​ 300`), corpus tools use `reply.ok`, and the local `railwayWrite` records an emitted event for applied/refused/unknown outcomes, swallowing event-write failures with `.catch(() => undefined)`. `conformance_verdicts` truncates to `slice(0, 50)` in this layer. `skills_propose` checks `proposalBodySizeProblem(request)` before calling the substrate.

## Connections

Everything delegates to the `substrate` object: its `index` (corpus, conformance, and contract-registry accessors), lease and graph methods (`claimNode`, `heartbeatNode`, `releaseNode`, `completeNode`, `registerGraph`, `bindGraph`, `findNode`, `getIssue`, `getGraph`), docs/RAG methods, cross-repo, scope, presence, court, blackboard, room, huddle, planning, artefact, skill, corpus, handoff, drift, warehouse, Railway (`substrate.railway.*`), and steering methods. Local helpers imported or defined elsewhere in the file but used here include `json`, `text`, `refusal`, `actionsQueueFor`, `loopTransitionsFor`, `loopDeps`, `toLoopGraph`, `scanRollupInputs`, `boardCorpusRollups`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `withLightragNotice`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `summarizeLags`, `formatDrift`, `formatMigrationHealth`, `parseWorktreeListQuery`, `proposalBodySizeProblem`, `proposalFailure`, `approvalFailure`, `listInsights`, `runHostInsight`, `contextWindowFor`, `registerContextWindowTools`, `registerDataplaneTools`, and `confineGuestTools`. Schemas use `z` plus shared constants such as `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, `GRAPH_ID_PATTERN`, lease TTL bounds, and several prebuilt input schemas (`DOCS_SEARCH_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `STEERING_QUEUE_INPUT`, and others). Some schema lines are shown as `[redacted]`, so their exact constraints cannot be described.

## Review notes

Check gate ordering and coverage per tool: some handlers gate before delegating (`graph_claim`, `docs_search`, `conformance_submit`), some pass `isOperator` down and let the substrate decide, and some visible read handlers (`graph_find`, `issue_get`, `migration_health`, `fsm_contract_status`) call the substrate with no local gate in this fragment. Check that every non-200/`!ok` reply path sets `isError` consistently, including the differing `status <​ 300` case in `room_post` and the `reply.ok` families. Verify conditional registration blocks still leave `confineGuestTools(server, ...)` as the final step for guest surfaces, as the code orders it, and that new tools added above that call are therefore covered. Verify identity derivation stays server-side when adding tools: no new handler should accept an actor, sender, or surface argument that overrides `callerSurface`. Check bounds applied only here, such as the verdict slice and any schema limits, against what the substrate also enforces, since duplication can drift. Confirm error classes caught locally still match what the delegated substrate methods actually throw, because uncaught errors propagate as SDK tool errors by design in several handlers.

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
