<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/48)","sourcesHash":"54e81f7afab4b461722faef3dac76bf431ba59af6e13195849e92c5d45739121","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (40/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a guarded executor for re-anchoring ledger hours after a cluster reset and the recall ranking, learning, feedback, provenance, and replay utilities used by memory search.

## Interface

- `packages/mcp-server/src/reanchor.ts`: exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `reasonOf`, `repairIdempotencyKey`, `ReanchorRunUsageError`, `ReanchorPlanError`, `REANCHOR_RUN_USAGE`, genesis and fee constants, and the `SavedPlan`, `ReanchorOptions`, `ReanchorDeps`, `ReanchorLock`, and `ReanchorResult` types. `executeReanchor` calls injected ledger, RPC, runner, substrate, notes, signer-set, and lock ports.
- `packages/mcp-server/src/recall-bandit.ts`: exports `chooseSourceWeights`, `applyReward`, `applyOutcome`, `sampleBeta`, `armKey`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Lua script strings, `BANDIT_PRIOR`, and deadline/state constants.
- `packages/mcp-server/src/recall-decay.ts`: exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and store/row types consumed through `RecallDecayStore`.
- `packages/mcp-server/src/recall-enhance.ts`: exports `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and static `namespaceOf`, plus `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`. The runtime calls injected Qdrant, embedding, concept, entry-resolution, utility, epoch, and clock dependencies.
- `packages/mcp-server/src/recall-feedback.ts`: exports `recallIdFor`, `recordIssuedRecall`, `writeRecallFeedback`, `feedbackMessage`, outcome constants, and store/request/reply types.
- `packages/mcp-server/src/recall-prefetch.ts`: exports `PredictivePrefetch` with `observe` and `stats`, `normalizeQuery`, publish/state constants, and Lua scripts.
- `packages/mcp-server/src/recall-provenance-export.ts`: exports `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, `recallRefsOfHits`, and size/count caps.
- `packages/mcp-server/src/recall-replay-producer.ts`: exports `recordedRecallOf` and `publishRecordedRecall`.
- `packages/mcp-server/src/recall-replay.ts`: exports `parseRecallRecord`, `rankUnder`, and `replayRecalls`.

## Contracts

`parseReanchorRunArgs` rejects duplicate, unknown, positional, `=`-style, and missing-value arguments; `--max-hours` defaults to 1 and is bounded by `MAX_HOURS_PER_RUN`. `parseSavedPlan` accepts only schema 1 dry-run plans, validates whole-hour timestamps, memo/root/count agreement, signatures, duplicate hours, and a single target genesis. `dryRunReanchor` takes no ports and sends nothing. `executeReanchor` returns `ReanchorResult` instead of throwing for refusals, checks genesis, signer, balance, surface, stored rows, and recomputed digests before acquiring the lock, then completes discovery before the first send. The lock is released in a `finally` block. Recorded or previously sent hours are adopted; sending uses the stored memo and requires a confirmed read-back matching memo, payer, signature status, and error state. It emits one `anchor.reanchor` note per completed hour and does not write the `anchors` table through its ledger port.

Bandit weights return the static mix when mode is `off`, when no outcomes exist, or below `minSamples`; `shadow` computes but returns the static mix, while `enforce` returns the Thompson-sampled mix with a per-source floor. Bandit and decay reads/writes are deadline-bounded and fail to the static mix, prior, or no penalty. `decayFactor` clamps negative ages to zero, returns 1 for non-finite age, and `loadRecallDecayState` returns null on failed or late reads while starting at most one background refresh per store.

`fuseRrf` merges by key or cross-list normalized text, preserving same-list text duplicates, and sorts by fused score, best rank, then key. `rerankHits` treats missing utility as 0.5 and preserves input order on ties. Query expansion caps terms, term length, and total query length. Both recall caches are bounded, TTL-checked, generation-checked, and semantic hits additionally require cosine at least `minCosine`. `RecallEnhanceRuntime.early`, `finish`, and `remember` catch failures and return or retain the caller's result; hybrid additions are capped at `HYBRID_MAX_ADDED`, and shadow hybrid without rerank returns the original merged result.

`writeRecallFeedback` refuses in order for disabled feedback, no write grant, missing store, store failure, and unknown recall. Prefetch does nothing unless enabled with a publish function, bounds successors, queue size, publish rate, and store deadlines. Provenance export refuses the whole export for invalid or oversize input rather than truncating it, including text, fields, or serialized bytes above caps and values altered by `redact`. Replay parsing returns null for malformed records; replay counts them as skipped.

## Connections

`packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `node:crypto`, `node:path`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`. Recall modules depend on `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/cache-adaptive.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/anda/wiring.ts`, `packages/mcp-server/src/anda/recall-compose.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-search.ts`, `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/vector-collections.ts`, and each other.

## Review notes

Check that every reanchor gate and discovery read still completes before the first runner send, that the lock spans discovery through recording, and that signer acceptance is evaluated at transaction block time. Verify memo comparisons remain byte-exact across v1 and v2, repair idempotency keys remain distinct for stale notes, and failures after a send do not trigger a resend. For recall changes, check cache namespace and generation inputs, deadline and fail-open paths, deterministic tie-breaking, feedback refusal order, prefetch bounds, and provenance refusal on redaction-altering or oversize values.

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

- `packages/mcp-server/src/reanchor.ts`
- `packages/mcp-server/src/recall-bandit.ts`
- `packages/mcp-server/src/recall-decay.ts`
- `packages/mcp-server/src/recall-enhance-runtime.ts`
- `packages/mcp-server/src/recall-enhance.ts`
- `packages/mcp-server/src/recall-feedback.ts`
- `packages/mcp-server/src/recall-prefetch.ts`
- `packages/mcp-server/src/recall-provenance-export.ts`
- `packages/mcp-server/src/recall-replay-producer.ts`
- `packages/mcp-server/src/recall-replay.ts`
