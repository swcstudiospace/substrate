<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/51)","sourcesHash":"aa71e152e15c061225695e1e2ac50b570dad730204bc360e7685bea30c9c16ce","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/backfill.ts","packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides pure data mapping, brief composition and budgeting, recall enrichment, and content-addressed blob storage for the MCP server.

## Interface

`packages/mcp-server/src/backfill.ts` exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, and `mapNotionRows`, with `NotionRow` and `GraphPlan` types. `packages/mcp-server/src/blackboard.ts` exports `parseBlackboardMode`, `isBlackboardKind`, `distil`, and mode, kind, cap, and subject constants. `packages/mcp-server/src/blob-store.ts` exports the `BlobStore` interface, `BlobStoreError`, `sha256Digest`, `assertDigest`, `LocalBlobStore`, and `DEFAULT_MAX_BLOB_BYTES`; `packages/mcp-server/src/blob-store-s3.ts` adds `S3BlobStore`, `S3Like`, and `normalizePrefix`.

`packages/mcp-server/src/bridge-budget.ts` exports `extractionCacheKey`, `ExtractionCache`, `DailyBudget`, `assertCeiling`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, and `renderBudgetPanel`. `packages/mcp-server/src/brief-budget.ts` exports `effectiveBudgetMs`, `shedToBudget`, `timeSections`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, and `receiveBriefWithinGateway`. `packages/mcp-server/src/brief-causal.ts` exports `buildCausalChain`, `renderBecauseLines`, and `fitBecauseUnits`.

`packages/mcp-server/src/brief-loop-compose.ts` exports `composeBriefSections`, `composeGraphLoopBrief`, `historySection`, `burnSection`, `htilSection`, and `driftSection`; `packages/mcp-server/src/brief-loop-frontier.ts` exports `frontierSection`; `packages/mcp-server/src/brief-loop-recall.ts` exports `loopRecallSection` and `composeLoopRecallSection`. `packages/mcp-server/src/brief-profile.ts` exports section priorities, profile loading and resolution, `renderFullBrief`, `renderCompactBrief`, and section encoding and decoding. `packages/mcp-server/src/brief-recall-intent.ts` exports `classifyIntent`, `staticSourceMix`, and `shareLimit`. `packages/mcp-server/src/brief-sessions.ts` exports live section builders and `composeLiveSections`. Within the shown code, `composeGraphLoopBrief` calls `frontierSection`, and `brief-budget.ts` calls helpers from `brief-loop-compose.ts` and `loop-hotstate.ts`; no external callers are shown.

## Contracts

`mapNotionRows` skips rows without a graph ID, skips issue rows without a parsed node ID, creates placeholder nodes for orphan steps, and sorts nodes numerically. `distil` keeps the newest entry per kind and subject, skips closed markers and non-promoted kinds, caps promotions at `PROMOTION_MAX`, truncates text at 3800 characters, and appends a source footer. Blob digests must match 64 lowercase hexadecimal characters; `get` recomputes the digest and throws a `corrupt` `BlobStoreError` on mismatch, while oversized puts throw `too_large`. `LocalBlobStore.put` writes through an exclusive temporary file, syncs it, renames it, and syncs the shard directory.

`DailyBudget` rejects non-integer or negative ceilings; a zero ceiling disables pausing, and `hitRate` returns `null` when hits plus extractions is zero. Brief budgeting clamps positive budgets to the gateway ceiling, treats non-positive budgets as unbounded, never sheds `frontier`, and converts throwing section renderers into empty failed sections. `buildCausalChain` caps depth at two hops, verifies event hashes and predecessor links, returns `broken` for unverified links, and returns `unavailable` for failed or timed-out reads. Compact brief rendering drops whole lowest-priority lines, counts omitted items, and clips output to the configured byte budget.

## Connections

These files depend on `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/brief-loop-compose.ts`, `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-board.ts`, `packages/mcp-server/src/loop-clock.ts`, `packages/mcp-server/src/loop-recall.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/deadline.ts`, and `packages/mcp-server/src/session-context.ts`. They also use Node crypto, filesystem, and path APIs, `Bun.CryptoHasher`, `zod`, `@​substrate/observability`, and `TERMINAL_STATES` from the graph package.

## Review notes

Check changes to parsing regexes, state and surface mappings, shed and priority order, byte and count caps, digest validation, prefix validation, and filesystem permissions against existing callers. Verify that new brief section IDs are reflected consistently in priority, omission labels, and encoded-section validation. For causal and live-section changes, test deadline, missing-record, hash-mismatch, and throwing-source paths. For blob changes, test duplicate puts, corrupt stored bytes, symlink paths, missing objects, and oversized inputs.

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
