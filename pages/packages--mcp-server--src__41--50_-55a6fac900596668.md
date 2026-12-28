<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/50)","sourcesHash":"b09b0b5f36af2846c35d6a0fc9274322601a032c1f13e9ae194b25abf364eac9","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (41/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the guarded Solana re-anchor executor and the adaptive weighting, decay, fusion, caching, feedback, prefetch, provenance, and replay logic for memory recall.

## Interface

- `packages/mcp-server/src/reanchor.ts` exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `REANCHOR_RUN_USAGE`, `ReanchorRunUsageError`, `ReanchorPlanError`, genesis constants, `SEND_FEE_LAMPORTS`, `DISCOVERY_PAGE_SIZE`, `DISCOVERY_MAX_PAGES`, `SEND_SETTLE_MINUTES`, and the `SavedPlan`, `ReanchorOptions`, `ReanchorDeps`, `ReanchorLock`, and `ReanchorResult` types. `executeReanchor` calls `dryRunReanchor` when `options.execute` is false.
- `packages/mcp-server/src/recall-bandit.ts` exports `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, `applyReward`, `applyOutcome`, `sampleBeta`, `armKey`, `BANDIT_PRIOR`, `BANDIT_STATE_KEY`, the three Lua scripts, and `BANDIT_READ_DEADLINE_MS`.
- `packages/mcp-server/src/recall-decay.ts` exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and the `DecayClass`, `DecayPenalty`, `RecallDecayRow`, `RecallDecayRefresh`, and `RecallDecayStore` types.
- `packages/mcp-server/src/recall-enhance.ts` exports `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, `explainOrder`, `RRF_K`, and expansion limits. `packages/mcp-server/src/recall-enhance-runtime.ts` exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and static `namespaceOf`, plus `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts` exports `recallIdFor`, `recordIssuedRecall`, `writeRecallFeedback`, `feedbackMessage`, `RECALL_FEEDBACK_OUTCOMES`, and `RECALL_FEEDBACK_SUBJECT`. `packages/mcp-server/src/recall-prefetch.ts` exports `PredictivePrefetch`, `normalizeQuery`, `PREFETCH_SUBJECT`, and publish, queue, TTL, and deadline constants.
- `packages/mcp-server/src/recall-provenance-export.ts` exports `exportRecallProvenance`, `recallContentHash`, `withProvenanceExport`, and `recallRefsOfHits`. `packages/mcp-server/src/recall-replay-producer.ts` exports `recordedRecallOf` and `publishRecordedRecall`; `packages/mcp-server/src/recall-replay.ts` exports `parseRecallRecord`, `joinVerdicts`, `rankUnder`, and `replayRecalls`.

## Contracts

- `executeReanchor` in `packages/mcp-server/src/reanchor.ts` runs genesis, signer, balance, surface, per-hour digest, previous-signature, recorded-note, and earlier-send checks before the first `sendMemo` call; it acquires `deps.lock` before discovery and releases it in `finally`. Refusals are returned as `ReanchorResult` with `code: 1` and a `RefusalCode`, not thrown. `dryRunReanchor` takes no ports and returns `sent: 0`. Sends are capped by `options.maxHours` and `MAX_HOURS_PER_RUN`; adopted hours do not consume that cap in the send branch. A stored note failure after a send throws `store-failed` with the payload in the message.
- `parseSavedPlan` requires schema `1`, `dry_run: true`, hour-aligned `period_start_ms`, `period_start` equal to `hourIso(period_start_ms)`, 64-hex `root`, positive `event_count`, a memo parsing to the same period/root/count, and `target_genesis` equal to the observed genesis; duplicate hours are rejected and hours are sorted ascending.
- In `packages/mcp-server/src/recall-bandit.ts`, `chooseSourceWeights` returns the static mix for mode `off`, zero observations, or fewer than `minSamples`; `shadow` computes the sampled mix but returns the static mix. `loadBanditArms` and `recordBanditReward` bound store calls with `settleWithin` at `BANDIT_READ_DEADLINE_MS` and log failures instead of throwing. Snapshot seeding uses `BANDIT_SEED_SCRIPT` with `HSETNX`.
- `decayFactor` in `packages/mcp-server/src/recall-decay.ts` returns `1` for non-finite age and clamps negative age to zero; `decayFactorOf` returns `1` when kind, created time, parsed date, or class state is missing. `loadRecallDecayState` returns `null` on a failed or late read and starts at most one background refresh per store via a `WeakMap`.
- `SemanticRecallCache.get` in `packages/mcp-server/src/recall-enhance.ts` requires matching namespace key, generation, unexpired entry, and cosine at or above `minCosine`; both caches evict oldest entries beyond capacity. `RecallEnhanceRuntime.early`, `finish`, and `remember` in `packages/mcp-server/src/recall-enhance-runtime.ts` catch exceptions and return the caller's result or an unserved context.
- `writeRecallFeedback` in `packages/mcp-server/src/recall-feedback.ts` checks `enabled`, writer grant, and non-null store in that order before calling `recordRecallFeedback`. `exportRecallProvenance` in `packages/mcp-server/src/recall-provenance-export.ts` returns `{ ok: false }` for oversize or invalid input instead of truncating. `PredictivePrefetch.observe` returns without store calls when disabled or when `publish` is null.

## Connections

- `packages/mcp-server/src/reanchor.ts` imports from `@​substrate/ledger`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`; all ledger, RPC, runner, substrate, notes, signer-set, and lock access goes through `ReanchorDeps`.
- `packages/mcp-server/src/recall-bandit.ts` depends on `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/anda/reliability.ts`, and `packages/mcp-server/src/recall-feedback.ts`. `packages/mcp-server/src/recall-decay.ts` depends only on `MEMORY_KINDS` from `packages/mcp-server/src/types.ts` in the given source.
- `packages/mcp-server/src/recall-enhance-runtime.ts` imports `packages/mcp-server/src/dataplane-router.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/vector-collections.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/recall-enhance.ts`. `packages/mcp-server/src/recall-enhance.ts` imports `packages/mcp-server/src/anda/wiring.ts`, `packages/mcp-server/src/env-flag.ts`, and `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/recall-prefetch.ts` uses `CacheScriptPort`, `countOf`, and `settleWithinMs` from `packages/mcp-server/src/cache-adaptive.ts`. `packages/mcp-server/src/recall-provenance-export.ts` uses `normalizeText` from `packages/mcp-server/src/anda/recall-compose.ts` and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/recall-replay-producer.ts` uses `packages/mcp-server/src/planes/redpanda.ts`, `recallIdFor` from `packages/mcp-server/src/recall-feedback.ts`, and types from `packages/mcp-server/src/recall-replay.ts`, which imports `RRF_K` from `packages/mcp-server/src/recall-enhance.ts`.

## Review notes

- For `packages/mcp-server/src/reanchor.ts`, check that any new check is placed before the first `sendMemo` call or is explicitly a send/read-back/note failure, that `lock.release()` still runs on every exit after acquisition, that `recordedSignature` still uses only the newest bound note, and that discovery still refuses on page-cap or unreadable pages rather than treating them as absence.
- For `packages/mcp-server/src/recall-bandit.ts`, check field ordering in `BANDIT_READ_SCRIPT`, `BANDIT_RECORD_SCRIPT`, and `counterFields`, and that `massOf` still rejects non-finite or negative masses. For `packages/mcp-server/src/recall-decay.ts`, check that `refreshInBackground` still deletes its `WeakMap` entry after settling.
- For `packages/mcp-server/src/recall-enhance.ts`, check `fuseRrf` identity handling across key and normalized-text aliases and its total ordering; for `packages/mcp-server/src/recall-enhance-runtime.ts`, check that cached answers are revalidated through `resolveEntries` and `grantedToCaller` before `semHits` increments.
- For `packages/mcp-server/src/recall-provenance-export.ts`, check that text length is bounded before `redact` and hashing, and that serialized byte size is measured after building `out`. For `packages/mcp-server/src/recall-replay.ts`, check that `parseRecallRecord` still rejects empty rank maps and non-positive-integer ranks.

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
