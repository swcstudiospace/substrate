<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/50)","sourcesHash":"a5f4e2000e639c7996c29c5525b290ed2945d039a3f1b89e8c73f23c130bb9b9","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts","packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure, mostly side-effect-free helpers for programme blackboards, content-addressed blobs, bridge and brief budgets, causal recall, loop brief composition, brief profiles, recall intent routing, and live brief sections.

## Interface

- `packages/mcp-server/src/blackboard.ts`: `parseBlackboardMode`, `isBlackboardKind`, `distil`, `BLACKBOARD_MODES`, `BLACKBOARD_KINDS`, `PROMOTED_KINDS`, `CLOSED_SUBJECT`, `BLACKBOARD_READ_MAX`, `PROMOTION_MAX`, and types `BlackboardMode`, `BlackboardKind`, `Promotion`, `Distillation`.
- `packages/mcp-server/src/blob-store.ts`: `BlobStore`, `BlobStoreError`, `BlobStoreRule`, `DEFAULT_MAX_BLOB_BYTES`, `sha256Digest`, `assertDigest`, `LocalBlobStore`, `LocalBlobStoreOptions`. `packages/mcp-server/src/blob-store-s3.ts`: `S3Like`, `S3BlobStoreOptions`, `normalizePrefix`, `S3BlobStore`, implementing the same `BlobStore` verbs `put`, `get`, `has`, `remove`.
- `packages/mcp-server/src/bridge-budget.ts`: `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `DailyBudget`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, `renderBudgetPanel`, `EXTRACT_CACHE_PREFIX`, `BUDGET_PANEL_LABELS`, and snapshot/counter types.
- `packages/mcp-server/src/brief-budget.ts`: `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, `receiveBriefWithinGateway`, section-order and gateway constants, and timing/record types.
- `packages/mcp-server/src/brief-causal.ts`: `buildCausalChain`, `renderBecauseLines`, `fitBecauseUnits`, `CAUSAL_MAX_HOPS`, `MAX_BECAUSE_BYTES`, `CAUSAL_MAX_ROOTS`, `CAUSAL_DEADLINE_MS`, and root/node/chain/reader types.
- `packages/mcp-server/src/brief-loop-compose.ts`: `composeBriefSections`, `composeGraphLoopBrief`, `historySection`, `burnSection`, `htilSection`, `driftSection`, section titles, `DEFAULT_GRAPH_BRIEF_BUDGET_MS`, and input/result types. `packages/mcp-server/src/brief-loop-frontier.ts`: `frontierSection`, `FRONTIER_TITLE`. `packages/mcp-server/src/brief-loop-recall.ts`: `loopRecallSection`, `composeLoopRecallSection`, `LOOP_RECALL_TITLE`.
- `packages/mcp-server/src/brief-profile.ts`: `BRIEF_SECTION_PRIORITY`, `loadBriefProfileConfig`, `briefProfileConfigWarnings`, `parseBriefProfile`, `resolveBriefProfile`, `utf8Bytes`, `renderFullBrief`, `briefStateLine`, `foldLine`, `clipBytes`, `renderCompactBrief`, `encodeSections`, `parseSections`, `decodeSections`, compact defaults, and section/item/config types.
- `packages/mcp-server/src/brief-recall-intent.ts`: `classifyIntent`, `staticSourceMix`, `shareLimit`, `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`, `DEFAULT_ROUTED_LIMIT`, `BANDIT_READ_MS`, and intent/mix types.
- `packages/mcp-server/src/brief-sessions.ts`: `coarseAge`, `sessionsSection`, `isFreshnessStale`, `steeringSection`, `handoffsSection`, `digestSection`, `worktreesSection`, `lateSection`, `composeLiveSections`, section limits, and input/row/source types. Internal calls shown include `composeGraphLoopBrief` calling frontier, history, steering, burn, drift, and HTIL renderers, and `composeLiveSections` calling the session-section builders.

## Contracts

- `distil` sorts by `created` descending then `id` descending, counts marker, non-promoted, superseded, and over-cap skips, promotes at most `PROMOTION_MAX`, namespaces subjects as `bb:<​boardId>:<​subject>` or `null`, truncates text at 3800 characters before appending a source footer, and sets `truncated` accordingly. `parseBlackboardMode` returns `off` except for trimmed lower-case `shadow` or `enforce`.
- Blob digests must match 64 lowercase hex characters via `assertDigest`. `put` rejects non-`Uint8Array` and oversize input with `BlobStoreError`; `get` recomputes SHA-256 and throws `corrupt` on mismatch, returning `null` only for absence in the shown paths. `LocalBlobStore` requires a non-empty absolute path without NUL or `..`, creates directories, rejects symlink or non-directory shard paths and symlink or non-file blob paths, writes via exclusive temp file, chmod, sync, rename, and directory sync. `S3BlobStore` validates prefixes with `normalizePrefix`, always writes on `put`, and wraps client failures as `io` with cause.
- `DailyBudget` rejects non-integer or negative ceilings; ceiling `0` means `isIndexingPaused` is false. `hitRate` returns `null` when hits plus extractions is zero. `renderBudgetPanel` renders state words without numbers for `loading`, `empty`, and `error`, except an optional first-line error reason.
- Brief budgeting clamps positive budgets to `gatewayMs - GATEWAY_RESERVE_MS`, treats budget at or below zero as no shedding, never sheds `frontier`, sheds optional sections in `history`, `drift`, `burn`, `steering` order, converts throwing section renderers to empty sections with `failedSections`, and still returns text plus a shed marker from `composeBudgetedBrief`.
- Causal walks cap depth at `CAUSAL_MAX_HOPS`, verify event hash format and `eventHash`, check `prev` and decision idempotency-key equality, return `broken` with nodes verified so far, and convert read errors or deadline expiry to `unavailable`; `buildCausalChain` does not throw in the shown code. `fitBecauseUnits` keeps whole units within a UTF-8 byte budget.
- Loop composition returns empty strings for null or empty frontier/history/burn/HTIL/drift inputs where shown, labels throwing sources as degraded, records `failedSources`, measures latency with the injected clock, and appends an over-budget line instead of throwing. Frontier classifies non-terminal nodes as ready when all `depends` targets are terminal or unknown, otherwise blocked.
- Profile config loading does not throw for malformed environment values; it falls back or clamps with warnings. `parseBriefProfile` rejects values other than exactly `full` or `compact`, except `undefined` or `null`. `renderCompactBrief` sorts nodes by rank, caps node count, clips lines, drops whole lowest-priority units before cutting bytes, and always applies the final byte cap. `decodeSections` returns `null` for non-strings, oversize strings, parse failures, or schema mismatches.
- Intent classification scores fixed regex features, breaks ties by the shown priority order, returns `factual` with confidence `0` when nothing matches, and `shareLimit` returns `0` for non-positive share else at least `1`.
- Live sections bound printed sections to `BRIEF_SESSIONS_SECTION_MAX_CHARS`, redact and fold strings in the shown clipping helpers, return `null` for several empty inputs, race asynchronous sources through the injected `race`, substitute `lateSection` for some late reads, and add a failure note for failed worktree reads.

## Connections

- `packages/mcp-server/src/blackboard.ts` depends only on `MemoryEntry` from `packages/mcp-server/src/types.ts` in the shown import.
- `packages/mcp-server/src/blob-store-s3.ts` imports digest, error, limit, and `BlobStore` symbols from `packages/mcp-server/src/blob-store.ts`; the latter uses Node crypto, filesystem, and path modules and `Bun.CryptoHasher`.
- `packages/mcp-server/src/bridge-budget.ts` uses `createHash` from `node:crypto` and an injected `Map`-shaped store.
- `packages/mcp-server/src/brief-budget.ts` imports `DEFAULT_GRAPH_BRIEF_BUDGET_MS` from `packages/mcp-server/src/brief-loop-compose.ts` and `frontierCacheKey` from `packages/mcp-server/src/loop-hotstate.ts`.
- `packages/mcp-server/src/brief-causal.ts` imports `utf8Bytes`, `eventHash`, ledger/decision types, and `SubstrateEvent` from sibling modules shown in its imports.
- `packages/mcp-server/src/brief-loop-compose.ts` imports from `packages/mcp-server/src/brief-loop-frontier.ts`, `packages/mcp-server/src/loop-board.ts`, and `packages/mcp-server/src/loop-clock.ts`; `packages/mcp-server/src/brief-loop-frontier.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts`; `packages/mcp-server/src/brief-loop-recall.ts` imports `RecallPack` from `packages/mcp-server/src/loop-recall.ts`.
- `packages/mcp-server/src/brief-profile.ts` imports observability profile symbols, `zod`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/brief-sessions.ts` imports from `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/deadline.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-context.ts`, and `packages/mcp-server/src/worktree-registry.ts`.

## Review notes

- Check any change to sort keys, caps, shed order, section priority, window boundary inclusivity, or byte-versus-character clipping, because outputs are deterministic text and counts.
- Check digest validation before every filesystem path or S3 key construction, symlink handling, temp-file exclusivity, and whether errors are wrapped, returned as `null`, converted to `unavailable`, or rendered as degraded sections.
- Check redacted or folded fields in `packages/mcp-server/src/brief-sessions.ts` when adding inputs, and check idempotency keys, subject namespacing, and skipped-count accounting in `packages/mcp-server/src/blackboard.ts` when changing promotion rules.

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
