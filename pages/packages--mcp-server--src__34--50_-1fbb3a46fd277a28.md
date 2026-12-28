<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/50)","sourcesHash":"45d863145132939fd8169e7ca334d85d001493ffaab3cc0e0f6dc2c1839aa3f0","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers MCP tools on `server` for work orders, corpus and conformance, graph leases, docs, coordination, and operator-gated substrate services, then returns `server`.

## Interface

No exports are shown in this portion; the visible interface is the `server.registerTool` registrations and the final `return server`.

Registered tools include `actions_work_order_complete`, `actions_work_order_fail`, and `actions_queue`; `corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `corpus_status`, and `corpus_ingest`; `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, and `conformance_corpus`; `graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, and `graph_fence`; `issue_get`, `docs_search`, `docs_ingest`, `docs_feedback`, `docs_lightrag_query`, and `docs_rag_state`; `cross_repo_fanout`, `cross_repo_status`, and `cross_repo_compensate`; `repo_scope_status`, `memory_scope_status`, and `memory_scope_grant`; and the grouped `memory_subscribe`, `session_shadow_*`, `presence_*`, `phase_find`, `court_*`, `blackboard_*`, `room_*`, `huddle_*`, `planning_*`, `artefact_*`, `skill_*`, `skills_*`, `worktree_list`, `session_registry`, `railway_*`, `fabric_*`, `warehouse_*`, `coord_*`, `migration_health`, `desktop_run`, and related handlers.

`insight_list` and `insight_run` are registered only when `substrate.config.insights` is truthy. Steering tools are registered only when `substrate.steering.enabled` is truthy, with nested checks for `steeringMessaging.enabled` and `steeringPhases.enabled`. At the end, `registerContextWindowTools` is called, then `confineGuestTools` is called when `isGuestSurface(callerSurface)` is true.

## Contracts

Several handlers return a plain text “not configured” result when `substrate.index` is absent, before delegating. Write paths commonly call `substrate.scopedWriteRefusal`, `substrate.scopedGraphRefusal`, or `substrate.scopedDocsRefusal` and return `{ ...json(gate.body), isError: true }` when the gate is non-null.

`closeWorkOrder` builds `actor` with `memoryToolWriter(callerSurface, undefined)`, defaults missing `result.urls` to `[]`, and includes `verdict` only when it is not `undefined`. It converts `ActionsQueueError` to an error result and rethrows other errors. The conformance handlers similarly convert `ConformanceError` and rethrow other errors.

`conformance_submit` applies the scoped-write gate, then `surfaceClaimRefusal(callerSurface, args.submitted_by)`, then overwrites `submitted_by` with `memoryToolWriter(callerSurface, undefined)`. `conformance_verdicts` slices the returned verdicts to the first 50. `corpus_similar` returns text when the corpus lookup returns null.

`graph_claim` checks attribution refusal, `bridgeBlock`, swarm-session refusal, and the scoped graph gate before calling `substrate.claimNode`. `graph_release` and `graph_complete` return the local `FORCE_REFUSED` object when `force` is true and `isOperator` is false, before the scoped graph gate. `docs_ingest` returns an operator-required error when `isOperator` is false.

Many other handlers delegate to a `substrate.*` method and translate a `{ status, body }` or `{ ok, body }` reply into `json(body)` on success or `{ ...json(body), isError: true }` otherwise. Some handlers return the delegated JSON result directly without that status translation in this file.

## Connections

This portion depends on `substrate` methods and properties including `substrate.index`, `substrate.emit`, `substrate.registerGraph`, `substrate.bindGraph`, `substrate.claimNode`, `substrate.heartbeatNode`, `substrate.releaseNode`, `substrate.completeNode`, `substrate.searchDocs`, `substrate.ingestDocs`, `substrate.crossRepoFanout`, `substrate.memoryScopeStatus`, and `substrate.railway`.

It also uses local or imported helpers visible in the portion: `actionsQueueFor`, `memoryToolWriter`, `surfaceClaimRefusal`, `claimAttribution`, `bridgeBlock`, `swarmSessionRefusal`, `scanRollupInputs`, `boardCorpusRollups`, `toLoopGraph`, `loopTransitionsFor`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `formatDrift`, `formatMigrationHealth`, `proposalBodySizeProblem`, `proposalFailure`, `approvalFailure`, `parseWorktreeListQuery`, `listInsights`, `runHostInsight`, `registerContextWindowTools`, and `confineGuestTools`.

Schemas use `z`, `surfaceSchema`, `ttlSchema`, `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, `GRAPH_ID_PATTERN`, `MIN_LEASE_TTL_SECONDS`, and `MAX_LEASE_TTL_SECONDS`.

## Review notes

Check that any new tool is registered before the final guest-confinement call if it must be covered by it. Check whether a new handler needs an explicit `substrate.index` absence branch, a scoped-write or scoped-graph gate, an operator check, or a specific domain-error conversion; the handlers in this portion do not all follow the same pattern.

Check identity-sensitive arguments: `closeWorkOrder` and `conformance_submit` derive actor or submitter identity from `callerSurface` in code, while other tools pass arguments through to `substrate` methods whose behaviour is not shown here. Check result shaping such as the 50-item slice in `conformance_verdicts`, the `urls: []` default, conditional `verdict` inclusion, and success/error status translation before changing shared helpers.

Check conditional registration paths separately for insights, steering, steering messaging, and steering phases, since those tools are absent when their conditions are false.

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
