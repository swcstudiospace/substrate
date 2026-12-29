<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/50)","sourcesHash":"aa71e152e15c061225695e1e2ac50b570dad730204bc360e7685bea30c9c16ce","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/backfill.ts","packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` maps external task data into graph plans, renders bounded brief sections from loop, recall, session and budget inputs, and provides content-addressed blob storage.

## Interface

- `packages/mcp-server/src/backfill.ts`: `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, `mapNotionRows`, and types `NotionRow`, `GraphPlan`. `mapNotionRows` groups rows by `Graph ID` into `Task` fields, `Issue` nodes and `Sub-Issue` steps.
- `packages/mcp-server/src/blackboard.ts`: `BLACKBOARD_MODES`, `BLACKBOARD_KINDS`, `PROMOTED_KINDS`, `CLOSED_SUBJECT`, `BLACKBOARD_READ_MAX`, `PROMOTION_MAX`, `parseBlackboardMode`, `isBlackboardKind`, `distil`, and types `BlackboardMode`, `BlackboardKind`, `Promotion`, `Distillation`.
- `packages/mcp-server/src/blob-store.ts`: interface `BlobStore`, `BlobStoreError`, `BlobStoreRule`, `DEFAULT_MAX_BLOB_BYTES`, `sha256Digest`, `assertDigest`, `LocalBlobStore`. `packages/mcp-server/src/blob-store-s3.ts`: `S3Like`, `S3BlobStoreOptions`, `normalizePrefix`, `S3BlobStore`.
- `packages/mcp-server/src/bridge-budget.ts`: `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `DailyBudget`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, `renderBudgetPanel`, and related snapshot/window types.
- `packages/mcp-server/src/brief-budget.ts`: `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, `receiveBriefWithinGateway`, plus section/order/budget constants.
- `packages/mcp-server/src/brief-causal.ts`: `buildCausalChain`, `renderBecauseLines`, `fitBecauseUnits`, `CausalReader`, and causal limit constants. `packages/mcp-server/src/brief-recall-intent.ts`: `classifyIntent`, `staticSourceMix`, `shareLimit`, `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`.
- `packages/mcp-server/src/brief-loop-frontier.ts`: `frontierSection`, `FRONTIER_TITLE`. `packages/mcp-server/src/brief-loop-recall.ts`: `loopRecallSection`, `composeLoopRecallSection`, `LOOP_RECALL_TITLE`. `packages/mcp-server/src/brief-loop-compose.ts`: `composeBriefSections`, `composeGraphLoopBrief`, `historySection`, `burnSection`, `htilSection`, `driftSection`, title and budget constants.
- `packages/mcp-server/src/brief-profile.ts`: `BRIEF_SECTION_PRIORITY`, `loadBriefProfileConfig`, `briefProfileConfigWarnings`, `parseBriefProfile`, `resolveBriefProfile`, `renderFullBrief`, `renderCompactBrief`, `briefStateLine`, `foldLine`, `clipBytes`, `utf8Bytes`, `encodeSections`, `parseSections`, `decodeSections`, and compact-limit constants. `packages/mcp-server/src/brief-sessions.ts`: `coarseAge`, `sessionsSection`, `steeringSection`, `isFreshnessStale`, `handoffsSection`, `digestSection`, `worktreesSection`, `lateSection`, `composeLiveSections`, and section-size constants.

## Contracts

- `packages/mcp-server/src/backfill.ts` skips rows without `Graph ID`, skips non-`Task` rows without a parsed `nodeId`, defaults missing `Step` to `1`, synthesises nodes for orphan steps, and sorts nodes with numeric-aware `localeCompare`. Unknown surfaces and Linear states map to `null`.
- `packages/mcp-server/src/blackboard.ts` `distil` sorts by `created` descending then `id` descending, counts closed-marker, non-promoted-kind, superseded and over-cap entries in `skipped`, caps promotions at `PROMOTION_MAX`, and truncates text at 3800 characters before appending a source footer.
- Both blob stores reject non-`Uint8Array` puts and puts over `maxBytes` with `BlobStoreError`; `get` recomputes SHA-256 and throws `corrupt` on mismatch. `LocalBlobStore` requires an absolute directory without `..`, validates digests as 64 lowercase hex, refuses symlink/non-file blob paths and symlink/non-directory store directories, writes via exclusive temp file, fsync and rename, and returns `null`/`false` for missing blobs on `get`/`has`/`remove`. `S3BlobStore.put` always writes, even when the key exists.
- `packages/mcp-server/src/brief-budget.ts` clamps positive budgets to `gatewayMs - GATEWAY_RESERVE_MS`, treats budget `<​=0` as no shedding, never sheds `frontier`, and converts throwing section renderers to empty sections recorded in `failedSections`. `packages/mcp-server/src/brief-loop-compose.ts` and frontier/recall renderers return `""` for null/empty inputs and on internal throws; `composeGraphLoopBrief` substitutes labelled degraded sections, records `failedSources`, and appends an over-budget line instead of throwing.
- `packages/mcp-server/src/brief-causal.ts` caps depth at `CAUSAL_MAX_HOPS`, returns `broken` for missing/mismatched events, decisions or hashes, returns `unavailable` when any read throws or times out, and `fitBecauseUnits` keeps or drops whole chains against `MAX_BECAUSE_BYTES`.
- `packages/mcp-server/src/brief-profile.ts` `loadBriefProfileConfig` never throws on malformed env values; it falls back or clamps with `warnings`. `parseBriefProfile` rejects values other than the listed profiles. `renderCompactBrief` drops whole lowest-priority lines, counts omissions, and byte-clips only as a final guard. `decodeSections` returns `null` for non-strings, oversized strings, parse failures or schema mismatches.
- `packages/mcp-server/src/brief-sessions.ts` bounds each section to `BRIEF_SESSIONS_SECTION_MAX_CHARS`, keeps multi-line groups whole, and `composeLiveSections` replaces late sessions/handoffs/worktrees with `lateSection`, notes failed worktree reads, and omits failed sessions/handoffs/digest reads.

## Connections

- `packages/mcp-server/src/backfill.ts` and `packages/mcp-server/src/blackboard.ts` depend on `./types.ts`; `blackboard.ts` uses `MemoryEntry`.
- `packages/mcp-server/src/blob-store-s3.ts` depends on `./blob-store.ts` for `BlobStore`, `BlobStoreError`, `assertDigest`, `sha256Digest` and `DEFAULT_MAX_BLOB_BYTES`.
- `packages/mcp-server/src/brief-budget.ts` imports `DEFAULT_GRAPH_BRIEF_BUDGET_MS` from `./brief-loop-compose.ts` and `frontierCacheKey` from `./loop-hotstate.ts`. `packages/mcp-server/src/brief-loop-compose.ts` imports `./brief-loop-frontier.ts`, `./loop-board.ts` and `./loop-clock.ts`. `packages/mcp-server/src/brief-loop-frontier.ts` imports `TERMINAL_STATES` from `../../graph/src/frontier.ts`; `packages/mcp-server/src/brief-loop-recall.ts` imports `RecallPack` from `./loop-recall.ts`.
- `packages/mcp-server/src/brief-causal.ts` imports `utf8Bytes` from `./brief-profile.ts`, `eventHash` from `./event.ts`, and types from `./greptime.ts` and `./types.ts`. `packages/mcp-server/src/brief-profile.ts` imports from `@​substrate/observability`, `zod` and `./types.ts`. `packages/mcp-server/src/brief-sessions.ts` imports `./brief-profile.ts`, `./brief.ts`, `./deadline.ts`, `./redact.ts`, `./session-context.ts` and `./worktree-registry.ts`.

## Review notes

- Check any change to digest, prefix, path or symlink handling in the blob stores against `assertDigest`, `normalizePrefix`, `#ensureDir`, `#intact` and the `get` hash recomputation.
- Check shed/order changes against `BRIEF_SECTION_ORDER`, `OPTIONAL_SHED_ORDER`, `BRIEF_SECTION_PRIORITY` and the degraded/omitted lines emitted by `brief-budget.ts`, `brief-loop-compose.ts` and `brief-profile.ts`.
- Check causal changes for the two-hop cap, shared deadline, exact idempotency-key comparison and whole-unit byte fitting; check intent changes for `PRIORITY` tie-breaking and zero-share sources in `shareLimit`.
- Check session/worktree changes for redaction, control-character escaping, repository/session filtering, `files_truncated`/capped handling, and late/failed section substitution in `composeLiveSections`.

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
