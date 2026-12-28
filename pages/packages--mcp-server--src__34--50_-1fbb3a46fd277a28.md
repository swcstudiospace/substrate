<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/50)","sourcesHash":"d8de9a0eabad7ad4e5b5a34a237ccc22fe36f4dd30c5f9135603ecb3d44eab8f","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers the later portion of the MCP tool surface on a `server` object and returns that server.

## Interface

Tools are registered via `server.registerTool(name, schema, handler)` in this excerpt:

- Work orders: `actions_work_order_complete`, `actions_work_order_fail` (both via the shared `closeWorkOrder` factory), `actions_queue`.
- Corpus and conformance: `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`, `corpus_status`, `corpus_ingest`.
- Graph and leases: `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`, `crew_status`, `crew_declare`, `fsm_contract_publish`, `fsm_contract_status`.
- Docs and RAG: `issue_get`, `docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`.
- Cross-repo and scopes: `cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`.
- Coordination: `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`, `court_file`, `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `coord_reap_leases`.
- Rooms and planning: `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `planning_section_write`, `planning_section_read`, `planning_status`, `planning_sessions`.
- Artefacts and skills: `artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `skills_propose`, `skills_approve`, `skills_list`.
- Operations: `migration_health`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `desktop_run`.
- Conditionally registered: `steering_queue`, `steering_acknowledge`, `steering_list` when `substrate.steering.enabled`; `steering_message`, `steering_receipts`, `steering_mark_read` when `substrate.config.steeringMessaging.enabled`; `steering_phase_queue`, `steering_phase_seam`, `steering_phase_list`, `steering_phase_cancel` when `substrate.config.steeringPhases.enabled`; `insight_list`, `insight_run` when `substrate.config.insights` is truthy.

Handlers receive Zod-validated arguments; most return `json(...)` or `text(...)`, with `{ ...json(body), isError: true }` for error replies.

## Contracts

- Several handlers check `substrate.index` first and return a plain `text(...)` notice when it is absent: work-order tools, `corpus_*` reads, and `conformance_*` tools.
- Write and lease tools call a substrate refusal gate before delegating and return its body with `isError: true` when non-null: `scopedWriteRefusal` (`closeWorkOrder`, `conformance_submit`, `conformance_evaluate`, `graph_register`, `graph_bind`, `coord_handoff`), `scopedGraphRefusal` (`graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `coord_handoff_list`), and `scopedDocsRefusal` (`docs_search`, `docs_lightrag_query`).
- In `closeWorkOrder` and `conformance_submit`, identity fields are overwritten server-side: `actor`/`submitted_by` are set from `memoryToolWriter(callerSurface, undefined)`, not from caller arguments, ignoring any supplied value except where `surfaceClaimRefusal` rejects it in `conformance_submit`.
- `graph_release` and `graph_complete` return the constant `FORCE_REFUSED` object when `force` is true and `isOperator` is false, before any gate or substrate call.
- `graph_claim` runs `claimAttribution`, then `bridgeBlock`, then `swarmSessionRefusal` for swarm surfaces, each short-circuiting with `refusal(...)` before the lease gate.
- `docs_ingest` returns an `isError` refusal when `!isOperator` and does not call ingest in that path.
- Typed errors are converted to tool errors; others are rethrown: `ActionsQueueError` and `ConformanceError` (returning `{ error: error.rule, message: error.message }`), `InvalidBindError` in `graph_bind`, `LiveSessionBoundaryError` in `docs_search`, `RailwayRequestError` in the `railwayRead`/`railwayWrite` helpers.
- Many facade-style handlers delegate to a substrate method returning `{ status, body }` or `{ ok, body }` and map non-200/non-ok to `isError: true` (for example `cross_repo_*`, `presence_*`, `court_*`, `blackboard_*`, `room_*`, `artefact_*`, `huddle*` via `huddleReply`).
- `conformance_verdicts` truncates its returned list with `verdicts.slice(0, 50)` while reporting `count: verdicts.length`.
- Defaults applied in handlers: `callerSurface ?? "claude-code"` (queue, conformance, handoff sender), `callerSurface ?? "unattributed"` in `corpus_rollups` graph fetch, `corpus_contract_id ?? "loop-contract"` with `corpus_version ?? 1`, `contract_id ?? "loop-contract"` with `corpus_version ?? 1`, `urls ?? []` in work-order results.
- `railwayWrite` generates an event via `substrate.emit(...).catch(() => undefined)`, so emit failure does not change the reply; an `outcome` bearing no `applied` flag is reported as `applied: false, outcome: "unknown"`.
- `huddle_status` chooses its `annotations` based on whether `peopleNote` is empty, and `roomGraph`, `peopleNote`, and `wakeNote` are computed from `callerSurface` and `substrate.config.deltaRooms.operators` at registration time.
- At the end, if `isGuestSurface(callerSurface)`, `confineGuestTools(server, substrate, substrate.config.guests, callerSurface)` is called after all registrations above, then `server` is returned.

## Connections

- `substrate` methods dominate: index accessors (`index.corpus()`, `index.conformance(...)`, `index.contractRegistry()`), graph/lease methods (`registerGraph`, `bindGraph`, `claimNode`, `heartbeatNode`, `releaseNode`, `completeNode`, `findNode`, `getIssue`, `getGraph`, `handoffsForGraph`), docs methods (`searchDocs`, `ingestDocs`, `updateLiveSession`, `heartbeatLiveSession`, `closeLiveSession`), and the many `{ status, body }` facades (`crossRepoFanout`, `presencePublish`, `courtFile`, `roomOpen`, `huddleOpen`, `planningSectionWrite`, `artefactPut`, `skillBorrow`, `corpusStatus`, `graphResume`, `crewStatus`, `memoryForgetPlan`, `steeringMessage`, and similar).
- Module-level helpers and values referenced: `actionsQueueFor`, `memoryToolWriter`, `surfaceClaimRefusal`, `ActionsQueueError`, `ConformanceError`, `InvalidBindError`, `LiveSessionBoundaryError`, `RailwayRequestError`, `claimAttribution`, `bridgeBlock`, `isSwarmSurface`, `swarmSessionRefusal`, `isGuestSurface`, `isOperator` (in scope), `callerSurface`, `bridgeSurfaces`, `liveCaller`, `liveOptions`, `liveReply`, `loopTransitionsFor`, `loopDeps`, `scanRollupInputs`, `boardCorpusRollups`, `toLoopGraph`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `withLightragNotice`, `ragMachine`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `summarizeLags`, `formatDrift`, `formatMigrationHealth`, `proposalBodySizeProblem`, `proposalFailure`, `approvalFailure`, `parseWorktreeListQuery`, `listInsights`, `runHostInsight`, `queueSteering`, `acknowledgeSteeringWithState`, `listSteering`, `steeringFailed`, `approvalRefValid`, `confineGuestTools`, `substrate.railway.*`, `substrate.planning.*`, `substrate.steering`, `substrate.config.*`, and schemas/constants such as `surfaceSchema`, `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, `GRAPH_ID_PATTERN`, `MIN_LEASE_TTL_SECONDS`, `MAX_LEASE_TTL_SECONDS`, `DOCS_SEARCH_INPUT`, `LIVE_SESSION_UPDATE_INPUT`, `LIVE_SESSION_TARGET_INPUT`, `STEERING_QUEUE_INPUT`, `STEERING_ACKNOWLEDGE_INPUT`, `STEERING_LIST_INPUT`, `SESSION_ID_RE`, `SESSION_BINDING_INPUT`, `FEEDBACK_VERDICTS`, `CORPUS_PROTOCOL`, `WORKTREE_LIST_STATES`, `DEFAULT_IDLE_SECONDS`, `HUDDLE_MINUTES_MAX`, `HUDDLE_GUEST_MINUTES_MAX`, `DesktopRunInput`.

## Review notes

- Check that any new `registerTool` added above the final block remains reachable by the guest-confinement call, and that the confinement call stays last.
- When adding a tool backed by `substrate.index`, follow the existing pattern for the missing-index branch and for whether the handler also needs a scoped refusal gate.
- Verify error mapping: new substrate errors should either be translated to `isError` replies consistent with neighbouring tools or deliberately rethrown.
- Watch identity handling: arguments that name a surface, actor, or submitter must not bypass `memoryToolWriter`, `surfaceClaimRefusal`, `claimAttribution`, or the `callerSurface` fallbacks.
- Operator-gated tools differ in mechanism (`isOperator` argument passed to substrate, early `FORCE_REFUSED`, or inline `!isOperator` check); keep the chosen mechanism consistent with the substrate method being called.
- Conditional registrations (`steering`, `steeringMessaging`, `steeringPhases`, `insights`) capture `substrate.config` and `callerSurface`-derived values at registration time, so changes to those conditions affect the tool list for the lifetime of the returned server.
- For `{ status, body }` facades, preserve the `status === 200 ? json(body) : { ...json(body), isError: true }` mapping (and the `reply.ok` variant for corpus tools) rather than returning bodies unconditionally.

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
