<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/52)","sourcesHash":"aa71e152e15c061225695e1e2ac50b570dad730204bc360e7685bea30c9c16ce","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/backfill.ts","packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure mapping, blob storage, budgeting, and brief-composition helpers that transform external or injected inputs into validated, bounded text and data structures.

## Interface

- `packages/mcp-server/src/backfill.ts`: exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, `mapNotionRows`, and types `NotionRow` and `GraphPlan`.
- `packages/mcp-server/src/blackboard.ts`: exports `BLACKBOARD_MODES`, `BLACKBOARD_KINDS`, `PROMOTED_KINDS`, `CLOSED_SUBJECT`, `BLACKBOARD_READ_MAX`, `PROMOTION_MAX`, `parseBlackboardMode`, `isBlackboardKind`, `distil`, and types `BlackboardMode`, `BlackboardKind`, `Promotion`, `Distillation`.
- `packages/mcp-server/src/blob-store.ts` and `packages/mcp-server/src/blob-store-s3.ts`: export `BlobStore`, `BlobStoreError`, `DEFAULT_MAX_BLOB_BYTES`, `sha256Digest`, `assertDigest`, `LocalBlobStore`, `S3BlobStore`, `normalizePrefix`, and types `S3Like`, `S3BlobStoreOptions`, `LocalBlobStoreOptions`.
- `packages/mcp-server/src/bridge-budget.ts`: exports `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `DailyBudget`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, `renderBudgetPanel`, and related types and constants.
- `packages/mcp-server/src/brief-budget.ts`: exports `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, `receiveBriefWithinGateway`, and section/budget constants and types.
- `packages/mcp-server/src/brief-causal.ts`: exports `buildCausalChain`, `renderBecauseLines`, `fitBecauseUnits`, constants `CAUSAL_MAX_HOPS`, `MAX_BECAUSE_BYTES`, `CAUSAL_MAX_ROOTS`, `CAUSAL_DEADLINE_MS`, and reader/chain types.
- `packages/mcp-server/src/brief-loop-compose.ts`, `packages/mcp-server/src/brief-loop-frontier.ts`, and `packages/mcp-server/src/brief-loop-recall.ts`: export `composeBriefSections`, `composeGraphLoopBrief`, `historySection`, `burnSection`, `htilSection`, `driftSection`, `frontierSection`, `loopRecallSection`, `composeLoopRecallSection`, and section title constants.
- `packages/mcp-server/src/brief-profile.ts`: exports `loadBriefProfileConfig`, `briefProfileConfigWarnings`, `parseBriefProfile`, `resolveBriefProfile`, `renderFullBrief`, `renderCompactBrief`, `briefStateLine`, `foldLine`, `clipBytes`, `utf8Bytes`, `encodeSections`, `decodeSections`, `parseSections`, and priority/limit constants.
- `packages/mcp-server/src/brief-recall-intent.ts`: exports `classifyIntent`, `staticSourceMix`, `shareLimit`, `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`, `DEFAULT_ROUTED_LIMIT`, `BANDIT_READ_MS`.
- `packages/mcp-server/src/brief-sessions.ts`: exports `coarseAge`, `sessionsSection`, `isFreshnessStale`, `steeringSection`, `handoffsSection`, `digestSection`, `worktreesSection`, `lateSection`, `composeLiveSections`, and size/window constants.

## Contracts

- `mapNotionRows` in `packages/mcp-server/src/backfill.ts` skips rows without a trimmed `Graph ID`, skips non-Task rows without a `[nN]` title prefix, creates stub nodes for steps whose Issue row is absent, and sorts nodes with numeric-aware `localeCompare`. `toSurface` returns `null` for unlisted values; `toNodeState` returns `null` for unlisted states.
- `distil` in `packages/mcp-server/src/blackboard.ts` sorts by `created` descending then `id` descending, counts closed-marker, non-promoted, superseded, and over-cap entries in `skipped`, caps promotions at `PROMOTION_MAX`, and truncates text at 3800 characters before appending a source footer.
- `assertDigest` in `packages/mcp-server/src/blob-store.ts` throws `BlobStoreError` with rule `bad_digest` unless the value is 64 lowercase hex characters. `LocalBlobStore` throws `bad_path` for non-absolute or `..`-containing directories, `too_large` above `maxBytes`, `unsafe_path` for symlink/non-regular paths, and `corrupt` when recomputed SHA-256 differs. `S3BlobStore.put` always writes, while `get` throws `corrupt` on digest mismatch and returns `null` only when `exists` is false.
- `assertCeiling` in `packages/mcp-server/src/bridge-budget.ts` throws `InvalidCeilingError` for negative or non-integer ceilings; `DailyBudget.isIndexingPaused` is false when ceiling is `0`. `extractionCacheKey` hashes `modelPin + "\n" + chunkDigest`. `renderBudgetPanel` renders `no data` for a `null` hit rate and renders state words without numbers for `loading`, `empty`, and `error`.
- `shedToBudget` in `packages/mcp-server/src/brief-budget.ts` returns all sections when `budgetMs <​= 0`, never sheds `frontier`, and sheds in `OPTIONAL_SHED_ORDER`. `timeSections` catches renderer throws, records timing, and emits an empty section. `composeBudgetedBrief` appends a shed notice when shedding occurs.
- `buildCausalChain` in `packages/mcp-server/src/brief-causal.ts` caps depth at `CAUSAL_MAX_HOPS`, returns `unavailable` on read errors or deadline expiry, returns `broken` with prior verified nodes on hash/key mismatches, and never throws. `fitBecauseUnits` keeps or empties whole units by UTF-8 byte size.
- `frontierSection` in `packages/mcp-server/src/brief-loop-frontier.ts` returns `""` for null/empty nodes or on throw, counts only `depends` edges between present nodes, and caps ready lines at `maxReady`. Section renderers in `packages/mcp-server/src/brief-loop-compose.ts` return `""` for null/empty inputs; `composeGraphLoopBrief` replaces throwing sources with degraded placeholder text, records names in `failedSources`, and appends an over-budget line when latency exceeds a positive budget.
- `parseBriefProfile` in `packages/mcp-server/src/brief-profile.ts` rejects values other than `full`/`compact`; `resolveBriefProfile` returns `full` unless mode is `enforce`. `decodeSections` returns `null` for non-strings, strings over `MAX_ENCODED_CHARS`, invalid JSON, or schema failures. `renderCompactBrief` drops whole non-heading, non-pinned lines lowest-priority first and appends an omitted-count line.
- `classifyIntent` in `packages/mcp-server/src/brief-recall-intent.ts` returns `factual` with confidence `0` when no pattern matches; ties are resolved by the `PRIORITY` iteration order. `shareLimit` returns `0` for non-positive shares.
- `composeLiveSections` in `packages/mcp-server/src/brief-sessions.ts` substitutes `lateSection` for deadline-exceeded sessions, handoffs, and worktrees reads, omits failed sessions/handoffs/digest reads, substitutes a failure note for failed worktrees reads, and catches synchronous steering throws. `worktreesSection` filters by case-insensitive repo, excludes primary, stale, file-less, and clean merged/closed-PR rows from overlap, and sorts by shared-count then recency.

## Connections

- `packages/mcp-server/src/backfill.ts` imports `SURFACES`, `NodeState`, and `Surface` from `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/blackboard.ts` imports `MemoryEntry` from the same file.
- `packages/mcp-server/src/blob-store-s3.ts` depends on `packages/mcp-server/src/blob-store.ts`; `packages/mcp-server/src/blob-store.ts` uses `node:crypto`, `node:fs/promises`, `node:fs`, `node:path`, and `Bun.CryptoHasher`.
- `packages/mcp-server/src/brief-budget.ts` imports `DEFAULT_GRAPH_BRIEF_BUDGET_MS` from `packages/mcp-server/src/brief-loop-compose.ts` and `frontierCacheKey` from `packages/mcp-server/src/loop-hotstate.ts`.
- `packages/mcp-server/src/brief-causal.ts` imports `utf8Bytes` from `packages/mcp-server/src/brief-profile.ts`, `eventHash` from `packages/mcp-server/src/event.ts`, and types from `packages/mcp-server/src/greptime.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/brief-loop-compose.ts` imports from `packages/mcp-server/src/brief-loop-frontier.ts`, `packages/mcp-server/src/loop-board.ts`, and `packages/mcp-server/src/loop-clock.ts`; `packages/mcp-server/src/brief-loop-frontier.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts`; `packages/mcp-server/src/brief-loop-recall.ts` imports `RecallPack` from `packages/mcp-server/src/loop-recall.ts`.
- `packages/mcp-server/src/brief-profile.ts` imports profile types from `@​substrate/observability`, `z` from `zod`, and `SURFACES` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/brief-sessions.ts` imports from `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/deadline.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-context.ts`, and `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/bridge-budget.ts` uses `createHash` from `node:crypto` and otherwise operates on injected maps, counters, and window arrays.

## Review notes

- Check changes to `BRIEF_SECTION_PRIORITY`, `OPTIONAL_SHED_ORDER`, `BRIEF_SECTION_ORDER`, and `RECALL` mixes against every renderer and snapshot consumer, because ordering and priority are encoded as data in several files.
- Check any change to digest, prefix, ceiling, byte, or cap validation for both the throwing path and the caller-visible fallback path; several functions return `null` or `""` instead of throwing.
- Check redaction, clipping, and control-character handling in `packages/mcp-server/src/brief-sessions.ts` and `packages/mcp-server/src/brief-profile.ts` when line formats change, since titles, bodies, paths, and subjects are interpolated into brief text.
- Check deadline, latency-clock, and injected-clock changes in `packages/mcp-server/src/brief-causal.ts`, `packages/mcp-server/src/brief-budget.ts`, and `packages/mcp-server/src/brief-loop-compose.ts` for whether failures become `unavailable`, empty, degraded-placeholder, or omitted output.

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

- `packages/mcp-server/src/backfill.ts`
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
