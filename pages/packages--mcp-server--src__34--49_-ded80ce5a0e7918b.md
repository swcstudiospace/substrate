<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/49)","sourcesHash":"e70b7a562b4f763d9e29e3065a94b80255cf8d29d505145b9af9ec6e91cd23b4","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts"]} -->
# packages/mcp-server/src (34/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers a large set of MCP tools in `packages/mcp-server/src/mcp.ts` and provides memory-bank topology, memory classification, quarantine classification, contradiction detection, and a digest test fixture.

## Interface

In the seen fragment of `packages/mcp-server/src/mcp.ts`, `server.registerTool` registers tools including `session_shadow_grant`, `session_shadow_read`, `presence_publish`, `presence_who`, `phase_find`, `court_file`, `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `planning_section_write`, `planning_section_read`, `artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`, `coord_handoff`, `coord_handoff_verify`, `graph_resume`, `graph_continuum`, `fsm_contract_publish`, `fsm_contract_status`, `crew_status`, `crew_declare`, `graph_fence`, `memory_forget_plan`, `memory_forget_commit`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `migration_health`, `skills_propose`, `skills_approve`, `skills_list`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`, `railway_scale`, `railway_deploy`, `coord_reap_leases`, and `desktop_run`. A truncated preceding handler calls `substrate.memorySubscribe`. Most handlers forward `callerSurface`, and some also forward `isOperator`, to a `substrate.*` method.

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, related types, and limits such as `MAX_NEIGHBOUR_BANKS` and `MAX_EDGES_PER_BANK`. `packages/mcp-server/src/memory-class.ts` exports `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `passesLuhn` and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`.

## Contracts

Most `packages/mcp-server/src/mcp.ts` handlers return `json(reply.body)` when `reply.status === 200`, otherwise the same body with `isError: true`; the corpus handlers instead branch on `reply.ok`. `docs_lightrag_query` checks `substrate.scopedDocsRefusal`, consults the RAG cache, uses `ragMachine.admitQuery`, retries `substrate.lightragQuery`, and falls back through `hindsightRagFallback`. `coord_handoff` returns early on `bridgeBlock` or a scoped-write refusal, and rejects v2 fields when `substrate.config.handoffV2` is off. Steering tools are registered only when `substrate.steering.enabled` is true, with nested checks for messaging and phase configuration; insight tools only when `substrate.config.insights` is truthy. Guest confinement runs last through `confineGuestTools` when `isGuestSurface(callerSurface)` is true.

In `packages/mcp-server/src/memory-banks.ts`, `linkBanks` rejects off mode, guest or ungranted writers, malformed bank names, self-links, weights outside `0..1` including `NaN`, unknown or guest readers, more than 64 readers, ungranted repo banks, a null store, and non-owner writes; it returns `edge-limit` when `writeMemoryBankLink` returns `false`. `selectNeighbours` returns no neighbours for guests, unknown surfaces, or unauthenticated callers, filters by base bank, readers, operator-only fan-out banks, and repository grant, sorts by descending weight then bank names, de-duplicates targets, and caps results at four.

In `packages/mcp-server/src/memory-class.ts`, kinds `decision` and `warning` override text classification; otherwise text classification in decision, preference, gotcha order wins over the kind-derived class. In `packages/mcp-server/src/memory-classify.ts`, `classify` checks redactor changes first, then email, phone, SSN, Luhn-validated card, and IBAN patterns, then speculative wording only for `decision` and `fact`. In `packages/mcp-server/src/memory-contradiction.ts`, entries without a normalised subject are ignored, duplicate ids are skipped, the newest row per scope/kind/subject key wins, and only older rows with differing normalised text form pairs.

## Connections

`packages/mcp-server/src/mcp.ts` handlers depend principally on the injected `substrate` object, `callerSurface`, `isOperator`, zod schemas, and local helpers such as `json`, `text`, `refusal`, `ragMachine`, and fabric builders. `packages/mcp-server/src/memory-banks.ts` depends on `allowedForWriter` and `DEFAULT_GRANTS` from `packages/mcp-server/src/memory-policy.ts`, `redact`, and `SURFACES`. `packages/mcp-server/src/memory-class.ts` depends on `parsePlaneMode`; `packages/mcp-server/src/memory-classify.ts` on `redact` and memory types; `packages/mcp-server/src/memory-contradiction.ts` on the Anda port and memory types.

## Review notes

Check that any new tool in `packages/mcp-server/src/mcp.ts` is registered before guest confinement, forwards the intended caller and operator values, and uses the correct success convention for its substrate reply. Check conditional registration for steering and insights, and special paths such as `docs_lightrag_query`, `coord_handoff`, `skills_propose`, `skills_approve`, `worktree_list`, and the Railway write helper. For memory changes, check bank-name parsing, ownership and fan-out handling, reader validation, neighbour caps, classification precedence, quarantine check order, and contradiction winner selection.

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
