<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/51)","sourcesHash":"9d2bf193ff37803558c529bdaac0f4dc6d3f7540f34114422f71b8d672f98569","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (35/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers the second half of the MCP tool surface on a `server` object and returns that server.

## Interface

No export declaration is visible in this part; the visible code calls `server.registerTool(name, schema, handler)` for work orders (`actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`), corpus and conformance (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`), graph and lease operations (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`), docs and live sessions (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_lightrag_query`, `docs_rag_state`), cross-repo operations (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`), scope and presence tools (`repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`), court, blackboard, room, huddle, planning, artefact, skill-lending, corpus-ingest, handoff, drift, migration, skills, worktree, session-registry, Railway, fabric, warehouse, planning-read, reap, desktop, and insight tools. Steering tools are registered only when `substrate.steering.enabled`, messaging and phase tools only under their nested config flags, insights only when `substrate.config.insights` is set, and dataplane tools only when `substrate.dataplane !== null`. `registerContextWindowTools(server, contextWindowFor(substrate.config), callerSurface)` is called unconditionally before those conditional blocks.

## Contracts

Handlers that need the index return a plain `text(...)` message when `substrate.index` is absent, before calling the queue, corpus, or conformance facades. Write paths call a gate first and return its body with `isError: true` when refused: `substrate.scopedWriteRefusal` for `graph_register`, `graph_bind`, `conformance_submit`, `conformance_evaluate`, and `coord_handoff`; `substrate.scopedGraphRefusal` for `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, and `coord_handoff_list`; `substrate.scopedDocsRefusal` for `docs_search` and `docs_lightrag_query`. Work-order closing derives `actor` from `memoryToolWriter(callerSurface, undefined)`, never from arguments, and looks up the existing order to scope the gate by its `repo`. Conformance submission overwrites `submitted_by` the same way and first applies `surfaceClaimRefusal(callerSurface, args.submitted_by)`. `graph_claim` applies `claimAttribution`, `bridgeBlock`, and `swarmSessionRefusal` before the lease gate. `graph_release` and `graph_complete` return the constant `FORCE_REFUSED` object when `force` is set and `isOperator` is false. `docs_ingest`, `cross_repo_compensate`-adjacent operator tools, and several status/grant tools check `isOperator` in the handler or pass it to the substrate method. Most substrate-reply tools map `reply.status === 200` to `json(reply.body)` and any other status to the same body with `isError: true`; `room_post` accepts any status below 300, and `corpus_status`, `corpus_ingest`, and `docs_feedback` branch on `reply.ok` instead. `ActionsQueueError`, `ConformanceError`, `RailwayRequestError`, and `LiveSessionBoundaryError` are converted to error replies carrying `error`/`message` or the refusal body; other thrown errors are rethrown. `graph_bind` converts only `InvalidBindError` to a `refusal(...)`. `conformance_verdicts` truncates its returned list to 50 entries while reporting the full `count`. At the end, when `isGuestSurface(callerSurface)` holds, `confineGuestTools(server, substrate, substrate.config.guests, callerSurface)` runs last.

## Connections

Handlers delegate to methods on `substrate`, including `substrate.index.corpus()`, `substrate.index.conformance(...)`, `substrate.index.contractRegistry()`, `substrate.registerGraph`, `substrate.claimNode` and sibling lease methods, `substrate.searchDocs`, `substrate.ingestDocs`, `substrate.crossRepoFanout` and siblings, `substrate.railway`, `substrate.warehouseStatus` and siblings, `substrate.planning`, and `substrate.steering`. Local helpers in this part include `closeWorkOrder`, `conformanceFor`, `railwayRead`, `railwayWrite`, `fabricRead`, and `huddleReply`. Other called functions visible here include `actionsQueueFor`, `loopTransitionsFor`, `scanRollupInputs`, `boardCorpusRollups`, `toLoopGraph`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `summarizeLags`, `queueSteering`, `acknowledgeSteeringWithState`, `listSteering`, `deliverableDirectives`, `contentionFor`, `formatDrift`, `formatMigrationHealth`, `parseWorktreeListQuery`, `listInsights`, and `runHostInsight`. `railwayWrite` also calls `substrate.emit(...)` and swallows failures of that emit with `.catch(() => undefined)`.

## Review notes

Check that any new write tool adds its gate before the substrate call and preserves the caller-derived identity pattern rather than accepting an actor or surface from arguments. Check that a new tool keeps the correct success test — most use status 200, `room_post` uses below 300, and the corpus/feedback tools use `ok` — and that domain errors are mapped to `isError` replies while unexpected errors still propagate. Check conditional registrations against their config flags, and keep the guest-confinement call after every registration so newly added tools are covered. Check index-absent branches return the text message before any facade is dereferenced, and check any change to `railwayWrite` keeps the event payload free of the request body and keeps emit failures from changing the tool reply.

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
