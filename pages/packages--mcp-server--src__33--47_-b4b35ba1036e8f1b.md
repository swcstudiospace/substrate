<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/47)","sourcesHash":"84bc7fa4c857ec0d87036e6d8d8f3f6360a84b309d4ccd52b550ca2d82e54cdf","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts"]} -->
# packages/mcp-server/src (33/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the tail of the MCP tool surface and holds pure, testable helpers for memory banks, classification, quarantine, contradiction detection and subscription digests.

## Interface

In the visible part (part 3 of 3) of `packages/mcp-server/src/mcp.ts`, `server.registerTool` adds tools grouped as: memory digest subscribe; `session_shadow_*`, `presence_*`, `phase_find`, `court_*`, `blackboard_*`, `room_*`, `huddle_*`, `planning_section_*`, `artefact_*`, `skill_lend_*`/`skill_borrow`, `corpus_*`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`, `coord_handoff*`, `graph_resume`, `graph_continuum`, `fsm_contract_*`, `crew_*`, `graph_fence`, `memory_forget_*`, `coord_drift_scan`, `migration_health`, `skills_*`, `worktree_list`, `session_registry`, `railway_*`, `fabric_*`, `warehouse_*`, `planning_status`/`planning_sessions`, conditional `steering_*`, `coord_reap_leases`, `desktop_run`, and conditional `insight_*`. Most handlers delegate to `substrate.*` methods; a few call local helpers directly (for example `listInsights`, `runHostInsight`, `gatherFabricFacts`, `buildFabricStatus`, `formatDrift`, `parseWorktreeListQuery`, `proposalBodySizeProblem`).

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, the constants `BANK_EDGE_KINDS`, `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, `MAX_EDGES_PER_BANK`, and the `MemoryBank`, `MemoryBankEdge`, `MemoryBankStore`, `BankPolicy`, `BankCaller` types. `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `passesLuhn` and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, `selectDigest` and digest limits. `packages/mcp-server/src/memory-digest.test-support.ts` exports the `DEFAULT_ROW` fixture and `entry()` builder. No call sites for the pure helpers are shown in the given sources beyond internal use.

## Contracts

In `packages/mcp-server/src/mcp.ts` handlers map a substrate reply to `json(reply.body)` on success (`reply.status === 200`, or `reply.ok` where used) and to the same body with `isError: true` otherwise; `docs_lightrag_query`, `coord_handoff` and `coord_handoff_list` run explicit refusal gates before delegating, and `insight_*` registration and the `steering_*` blocks are conditional on configuration. The final statement confines guest tools when `isGuestSurface(callerSurface)` holds. In `packages/mcp-server/src/memory-banks.ts`, `linkBanks` and `listTopology` refuse when the mode is `off` or the writer is a guest or holds no write grant, reject self-links, out-of-range weights (including `NaN`), unknown readers and over-limit reader lists, and `linkBanks` returns `not-owner`, `repo-not-granted`, `store-unavailable` or `edge-limit` refusals rather than throwing for those cases. `selectNeighbours` returns none for guests or unknown surfaces and caps picks at `MAX_NEIGHBOUR_BANKS`. `packages/mcp-server/src/memory-classify.ts` checks secret first, then PII (email, phone, SSN, Luhn-checked card, IBAN), then speculation only for `decision` and `fact` kinds. `packages/mcp-server/src/memory-contradiction.ts` treats any mode other than `shadow`/`enforce` as `off`; `off` reads and writes nothing, `shadow` only logs counts, and a failed or refused revise counts as pending. `packages/mcp-server/src/memory-digest.ts` rejects non-canonical scopes and invalid kind or subject-prefix inputs, caps a surface at `DIGEST_MAX_SUBSCRIPTIONS`, and `selectDigest` drops superseded or expired entries and caps at `DIGEST_MAX_ENTRIES`.

## Connections

`packages/mcp-server/src/memory-banks.ts` imports `allowedForWriter` and `DEFAULT_GRANTS` from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts` and `SURFACES` from `packages/mcp-server/src/types.ts`, and depends on an injected `MemoryBankStore`. `packages/mcp-server/src/memory-class.ts` imports `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-classify.ts` imports `redact` and the `MemoryKind`/`QuarantineReason` types. `packages/mcp-server/src/memory-contradiction.ts` imports `spaceForSurface` and the nexus result types from `packages/mcp-server/src/anda/port.ts`. `packages/mcp-server/src/memory-digest.ts` imports `canonicalMemoryScope` from `packages/mcp-server/src/memory-scope.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts` and kind/surface constants from `packages/mcp-server/src/types.ts`. The handlers in `packages/mcp-server/src/mcp.ts` depend on the `substrate` object and on `z` schemas for argument shapes.

## Review notes

When changing `packages/mcp-server/src/mcp.ts`, check every new handler keeps the success/error mapping, that conditional registrations stay conditional, and that guest confinement remains the last step; check pre-gates in `docs_lightrag_query` and `coord_handoff` still run before any delegate call. When changing `packages/mcp-server/src/memory-banks.ts`, re-check ownership, guest-prefix exclusion and fan-out handling in both `linkBanks` and `selectNeighbours`, since the two paths enforce them separately. When changing the classifiers or contradiction logic, preserve check ordering, the `decision`/`fact`-only speculation scope, and the newest-wins grouping in `detectContradictions`. When changing digest code, verify the canonical-scope check, the 24-hour window floor in `matchesSubscription` and `digestSince`, and that seed parsing still rejects unknown fields rather than skipping them.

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
