<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/48)","sourcesHash":"a5f4e2000e639c7996c29c5525b290ed2945d039a3f1b89e8c73f23c130bb9b9","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides injected or pure helpers for brief composition and rendering, recall routing and causal enrichment, programme blackboard distillation, and content-addressed blob storage.

## Interface

- `packages/mcp-server/src/blackboard.ts`: `BLACKBOARD_MODES`, `BLACKBOARD_KINDS`, `PROMOTED_KINDS`, `CLOSED_SUBJECT`, `BLACKBOARD_READ_MAX`, `PROMOTION_MAX`, `BlackboardMode`, `BlackboardKind`, `Promotion`, `Distillation`, `parseBlackboardMode`, `isBlackboardKind`, and `distil`.
- `packages/mcp-server/src/blob-store.ts`: `BlobStore`, `BlobStoreError`, `BlobStoreRule`, `DEFAULT_MAX_BLOB_BYTES`, `LocalBlobStoreOptions`, `sha256Digest`, `assertDigest`, and `LocalBlobStore`; `packages/mcp-server/src/blob-store-s3.ts` adds `S3Like`, `S3BlobStoreOptions`, `normalizePrefix`, and `S3BlobStore`, which implements `BlobStore`.
- `packages/mcp-server/src/bridge-budget.ts`: `EXTRACT_CACHE_PREFIX`, `BUDGET_PANEL_LABELS`, `BudgetBreakerState`, `BudgetCounters`, `BridgeBudgetSnapshot`, `BudgetSnapshotOptions`, `IndexingWindowDef`, `BudgetPanelState`, `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `DailyBudget`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, and `renderBudgetPanel`.
- `packages/mcp-server/src/brief-budget.ts`: section and budget constants, `SectionTiming`, `BudgetedSection`, `BriefBudgetRecord`, `SectionPercentiles`, `WarmMarker`, `BudgetedBriefResult`, `BudgetedBriefOptions`, `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, and `receiveBriefWithinGateway`.
- `packages/mcp-server/src/brief-causal.ts`: `CAUSAL_MAX_HOPS`, `MAX_BECAUSE_BYTES`, `CAUSAL_MAX_ROOTS`, `CAUSAL_DEADLINE_MS`, `CausalRoot`, `CausalNode`, `CausalChain`, `CausalReader`, `CausalOptions`, `buildCausalChain`, `renderBecauseLines`, and `fitBecauseUnits`.
- `packages/mcp-server/src/brief-loop-compose.ts`: `BriefSections`, `GraphLoopSource`, `GraphLoopBriefInput`, `GraphLoopBriefOptions`, `GraphLoopBriefResult`, history, burn, and drift input types, section titles, `DEFAULT_GRAPH_BRIEF_BUDGET_MS`, `composeBriefSections`, `historySection`, `burnSection`, `htilSection`, `driftSection`, and `composeGraphLoopBrief`; it calls `frontierSection` and other section renderers.
- `packages/mcp-server/src/brief-loop-frontier.ts`: `FRONTIER_TITLE`, `FrontierNodeInput`, `FrontierEdgeInput`, `FrontierSectionOptions`, and `frontierSection`. `packages/mcp-server/src/brief-loop-recall.ts`: `LOOP_RECALL_TITLE`, `loopRecallSection`, and `composeLoopRecallSection`.
- `packages/mcp-server/src/brief-profile.ts`: re-exports profile types and modes, and exports `BRIEF_SECTION_PRIORITY`, compact limits and defaults, `BriefItem`, `BriefSection`, `CompactLimits`, `BriefProfileConfig`, `loadBriefProfileConfig`, `briefProfileConfigWarnings`, `parseBriefProfile`, `resolveBriefProfile`, `utf8Bytes`, `renderFullBrief`, `briefStateLine`, `foldLine`, `clipBytes`, `renderCompactBrief`, `encodeSections`, `parseSections`, and `decodeSections`.
- `packages/mcp-server/src/brief-recall-intent.ts`: `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`, `DEFAULT_ROUTED_LIMIT`, `BANDIT_READ_MS`, `RecallIntent`, `RecallSourceName`, `RecallSourceMix`, `classifyIntent`, `staticSourceMix`, and `shareLimit`.
- `packages/mcp-server/src/brief-sessions.ts`: section limits, freshness and worktree constants, input types, `coarseAge`, `isFreshnessStale`, `sessionsSection`, `steeringSection`, `handoffsSection`, `digestSection`, `worktreesSection`, `lateSection`, and `composeLiveSections`.

## Contracts

- `distil` sorts by `created` descending then `id` descending, skips `CLOSED_SUBJECT`, counts non-promoted kinds as `todo`, keeps only the newest entry per `(kind, subject)`, always considers subjectless entries, caps promotions at `PROMOTION_MAX`, truncates text at 3800 characters before appending a source footer, and prefixes non-empty subjects with `bb:<​boardId>:`.
- `assertDigest` accepts only 64 lowercase hexadecimal characters. Both blob stores reject non-`Uint8Array` input and oversized puts with `BlobStoreError`; `get` recomputes SHA-256 and throws `corrupt` on mismatch. `LocalBlobStore` writes through an exclusive temporary file, syncs, renames, and syncs the shard directory. `S3BlobStore.get` returns `null` only when `exists` is false and always rewrites on `put`.
- `DailyBudget` validates ceilings as non-negative integers; `isIndexingPaused` is true only for a positive ceiling already reached, while `liveQueryAdmitted` and `interactiveAdmitted` always return `true`. `hitRate` returns `null` when hits plus extractions is zero.
- `effectiveBudgetMs` leaves non-positive budgets unchanged and otherwise clamps to `gatewayMs - GATEWAY_RESERVE_MS`. `shedToBudget` sheds only optional sections in `OPTIONAL_SHED_ORDER`; throwing section renderers produce empty text and are recorded as failed.
- `buildCausalChain` caps depth at `CAUSAL_MAX_HOPS`, verifies event hashes and previous-event links, matches decision idempotency keys, returns `broken` with prior verified nodes on mismatch, and returns `unavailable` after read errors or deadline expiry.
- `renderCompactBrief` orders by `BRIEF_SECTION_PRIORITY`, caps nodes and line characters, drops whole lowest-priority lines to meet the UTF-8 byte cap, and appends an omitted-count line when lines are dropped.

## Connections

These files depend on `MemoryEntry`, `SubstrateEvent`, session, worktree, recall, loop-board, loop-clock, hot-state, Greptime, observability, and graph frontier types through relative or package imports; `packages/mcp-server/src/blob-store.ts` also uses Node filesystem, path, and crypto APIs and `Bun.CryptoHasher`, while `packages/mcp-server/src/brief-profile.ts` uses `zod` and `Buffer.byteLength`. No external caller is shown in the supplied excerpts except internal composition calls.

## Review notes

Check deterministic ordering and caps in `distil`, `renderCompactBrief`, percentile calculation, and intent scoring; verify digest, prefix, path, symlink, and size rejection in both blob stores; confirm fail-open rendering still records degradation; verify causal walks do not proceed past broken links; and check any changed shed, window, staleness, or source-mix order against existing callers and tests.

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

- `packages/mcp-server/src/blackboard.ts`
- `packages/mcp-server/src/blob-store-s3.ts`
- `packages/mcp-server/src/blob-store.ts`
- `packages/mcp-server/src/bridge-budget.ts`
- `packages/mcp-server/src/brief-budget.ts`
- `packages/mcp-server/src/brief-causal.ts`
- `packages/mcp-server/src/brief-loop-compose.ts`
- `packages/mcp-server/src/brief-loop-frontier.ts`
- `packages/mcp-server/src/brief-loop-recall.ts`
- `packages/mcp-server/src/brief-profile.ts`
- `packages/mcp-server/src/brief-recall-intent.ts`
- `packages/mcp-server/src/brief-sessions.ts`
