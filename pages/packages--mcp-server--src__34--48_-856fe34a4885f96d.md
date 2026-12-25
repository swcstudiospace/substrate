<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/48)","sourcesHash":"db5a855a7630e5a8995d32c420d43a705450928a2e0454bdb7fe18c7880ffbcf","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts"]} -->
# packages/mcp-server/src (34/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the later MCP tools on a server and provides pure or store-backed helpers for memory bank topology, classification, quarantine, contradiction detection, and subscription digests.

## Interface

`packages/mcp-server/src/mcp.ts` (part 3 of 3 only) calls `server.registerTool` for `memory_subscribe`; `session_shadow_grant`, `session_shadow_read`; `presence_publish`, `presence_who`; `phase_find`; `court_file`, `court_rule`, `court_cases`; `blackboard_post`, `blackboard_read`, `blackboard_close`; `room_open`, `room_post`, `room_read`; `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`; `planning_section_write`, `planning_section_read`; `artefact_put`, `artefact_get`, `artefact_list`; `skill_lend_grant`, `skill_lend_status`, `skill_borrow`; `corpus_status`, `corpus_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`; `coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`; `graph_resume`, `graph_continuum`, `graph_fence`; `fsm_contract_publish`, `fsm_contract_status`; `crew_status`, `crew_declare`; `memory_forget_plan`, `memory_forget_commit`; `migration_health`; `skills_propose`, `skills_approve`, `skills_list`; `worktree_list`; `session_registry`; `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`; `fabric_status`, `fabric_optimize`, `fabric_compliance`; `warehouse_status`, `warehouse_search`, `warehouse_coverage`; `planning_status`, `planning_sessions`; `coord_reap_leases`; and `desktop_run`. Most handlers delegate to `substrate.*` with `callerSurface` and, where shown, `isOperator`. Conditional blocks register `steering_queue`, `steering_acknowledge`, `steering_list`, nested `steering_message`/`steering_receipts`/`steering_mark_read` and `steering_phase_*` tools, and `insight_list`/`insight_run`.

`packages/mcp-server/src/memory-banks.ts` exports `BANK_EDGE_KINDS`, `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, `MAX_EDGES_PER_BANK`, types, `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, and `listTopology`. `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `Classification`, `passesLuhn`, and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports digest settings constants, `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`. No call sites for the helper exports are shown in the given sources.

## Contracts

Most `mcp.ts` handlers return `json(reply.body)` on `reply.status === 200` (or `reply.ok` for `corpus_*`/`docs_feedback`) and otherwise spread that JSON with `isError: true`. `docs_lightrag_query` checks `scopedDocsRefusal`, replay cache, and `ragMachine.admitQuery` before calling `substrate.lightragQuery`, with fallbacks through `hindsightRagFallback`. `coord_handoff` rejects a blocked bridge caller and a failed `scopedWriteRefusal`, and rejects v2 fields when `substrate.config.handoffV2` is off. Guest confinement via `confineGuestTools` runs last when `isGuestSurface(callerSurface)`.

In `memory-banks.ts`, `gate` refuses mode `off`, guest writers, and writers with no grant from `DEFAULT_GRANTS` plus policy grants. `linkBanks` validates parsed bank names, rejects self-links, requires weight in `[0, 1]` including rejection of `NaN`, validates readers as `*` or known non-guest surfaces, caps readers at 64, checks repo grants when present, requires ownership or operator status for `from_bank`, and requires ownership of `to_bank` to set its readers or mission. A `null` store returns `store-unavailable`; `writeMemoryBankLink` returning false returns `edge-limit`. `selectNeighbours` returns none for guests, unknown surfaces, or null callers, filters by base bank, fan-out operator rule, readers, and repo grant, sorts by descending weight then names, deduplicates targets, and caps at 4.

In `memory-class.ts`, `classifyMemory` lets kinds `decision` and `warning` determine the class; otherwise text classification in decision, preference, gotcha order wins over the kind default. In `memory-classify.ts`, `classify` returns `secret` with `reviewable: false` when `redact(text) !== text`, then checks personal email, phone, SSN, Luhn-valid card, and IBAN as reviewable `pii`, then speculative wording only for kinds `decision` and `fact`. In `memory-contradiction.ts`, modes other than `shadow`/`enforce` parse as `off`; keys are `scope|kind|normalized-subject` or null without a subject; the newest row by `created` then `id` wins per key. In `memory-digest.ts`, subscriptions require an already-canonical scope, dedupe and sort kinds, trim and lowercase `subject_prefix` with max 120, cap a surface at 20 subscriptions, and `selectDigest` excludes superseded or expired entries, dedupes by `id`, and caps at 8 within the 24-hour window.

## Connections

`mcp.ts` depends on the injected `server` and `substrate`, `z` schemas, `surfaceSchema`, `json`/`text`/`refusal` helpers, and symbols including `isGuestSurface`, `confineGuestTools`, `ragMachine`, `getCachedRagResult`, `setCachedRagResult`, `hindsightRagFallback`, `augmentRagQuery`, `lightragReply`, `queueSteering`, `acknowledgeSteeringWithState`, `listSteering`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, `summarizeLags`, `formatDrift`, `formatMigrationHealth`, `parseWorktreeListQuery`, `proposalBodySizeProblem`, `proposalFailure`, `approvalFailure`, `approvalRefValid`, and `RailwayRequestError`. `memory-banks.ts` imports from `memory-policy.ts`, `redact.ts`, and `types.ts`. `memory-class.ts` imports `planes/plane-kit.ts`. `memory-classify.ts` imports `redact.ts` and `types.ts`. `memory-contradiction.ts` imports `anda/port.ts` and `types.ts`. `memory-digest.ts` imports `memory-scope.ts`, `repo-scope.ts`, and `types.ts`.

## Review notes

Check any change to the `status === 200` versus `ok` reply mapping, because tools differ visibly in this excerpt. Check conditional registration order, especially steering nesting and the final guest confinement. Check new tools for whether `callerSurface`, `isOperator`, scoped refusal calls, and idempotency annotations match neighbouring tools. In helpers, check boundary values: bank name length, edge and reader caps, weight `NaN`, digest window and caps, regex order in classification, contradiction tie-breaking by `created` and `id`, and seed parsing that reports problems instead of skipping entries.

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
- `packages/mcp-server/src/memory-digest.ts`
