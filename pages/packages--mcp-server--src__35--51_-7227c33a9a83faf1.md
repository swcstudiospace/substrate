<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/51)","sourcesHash":"8f8330ffd06cba83da7f6524e3ddbce34555e725ee35411f9466cd7ab7c930c6","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers the second half of the MCP tool surface on a server instance and returns that server.

## Interface

The code calls `server.registerTool` for work-order closure and queue reads (`actions_work_order_complete`, `actions_work_order_fail` via a shared `closeWorkOrder` handler, `actions_queue`); corpus and conformance tools (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`); graph and lease tools (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`); `issue_get`; docs and live-session tools (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`); cross-repo and scope tools (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`); session-shadow, presence, phase, court, blackboard, room, huddle, planning-section, artefact, skill-lending, corpus-manifest, handoff, FSM-contract, crew, memory-forget, drift, migration, skills-registry, worktree, session-registry, Railway, fabric, warehouse, planning, steering, desktop, context, and misc tools (`session_shadow_*`, `presence_*`, `phase_find`, `court_*`, `blackboard_*`, `room_*`, `huddle_*`, `planning_section_*`, `artefact_*`, `skill_lend_*`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `coord_handoff*`, `coord_drift_scan`, `migration_health`, `skills_*`, `worktree_list`, `session_registry`, `railway_*`, `fabric_*`, `warehouse_*`, `planning_*`, `steering_*`, `coord_reap_leases`, `desktop_run`, `context_peek`, `next_action`, `mesh_describe`). Some tools are conditional: insight tools only when `substrate.config.insights` is truthy, steering tools only when `substrate.steering.enabled`, F11/F24 subsets under their config flags, and dataplane tools only when `substrate.dataplane !== null` via `registerDataplaneTools`. It also calls `registerContextWindowTools` unconditionally in this range. The fragment ends with `return server;`.

## Contracts

Handlers derive caller identity from `callerSurface`, `memoryToolWriter`, `claimAttribution`, and `isOperator` rather than from tool arguments where shown: work-order close builds `actor` via `memoryToolWriter(callerSurface, undefined)`, `conformance_submit` rewrites `submitted_by` the same way and returns `refusal(...)` when `surfaceClaimRefusal` rejects a named surface, and `coord_handoff` sets `from.surface` from `callerSurface ?? "claude-code"`. Several writes first await a gate and return its body with `isError: true` on refusal: `scopedWriteRefusal` (e.g. `graph_register`, `graph_bind`, `conformance_submit`, `conformance_evaluate`, `coord_handoff`), `scopedGraphRefusal` (lease and handoff-list tools), `scopedDocsRefusal` (`docs_search`, `docs_lightrag_query`), and `scopedWriteRefusal` for `docs_search`'s docs gate variant. `graph_claim` refuses on `claimAttribution` failure, on `bridgeBlock(...)`, and on `swarmSessionRefusal(...)` before calling `substrate.claimNode`. `graph_release` and `graph_complete` return the constant `FORCE_REFUSED` when `force && !isOperator`. `docs_ingest` and `graph_register`'s surface selection also branch on `isOperator`; many substrate-backed tools pass `isOperator` through and map non-200/non-ok replies to `{ ...json(body), isError: true }`. Index-dependent tools return a plain `text(...)` message when `substrate.index` is absent or the derived queue/conformance handle is falsy. Typed errors are converted where caught: `ActionsQueueError` and `ConformanceError` become `{ error: error.rule, message: error.message }` with `isError: true`, `InvalidBindError` becomes `refusal(cause.message)`, `LiveSessionBoundaryError` returns its `refusal`, and `RailwayRequestError` becomes `{ error: cause.kind, message: cause.message }`; other errors are rethrown. `graph_claim`'s input schema conditionally adds `plan_host`/`plan_fence` only when `substrate.dataplane !== null`, and `session_shadow_grant` similarly adds fields. At the end, `confineTools(server, ANONYMOUS_STEERING_TOOLS)` runs when `callerSurface === ANONYMOUS_SURFACE` and `confineGuestTools(...)` runs when `isGuestSurface(callerSurface)`, after all registrations above.

## Connections

Handlers depend on the `substrate` object: `substrate.index` (with `.corpus()`, `.conformance({...})`, `.contractRegistry().corpus(...)`), `substrate.emit`, `substrate.registerGraph`, `substrate.bindGraph`, `substrate.claimNode`/`heartbeatNode`/`releaseNode`/`completeNode`, `substrate.findNode`, `substrate.getIssue`, `substrate.searchDocs`, live-session methods, `substrate.ingestDocs`, cross-repo/memory-scope/session-shadow/presence/phase/court/blackboard/room/huddle/planning/artefact/skill/corpus/handoff/crew/forget/drift/migration/skills/worktree/session-registry methods, `substrate.railway.*`, `substrate.fabricSources`, `substrate.warehouse*`, `substrate.planning.*`, `substrate.steering*`, `substrate.runDesktop`, `substrate.contextPeek`, `substrate.nextAction`, and config fields such as `substrate.config.ragMachine`, `docsBackend`, `handoffV2`, `deltaRooms.operators`, `consumers`, and `guests`. It also uses local helpers and imports visible in the fragment: `actionsQueueFor`, `memoryToolWriter`, `surfaceClaimRefusal`, `loopTransitionsFor`, `scanRollupInputs`, `boardCorpusRollups`, `toLoopGraph`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `withLightragNotice`, `ragMachine`, `liveReply`/`liveCaller`/`liveOptions`, `bridgeBlock`, `isSwarmSurface`, `swarmSessionRefusal`, `isGuestSurface`, `proposalBodySizeProblem`, `proposalFailure`, `approvalFailure`, `parseWorktreeListQuery`, `formatDrift`, `formatMigrationHealth`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `summarizeLags`, queue/steering helpers (`queueSteering`, `acknowledgeSteeringWithState`, `listSteering`, `deliverableDirectives`, `contentionFor`, `steeringFailed`), `listInsights`, `runHostInsight`, `contextWindowFor`, `DATA_PRODUCTS`, `confineTools`, `confineGuestTools`, plus `z`, error classes, and constants such as `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, `GRAPH_ID_PATTERN`, `MIN/MAX_LEASE_TTL_SECONDS`, `ANONYMOUS_SURFACE`, and `HUDDLE_*` limits.

## Review notes

Check any new `registerTool` is placed before the final `confineTools`/`confineGuestTools` calls, since those run last in this fragment. Check each write handler actually awaits its gate (`scopedWriteRefusal`, `scopedGraphRefusal`, `scopedDocsRefusal`) and returns before calling `substrate`, and that operator-only paths check `isOperator` in the handler or pass it through rather than relying on schema text. Check caller-supplied identity fields are overwritten or refused (`submitted_by`, `surface`, handoff `from`) and that lease handlers preserve the `callerSurface` argument to substrate calls. Check error mapping: domain errors converted to `isError` replies, unknown errors rethrown, and non-200 substrate replies not returned as success. Check conditional registrations and conditional schema fields against the config flags they read, and check index-absent branches return the text message instead of calling into a null index.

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
