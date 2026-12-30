<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/52)","sourcesHash":"6cc4ecc617f77d18aabe3547f21cb2e59ce969e7bed24370b045f6206e46359d","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts"]} -->
# packages/mcp-server/src (36/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice registers the tail of the MCP tool surface in `packages/mcp-server/src/mcp.ts` and provides pure or store-backed memory helpers for bank topology, classification, quarantine, contradiction, digest, and forget-plane deletion.

## Interface

In the seen part of `packages/mcp-server/src/mcp.ts`, `server.registerTool` registers `court_rule`, `court_cases`, `blackboard_post`, `blackboard_read`, `blackboard_close`, `room_open`, `room_post`, `room_read`, `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`, `planning_section_write`, `planning_section_read`, `artefact_put`, `artefact_get`, `artefact_list`, `skill_lend_grant`, `skill_lend_status`, `skill_borrow`, `corpus_status`, `corpus_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`, `coord_handoff`, `coord_handoff_verify`, `graph_resume`, `graph_continuum`, `graph_continuum_report`, `fsm_contract_publish`, `fsm_contract_status`, `crew_status`, `crew_declare`, `graph_fence`, `memory_forget_plan`, `memory_forget_commit`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`, `migration_health`, `skills_propose`, `skills_approve`, `skills_list`, `worktree_list`, `session_registry`, `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `fabric_status`, `fabric_optimize`, `fabric_compliance`, `warehouse_status`, `warehouse_search`, `warehouse_coverage`, `planning_status`, `planning_sessions`, `railway_scale`, `railway_deploy`, `coord_reap_leases`, `desktop_run`, `context_peek`, `next_action`, `mesh_describe`, `registered_clients_describe`, and `memory_space_describe`. Steering, insight, and dataplane tools are registered only inside conditionals shown. Most handlers delegate to `substrate.*` with `callerSurface` and, for some tools, `isOperator`.

`packages/mcp-server/src/memory-banks.ts` exports `BANK_EDGE_KINDS`, `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, `MAX_EDGES_PER_BANK`, `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, and related types. `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `passesLuhn` and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports subscription constants, `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`. `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId`, and `planeDeleteFor`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`.

## Contracts

Most `packages/mcp-server/src/mcp.ts` handlers map `reply.status === 200` to `json(reply.body)`, otherwise spread the JSON reply with `isError: true`; exceptions shown include `room_post` accepting `status <​ 300`, corpus/docs handlers checking `reply.ok`, and several handlers returning `json(...)` directly. `confineTools` for `ANONYMOUS_SURFACE` and `confineGuestTools` for guest surfaces are the final calls before `return server`.

`packages/mcp-server/src/memory-banks.ts` refuses when topology mode is `off`, the writer is a guest or lacks a grant, bank names fail `parseBankName`, `from_bank === to_bank`, weight is outside `0..1` including `NaN`, readers are unknown or exceed 64, a repo is not granted, the store is null, ownership fails, or `writeMemoryBankLink` returns false at the edge limit. `selectNeighbours` returns none for guests, null, or unknown surfaces, filters by base bank, readers, repo grant, and operator-only fan-out status, sorts by descending weight then names, dedupes targets, and caps at `MAX_NEIGHBOUR_BANKS`.

`packages/mcp-server/src/memory-class.ts` lets kinds `decision` and `warning` override text classification; otherwise text precedence is decision, then preference, then gotcha. `packages/mcp-server/src/memory-classify.ts` checks secret first via `redact(text) !== text` with `reviewable: false`, then email, phone, SSN, Luhn-valid card, and IBAN as `pii`, then speculative wording only for `decision` and `fact`.

`packages/mcp-server/src/memory-contradiction.ts` keys rows by scope, kind, and normalised subject, ignores missing subjects and duplicate ids, picks the newest row per key by parsed `created` then id, and emits one pair per older row whose normalised text differs. `runContradictionPass` reads and writes nothing in `off`, only logs counts in `shadow`, and in `enforce` counts invalid spaces and failed revises as pending.

`packages/mcp-server/src/memory-digest.ts` requires an already-canonical scope, validates kinds and subject prefixes, caps subscriptions at 20 per surface, windows matches to at most `DIGEST_WINDOW_MS`, excludes superseded and expired entries in `selectDigest`, dedupes by id, and caps output at `DIGEST_MAX_ENTRIES`. `packages/mcp-server/src/memory-forget-plane.ts` returns skipped success when config is null, the caller is a VM guest, or no document id exists; `false` or `not-found` deletes are success with `absent: true`; timeout, network, server, and rate-limit errors are retryable failures, other delete errors are non-retryable failures.

## Connections

`packages/mcp-server/src/mcp.ts` handlers depend on `substrate`, `z`, `server`, `callerSurface`, `isOperator`, `json`, `text`, and helper identifiers visible in the handlers such as `bridgeBlock`, `queryLightragThroughRag`, `ragMachine`, `gatherFabricFacts`, `buildFabricStatus`, `clientRegistry`, `spaceRegistry`, `registerDataplaneTools`, `confineTools`, and `confineGuestTools`. `packages/mcp-server/src/memory-banks.ts` imports `allowedForWriter`, `DEFAULT_GRANTS`, and `MemoryGrant` from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`, and calls the injected `MemoryBankStore`. `packages/mcp-server/src/memory-classify.ts` uses `redact` and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-contradiction.ts` uses `spaceForSurface` and Anda port types from `packages/mcp-server/src/anda/port.ts`. `packages/mcp-server/src/memory-forget-plane.ts` uses `retainDocumentId`, `bankForSurface`, `deleteDocument`, and Hindsight types.

## Review notes

Check that new tools in `packages/mcp-server/src/mcp.ts` are registered before the anonymous and guest confinement calls, preserve each handler's success predicate, and pass `callerSurface` and `isOperator` consistently. Check conditional registrations for steering, insights, and dataplane tools when their enabling values change. In the memory helpers, check cap constants, guest and unknown-surface exclusions, ownership branches, reader validation, classification precedence, speculative-kind scope, contradiction ordering and deduping, digest window arithmetic, and the retryable versus non-retryable mapping in `packages/mcp-server/src/memory-forget-plane.ts`.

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
- `packages/mcp-server/src/memory-forget-plane.ts`
