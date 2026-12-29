<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/51)","sourcesHash":"29baab1b36c1c63e40668ead3e19386fb92001b293a39ad83beb828b867cff43","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (42/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements guarded Solana re-anchoring after a devnet reset and the learning, ranking, caching, feedback, prefetch, provenance, and replay utilities used by memory recall.

## Interface

- `packages/mcp-server/src/reanchor.ts`: exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `ReanchorRunUsageError`, `ReanchorPlanError`, genesis constants, `SEND_FEE_LAMPORTS`, `DISCOVERY_PAGE_SIZE`, `DISCOVERY_MAX_PAGES`, and `SEND_SETTLE_MINUTES`. Injected ports are `ReanchorDeps` (`ledger`, `rpc`, `runner`, `substrate`, `notes`, `signers`, `lock`) and `ReanchorLock`.
- `packages/mcp-server/src/recall-bandit.ts`: exports `armKey`, `applyReward`, `applyOutcome`, `sampleBeta`, `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Lua scripts, `BANDIT_PRIOR`, and `BANDIT_READ_DEADLINE_MS`.
- `packages/mcp-server/src/recall-decay.ts`: exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and `RecallDecayStore`.
- `packages/mcp-server/src/recall-enhance.ts`: exports `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and `namespaceOf`, plus `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts`: exports `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, and `writeRecallFeedback`.
- `packages/mcp-server/src/recall-prefetch.ts`: exports `PredictivePrefetch` with `observe` and `stats`, its `normalizeQuery`, subjects, scripts, and rate/cap constants.
- `packages/mcp-server/src/recall-provenance-export.ts`: exports `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, and `recallRefsOfHits`.
- `packages/mcp-server/src/recall-replay-producer.ts`: exports `recordedRecallOf` and `publishRecordedRecall`; `packages/mcp-server/src/recall-replay.ts` exports `parseRecallRecord`, `joinVerdicts`, `rankUnder`, and `replayRecalls`.

## Contracts

- `dryRunReanchor` takes no ports and returns `sent: 0`. `executeReanchor` never throws for handled failures; it returns `code: 1` with a `RefusalCode`. All gates in `checkGates`, `checkHour`, `checkPreviousAbsent`, `recordedSignature`, `listEarlierSends`, and `confirmEarlierSend` complete before the first `sendMemo`; the lock is held across discovery, sending, and `recordReanchor`, and released in `finally`. The `anchors` row is only read; recording is via `substrate.emit`. Sends are capped by `maxHours`; already-recorded or earlier sends are adopted, not resent.
- `parseSavedPlan` requires schema 1, `dry_run: true`, consistent hour/root/count/memo/signature/genesis fields, no duplicate hours, and sorts ascending.
- Bandit, decay, enhance-runtime, and prefetch paths fail open on store/RPC errors or deadlines: bandit serves prior/static weights, decay returns `null`, runtime returns the caller's merged result, prefetch publishes nothing. `chooseSourceWeights` returns static weights for `off`, zero observations, or fewer than `minSamples`.
- `writeRecallFeedback` refuses in order: disabled, not granted, missing store, store error, then `unknown-recall`; repeats return `stored: false`.
- `exportRecallProvenance` refuses the whole export on invalid or oversize input (50 sources, 256-char fields, 16,384 bytes, 65,536-char text) and never truncates.
- `parseRecallRecord` returns `null` for malformed records; `replayRecalls` counts them as `skipped`.

## Connections

- `packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`.
- Bandit/decay depend on `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/recall-feedback.ts`, and `packages/mcp-server/src/types.ts`.
- Enhance files depend on `packages/mcp-server/src/recall-enhance.ts`, `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/vector-collections.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/dataplane-router.ts`.
- Prefetch depends on `packages/mcp-server/src/cache-adaptive.ts`; provenance on `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/redact.ts`; replay producer/consumer share `recallIdFor` and the `RecordedRecall` shape.

## Review notes

- Check refusal ordering and that no `runner` call precedes lock acquisition, signer-set validation, digest verification, and complete discovery; check `repairIdempotencyKey` use only for stale-note repairs.
- Check deadline wrappers, single-flight decay refresh, and cache generation/TTL checks in `SemanticRecallCache`, `NegativeRecallMemory`, and `RecallEnhanceRuntime.early` revalidation.
- Check deterministic tie-breaking in `fuseRrf`, `rankUnder`, and prefetch ranking, and that parity/feedback rewards stay within `[0, 1]`.
- Check provenance field validation is refuse-not-trim and replay joins use the same `recallIdFor` inputs as feedback.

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
