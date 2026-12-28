<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/49)","sourcesHash":"3ca327cf11eb2a8c6f070aab948e2c06b98cf93930d84571881e350fe783d452","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/reanchor-run.ts","packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts"]} -->
# packages/mcp-server/src (40/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements guarded Solana devnet re-anchoring after a reset and optional, fail-open recall ranking, feedback, and provenance features.

## Interface

- `packages/mcp-server/src/reanchor.ts` exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `RefusalCode`, `ReanchorDeps`, `ReanchorOptions`, `SavedPlan`, and genesis, fee, and discovery constants.
- `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, and `REANCHOR_LOCK_NAME`; its `import.meta.main` block calls `runReanchorCli` with filesystem `readPlan` and `openRealContext`.
- `packages/mcp-server/src/recall-bandit.ts` exports `chooseSourceWeights`, `applyReward`, `applyOutcome`, `sampleBeta`, `armKey`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Lua scripts, and `BANDIT_READ_DEADLINE_MS`.
- `packages/mcp-server/src/recall-decay.ts` exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, and decay constants.
- `packages/mcp-server/src/recall-enhance.ts` exports `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts` exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and `namespaceOf`, plus `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts` exports `recallIdFor`, `recordIssuedRecall`, `writeRecallFeedback`, `feedbackMessage`, `RECALL_FEEDBACK_OUTCOMES`, and `RECALL_FEEDBACK_SUBJECT`.
- `packages/mcp-server/src/recall-prefetch.ts` exports `PredictivePrefetch` with `observe` and `stats`, `normalizeQuery`, publish and store constants, and Lua scripts.
- `packages/mcp-server/src/recall-provenance-export.ts` exports `exportRecallProvenance`, `recallContentHash`, `withProvenanceExport`, `recallRefsOfHits`, and size caps.

## Contracts

`reanchor.ts` defaults to a pure dry run. `executeReanchor` checks genesis, signer, balance, surface, stored rows, and recomputed digests before acquiring the lock, then performs discovery before any send; refusals return code `1` with a closed `RefusalCode`. It sends at most `maxHours`, adopts already-recorded or earlier-sent hours, emits one `anchor.reanchor` note per completed hour via `substrate.emit`, and never calls a write on the `anchors` table in the shown code. `reanchor-run.ts` maps usage, plan, and configuration failures to exit `2`, refusals and send or record failures to `1`, and success to `0`; an empty plan exits `0` without calling `open`. `fileLock` creates the lock exclusively, never breaks a lock with a live pid, breaks an unreadable lock only after `LOCK_STALE_MS`, and releases only if file contents still match its own text.

`recall-bandit.ts` returns the static mix when mode is `off`, when total observations are zero, or below `minSamples`; `shadow` computes but does not return the sampled mix, `enforce` returns it. Reads and writes bounded by `BANDIT_READ_DEADLINE_MS` fail to logged fallback behavior. `recall-decay.ts` returns factors in `(0,1]`, returns `1` for missing or unparseable metadata, returns `null` state on failed or late reads, and refreshes stale state in the background single-flight per store. `recall-enhance-runtime.ts` catches faults in `early`, `finish`, and `remember` and returns the caller's result; `recall-enhance.ts` caches require matching namespace, generation, TTL, and for the semantic cache, cosine at or above the configured minimum. `recall-feedback.ts` refuses in order for disabled flag, missing grant, missing store, then unknown recall, and reports repeats with `stored: false`. `recall-prefetch.ts` does no store or publish work when disabled or when publish is `null`, and bounds successors, queue size, and publish rate. `recall-provenance-export.ts` refuses the whole export with `oversize` or `invalid` instead of truncating when caps or field, text, or redaction checks fail.

## Connections

`packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `anchor-verify-deps.ts`, `anchor.ts`, `greptime.ts`, `reanchor-plan.ts`, `redact.ts`, `service.ts`, and `types.ts`. `packages/mcp-server/src/reanchor-run.ts` depends on `@​substrate/ledger` for `createRpc` and `execFileRunner`, plus `config.ts`, `anchor-verify-deps.ts`, `greptime.ts`, and `service.ts`. Recall modules depend on `brief-recall-intent.ts`, `cache.ts` or `cache-adaptive.ts`, `anda/reliability.ts`, `anda/wiring.ts`, `anda/recall-compose.ts`, `memory-policy.ts`, `memory-search.ts`, `planes/qdrant.ts`, `vector-collections.ts`, `types.ts`, and `redact.ts` as shown in each file's imports.

## Review notes

Check that re-anchor gates remain entirely before the first `runner` send except send, read-back, and note failures; that v1 and v2 memo and heads-root comparisons stay byte-exact; that signer acceptance uses transaction block time; that discovery paging, page caps, and stale-note repair idempotency are preserved; and that `reasonOf` output stays redacted. For recall changes, check mode and `minSamples` gating, script argument order, deadline and malformed-reply handling, cache namespace and generation invalidation, feedback grant and issued-recall checks, prefetch token-bucket and queue bounds, and provenance fail-closed caps.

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

- `packages/mcp-server/src/reanchor-run.ts`
- `packages/mcp-server/src/reanchor.ts`
- `packages/mcp-server/src/recall-bandit.ts`
- `packages/mcp-server/src/recall-decay.ts`
- `packages/mcp-server/src/recall-enhance-runtime.ts`
- `packages/mcp-server/src/recall-enhance.ts`
- `packages/mcp-server/src/recall-feedback.ts`
- `packages/mcp-server/src/recall-prefetch.ts`
- `packages/mcp-server/src/recall-provenance-export.ts`
