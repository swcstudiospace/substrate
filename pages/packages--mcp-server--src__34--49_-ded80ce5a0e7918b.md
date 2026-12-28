<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/49)","sourcesHash":"c5f7303db52b9ff0a8d5c4c258f2c16990683cc0d920db26e67bc91bd1f26c2d","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts"]} -->
# packages/mcp-server/src (34/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice registers the later MCP tools in `packages/mcp-server/src/mcp.ts` and provides memory-bank topology, memory classification, quarantine classification, contradiction detection, and a digest test fixture.

## Interface

`packages/mcp-server/src/mcp.ts` (part 3 of 3 only) calls `server.registerTool` for `memory_subscribe`, `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`, `court_file`, `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `planning_section_write`, `planning_section_read`, `artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`, `coord_handoff`, `coord_handoff_verify`, `graph_resume`, `graph_continuum`, `fsm_contract_publish`, `fsm_contract_status`, `crew_status`, `crew_declare`, `graph_fence`, `memory_forget_plan`, `memory_forget_commit`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `migration_health`, `skills_propose`, `skills_approve`, `skills_list`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`, `railway_scale`, `railway_deploy`, `coord_reap_leases`, and `desktop_run`. It begins mid-registration for a handler calling `substrate.memoryScopeGrant`; that tool's name is not visible. Steering tools are registered only when `substrate.steering.enabled`, with nested conditions for messaging and phase steering; `insight_list` and `insight_run` only when `substrate.config.insights` is truthy.

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, bank/edge/policy types, and limits including `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, and `MAX_EDGES_PER_BANK`. `packages/mcp-server/src/memory-class.ts` exports `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `passesLuhn` and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry(over)`, which spreads overrides over that fixture. No external callers of the memory helper functions are shown in the given source.

## Contracts

Most `mcp.ts` handlers delegate to `substrate` and return `json(reply.body)` on status `200`, otherwise the same JSON with `isError: true`; corpus and some other handlers test `reply.ok` instead. `coord_handoff` first checks `bridgeBlock` and `substrate.scopedWriteRefusal`, and returns an error object without calling `substrate.handoff` when v2 fields are supplied while `substrate.config.handoffV2` is off. `docs_lightrag_query` returns a scoped refusal before caching or querying, replays `getCachedRagResult`, handles breaker admission/probe settlement, breaks retries on `LIGHTRAG_CIRCUIT_OPEN` or timeout, caches degraded results, and does not cache partial LightRAG results. `skills_propose`, `skills_approve`, and `skills_list` convert only recognised thrown failures via `proposalFailure`/`approvalFailure`; other causes are rethrown. Guest confinement runs last: if `isGuestSurface(callerSurface)`, `confineGuestTools(server, substrate, substrate.config.guests, callerSurface)` is called before returning `server`.

In `memory-banks.ts`, `linkBanks` refuses when topology is off, the writer is a guest or holds no write grant, either bank name is invalid, both names are equal, weight is outside 0–1 including NaN, a reader is not `*` or a known non-guest surface, readers exceed 64, a repo bank's repo is not granted, the store is null, the caller does not own `from_bank`, or a non-owner tries to set `to_bank` readers/mission. A false store write becomes `edge-limit`. `listTopology` pages banks until limits are met and sets `truncated` when banks or edges exceed 500/2000. `selectNeighbours` returns none for guests, unknown surfaces, or null callers, filters by readers and optional repo grant, sorts by descending weight then names, dedupes targets, and caps at four.

`memory-class.ts` maps kind `decision` to `decision`, `warning` to `gotcha`, otherwise `fact`; text matching checks decision, then preference, then gotcha, but entries whose kind is `decision` or `warning` keep the kind-derived class. `memory-classify.ts` checks secret first via `redact(text) !== text` with `reviewable: false`, then email, phone, SSN, Luhn-checked card, and IBAN as reviewable `pii`, then speculative wording only for kinds `decision` and `fact`. `memory-contradiction.ts` keys rows by scope, kind, and normalised subject, returns null key for missing/empty subject, dedupes repeated ids, treats the newest row by parsed `created` then id as winner, and creates one pair per older row with different normalised text. `runContradictionPass` reads no rows when off, only logs counts when shadow, and in enforce counts invalid writer spaces or failed revises as pending.

## Connections

`mcp.ts` depends on `substrate` methods and config, `server.registerTool`, Zod schemas, `json`/`text` response helpers, `callerSurface`, `isOperator`, `surfaceSchema`, and helpers including `ragMachine`, `getCachedRagResult`, `setCachedRagResult`, `hindsightRagFallback`, `lightragReply`, `gatherFabricFacts`, fabric builders, steering functions, and Railway error/gate types. `memory-banks.ts` imports grants from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `memory-class.ts` imports plane-mode parsing; `memory-classify.ts` imports `redact` and memory types; `memory-contradiction.ts` imports Anda port helpers and `MemoryEntry`.

## Review notes

Check any change to status/`ok` handling and `isError` propagation per tool, conditional registration order, and the final guest-confinement call. In `memory-banks.ts`, re-check ownership derivation from bank name, existing row, fan-out membership, and operator status, plus pagination termination in `listTopology`. In classification files, preserve check ordering and regex precedence, since earlier matches mask later ones. In contradiction code, keep `normalizeAssertion`, key construction, winner ordering, and idempotency-key construction aligned with the revise call.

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
- `packages/mcp-server/src/memory-banks.ts`
- `packages/mcp-server/src/memory-class.ts`
- `packages/mcp-server/src/memory-classify.ts`
- `packages/mcp-server/src/memory-contradiction.ts`
- `packages/mcp-server/src/memory-digest.test-support.ts`
