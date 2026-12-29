<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/50)","sourcesHash":"b25811f886323c10bd9a4c4f2bc962306be98cf921559423f8636bedfe02f436","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` registers MCP tools on a server object and returns that server.

## Interface

The visible fragment begins mid-registration, so the enclosing function signature and the first tool's name are not shown. It registers tools via `server.registerTool(name, schema, handler)`, covering work orders (`actions_work_order_complete`, `actions_work_order_fail`, `actions_queue`), corpus and conformance (`corpus_graphs`, `corpus_similar`, `corpus_history`, `corpus_rollups`, `conformance_submit`, `conformance_evaluate`, `conformance_verdicts`, `conformance_corpus`), graph and lease operations (`graph_register`, `graph_bind`, `graph_claim`, `graph_heartbeat`, `graph_release`, `graph_complete`, `graph_find`, `graph_resume`, `graph_continuum`, `graph_fence`), docs and live sessions (`docs_search`, `docs_steering_session`, `steering_session_heartbeat`, `steering_session_close`, `docs_ingest`, `docs_lightrag_query`, `docs_rag_state`), cross-repo and scope status (`cross_repo_fanout`, `cross_repo_status`, `cross_repo_compensate`, `repo_scope_status`, `memory_scope_status`, `memory_scope_grant`, `memory_subscribe`), presence, court, blackboard, rooms, huddles, planning, artefacts, skill lending, corpus ingest, handoffs, drift and migration checks, skills, worktrees, session registry, Railway, fabric, warehouse, and planning reads. Conditional registrations appear for steering (`steering_queue`, `steering_acknowledge`, `steering_list`, plus messaging and phase variants), insights (`insight_list`, `insight_run`), context-window tools, and dataplane tools. Guest confinement is applied last when `isGuestSurface(callerSurface)` holds.

## Contracts

Many handlers check `substrate.index` first and return a plain `text(...)` message when it is absent. Write and lease handlers call `substrate.scopedWriteRefusal`, `scopedGraphRefusal`, or `scopedDocsRefusal` and return `{...json(body), isError: true}` on refusal. Domain errors `ActionsQueueError` and `ConformanceError` are converted to `isError` JSON; other exceptions are rethrown. `graph_bind` converts only `InvalidBindError` to `refusal(...)`. `closeWorkOrder` derives `actor` via `memoryToolWriter(callerSurface, undefined)`, defaults `result.urls` to `[]`, and omits `verdict` when undefined. `conformance_submit` overwrites `submitted_by` with `memoryToolWriter(...)` after `surfaceClaimRefusal`. `graph_register` uses the caller's surface unless `isOperator`. `graph_release` and `graph_complete` return `FORCE_REFUSED` when `force` is set without operator status. `docs_ingest` returns an operator-required error when `!isOperator`. Several substrate-delegating handlers map non-200 (or, for `room_post`, ≥300) reply status to `isError`; `conformance_verdicts` slices results to 50. `graph_claim` runs attribution, bridge, swarm-session, and lease-gate checks before calling `substrate.claimNode`.

## Connections

Handlers depend on the `substrate` object (`index`, `emit`, `config`, `dataplane`, `steering`, `planning`, `railway`, and many methods), on `callerSurface`, `isOperator`, `bridgeSurfaces`, and `liveCaller`/`liveOptions` from the unseen enclosing scope, and on helpers including `json`, `text`, `refusal`, `actionsQueueFor`, `memoryToolWriter`, `surfaceClaimRefusal`, `scanRollupInputs`, `boardCorpusRollups`, `loopTransitionsFor`, `toLoopGraph`, `claimAttribution`, `bridgeBlock`, `swarmSessionRefusal`, `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`, `gatherFabricFacts`, `buildFabricStatus`, `registerContextWindowTools`, `registerDataplaneTools`, and `confineGuestTools`. Schemas use `z` and shared constants such as `NODE_STATES`, `EDGE_KINDS`, `CORRELATION_ID_PATTERN`, and `GRAPH_ID_PATTERN`.

## Review notes

Check that every new write tool adds the appropriate scoped-refusal or operator gate in the handler itself, not only in `substrate`. Verify error mapping is consistent: some paths return `text(...)`, some `json(...)` without `isError`, and some rethrow. Confirm conditional registrations and the final guest-confinement call remain after all registrations. Check defaulting of `callerSurface` (`"claude-code"` or `"unattributed"` in different handlers) and explicit field mapping in list replies, since several handlers pass substrate results through directly while others project selected fields.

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
