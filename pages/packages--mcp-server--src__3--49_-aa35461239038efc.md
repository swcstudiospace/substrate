<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/49)","sourcesHash":"a5f4e2000e639c7996c29c5525b290ed2945d039a3f1b89e8c73f23c130bb9b9","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides deterministic helpers for brief composition and rendering, recall routing and causal enrichment, programme-blackboard distillation, budget enforcement, and content-addressed blob storage.

## Interface

- `packages/mcp-server/src/blackboard.ts`: `BLACKBOARD_MODES`, `BLACKBOARD_KINDS`, `PROMOTED_KINDS`, `CLOSED_SUBJECT`, `BLACKBOARD_READ_MAX`, `PROMOTION_MAX`, `parseBlackboardMode`, `isBlackboardKind`, `Promotion`, `Distillation`, and `distil`.
- `packages/mcp-server/src/blob-store.ts`: `BlobStore`, `BlobStoreError`, `BlobStoreRule`, `DEFAULT_MAX_BLOB_BYTES`, `sha256Digest`, `assertDigest`, `LocalBlobStoreOptions`, and `LocalBlobStore`. `packages/mcp-server/src/blob-store-s3.ts` adds `S3Like`, `S3BlobStoreOptions`, `normalizePrefix`, and `S3BlobStore`, implementing the same interface.
- `packages/mcp-server/src/bridge-budget.ts`: `EXTRACT_CACHE_PREFIX`, `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `BudgetCounters`, `BridgeBudgetSnapshot`, `DailyBudget`, `IndexingWindowDef`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, `BUDGET_PANEL_LABELS`, and `renderBudgetPanel`.
- `packages/mcp-server/src/brief-budget.ts`: section-order and shed-order constants, `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, and `receiveBriefWithinGateway`. It calls `frontierCacheKey` and reuses `DEFAULT_GRAPH_BRIEF_BUDGET_MS` from `packages/mcp-server/src/brief-loop-compose.ts`.
- `packages/mcp-server/src/brief-loop-compose.ts`: `composeBriefSections`, `historySection`, `burnSection`, `htilSection`, `driftSection`, and `composeGraphLoopBrief`, using `frontierSection` from `packages/mcp-server/src/brief-loop-frontier.ts`. `packages/mcp-server/src/brief-loop-recall.ts` exports `loopRecallSection` and `composeLoopRecallSection`.
- `packages/mcp-server/src/brief-causal.ts`: `CausalReader`, `CausalRoot`, `CausalChain`, `buildCausalChain`, `renderBecauseLines`, and `fitBecauseUnits`.
- `packages/mcp-server/src/brief-profile.ts`: `BRIEF_SECTION_PRIORITY`, `loadBriefProfileConfig`, `parseBriefProfile`, `resolveBriefProfile`, `renderFullBrief`, `renderCompactBrief`, `briefStateLine`, `utf8Bytes`, `foldLine`, `clipBytes`, `encodeSections`, `parseSections`, and `decodeSections`.
- `packages/mcp-server/src/brief-recall-intent.ts`: `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`, `classifyIntent`, `staticSourceMix`, and `shareLimit`.
- `packages/mcp-server/src/brief-sessions.ts`: `coarseAge`, `sessionsSection`, `steeringSection`, `handoffsSection`, `digestSection`, `worktreesSection`, `isFreshnessStale`, `lateSection`, and `composeLiveSections`. It consumes section types and `foldLine` from `packages/mcp-server/src/brief-profile.ts`.

## Contracts

- `distil` sorts by descending `created`, then descending `id`; skips `CLOSED_SUBJECT`, non-promoted kinds, and superseded `(kind, subject)` pairs; caps promotions at `PROMOTION_MAX`; namespaces non-empty subjects as `bb:<​boardId>:<​subject>`; truncates text at 3800 characters before appending a source footer.
- Blob digests must match 64 lowercase hexadecimal characters. `put` rejects non-`Uint8Array` input and oversized blobs; `get` recomputes SHA-256 and throws `BlobStoreError` with rule `corrupt` on mismatch. `LocalBlobStore` requires an absolute path without a `..` segment, creates directories with mode `0700`, writes through an exclusive temporary file, fsyncs, renames, writes files with mode `0600`, and refuses symlinked or non-regular paths. Missing local blobs return `null` or `false`.
- `DailyBudget` rejects negative, non-integer, or non-finite ceilings; ceiling `0` means unbounded. `hitRate` returns `null` when hits plus extractions is zero. Windows use inclusive start and exclusive end, support wrapping past midnight, and an empty window list is never in-window. `liveQueryAdmitted` and `interactiveAdmitted` always return `true`.
- Brief composition treats missing or empty sections as `""`, joins sections with `"\n\n"`, catches renderer or source failures, and records degraded sections or sources. `shedToBudget` never removes `frontier`; optional shedding follows `history`, `drift`, `burn`, `steering`. `effectiveBudgetMs` preserves non-positive budgets and otherwise clamps to gateway minus 300 ms.
- Causal walks cap depth at two hops, verify event hashes and `prev` linkage, require exact decision-key matches, return `broken` for failed verification, and return `unavailable` after read errors or deadline expiry. `fitBecauseUnits` keeps or drops each chain’s lines as a whole under its byte budget.
- Compact brief rendering clips lines, orders sections by `BRIEF_SECTION_PRIORITY`, drops whole lines from lowest-priority sections before cutting longer content, and reports omitted counts. Encoded sections are validated by Zod schemas, size limits, and encoding version before use.
- Live brief sections bound printed length, clip individual lines, route strings through redaction and line folding, filter stale or ineligible worktree rows, and race asynchronous reads against the caller-supplied deadline. Late sessions, handoffs, and worktrees become one-line notices; failed worktree reads also produce a notice, while other failed reads may omit the section.

## Connections

These files depend on sibling modules including `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-board.ts`, `packages/mcp-server/src/loop-clock.ts`, `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/loop-recall.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/deadline.ts`, `packages/mcp-server/src/session-context.ts`, and `packages/mcp-server/src/worktree-registry.ts`. They also use Node `crypto`, `fs/promises`, `fs`, and `path`, Bun hashing, `zod`, `@​substrate/observability`, and terminal-state data from the graph package. The S3 implementation receives an `S3Like` client and imports no S3 client itself.

## Review notes

Check deterministic ordering and tie-breaking in `distil`, percentile calculation, frontier classification, history sorting, and worktree sorting. Verify digest validation occurs before path or key construction, and test symlink, corruption, size-limit, prefix, and missing-object paths. Recheck gateway clamping, shed order, compact UTF-8 byte accounting, section-priority additions, causal deadline handling, and every fail-open branch so failures degrade output without inventing data.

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
