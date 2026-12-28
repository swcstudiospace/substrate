<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/50)","sourcesHash":"1306d2c9236215a30734e935829c55919d1254c2fe606c3bece5398cfcdb40f6","sourceSha":"1705940324a6a93fd0fd96ca9bfb325bfe9ae6bd","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (41/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements guarded Solana re-anchoring after a devnet reset and adaptive weighting, decay, fusion, caching, prefetch, provenance, and replay for memory recall.

## Interface

- `packages/mcp-server/src/reanchor.ts`: `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, plus `ReanchorDeps`, `ReanchorResult`, `RefusalCode`, and usage/genesis/fee/discovery constants. `executeReanchor` is the only function there that can invoke the injected `runner` or `substrate.emit`.
- `packages/mcp-server/src/recall-bandit.ts`: `armKey`, `applyReward`, `applyOutcome`, `sampleBeta`, `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, and Lua script/prior/key constants.
- `packages/mcp-server/src/recall-decay.ts`: `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, and decay timing/utility constants.
- `packages/mcp-server/src/recall-enhance.ts`: `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: `RecallEnhanceRuntime` with `namespaceOf`, `stats`, `early`, `remember`, `finish`.
- `packages/mcp-server/src/recall-feedback.ts`: `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, `writeRecallFeedback`.
- `packages/mcp-server/src/recall-prefetch.ts`: `PredictivePrefetch` with `observe` and `stats`, plus `normalizeQuery`.
- `packages/mcp-server/src/recall-provenance-export.ts`: `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, `recallRefsOfHits`.
- `packages/mcp-server/src/recall-replay-producer.ts`: `recordedRecallOf`, `publishRecordedRecall`. `packages/mcp-server/src/recall-replay.ts`: `parseRecallRecord`, `joinVerdicts`, `rankUnder`, `replayRecalls`.

## Contracts

- `packages/mcp-server/src/reanchor.ts`: `dryRunReanchor` takes no ports and only formats lines. `executeReanchor` never throws; refusals return `code: 1` with a `RefusalCode`. Argument and plan parsing reject duplicate/unknown flags, non-hour-aligned or duplicate hours, malformed roots/signatures/genesis, and memo/period/root/count disagreement. Execution checks genesis, signer, balance, surface, stored rows, and recomputed digests before acquiring the lock; then checks previous-signature absence, recorded notes, and earlier sends before sending. It caps sends at `maxHours`/`MAX_HOURS_PER_RUN`, never writes the `anchors` table via its deps, and releases the lock in `finally`.
- `packages/mcp-server/src/recall-bandit.ts`: mode `off` returns/writes nothing; `shadow` returns static weights; below `minSamples` all modes return static weights. Reads/writes use `BANDIT_READ_DEADLINE_MS`; malformed or failed state falls back to snapshot or empty arms.
- `packages/mcp-server/src/recall-decay.ts`: missing kind/created state or non-finite age yields factor `1`; failed/late reads return `null`; stale state triggers single-flight background refresh per store.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: `early`, `remember`, and `finish` catch errors and return the caller's result or empty continuation; hybrid additions are capped by `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts`: `writeRecallFeedback` refuses in order `feedback-disabled`, `not-granted`, `store-unavailable`, `unknown-recall`; `recordIssuedRecall` converts store failure to `recorded: false`.
- `packages/mcp-server/src/recall-prefetch.ts`: disabled or publish-less instances do no store work; queue, successor, rate, and deadline bounds drop or skip work instead of throwing.
- `packages/mcp-server/src/recall-provenance-export.ts`: invalid or oversize input returns `{ ok: false }` for the whole export; identity fields and text that `redact` would alter are rejected.
- `packages/mcp-server/src/recall-replay.ts`: unparseable records are counted as `skipped`; `packages/mcp-server/src/recall-replay-producer.ts` returns `null` for empty entry lists and maps publish failures to `"failed"`/`"skipped"` without throwing.

## Connections

`packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts` through injected ports. `packages/mcp-server/src/recall-bandit.ts` uses `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/anda/reliability.ts`, and `packages/mcp-server/src/recall-feedback.ts`. `packages/mcp-server/src/recall-enhance-runtime.ts` wraps `packages/mcp-server/src/recall-enhance.ts` and calls Qdrant/embed/concept/resolve callbacks. `packages/mcp-server/src/recall-replay-producer.ts` reuses `recallIdFor` from `packages/mcp-server/src/recall-feedback.ts` and record types from `packages/mcp-server/src/recall-replay.ts`, which imports `RRF_K` from `packages/mcp-server/src/recall-enhance.ts`.

## Review notes

Check gate ordering and lock scope in `packages/mcp-server/src/reanchor.ts` so no send precedes discovery; check idempotency-key changes against stale-note repair. Check deadline, malformed-reply, and seeding paths in `packages/mcp-server/src/recall-bandit.ts` and `packages/mcp-server/src/recall-decay.ts`. Check cache revalidation, grant filtering, and hybrid/shadow accounting in `packages/mcp-server/src/recall-enhance-runtime.ts`. Check caps and refusal reasons in `packages/mcp-server/src/recall-provenance-export.ts`, and deterministic tie-breaking in `packages/mcp-server/src/recall-enhance.ts` and `packages/mcp-server/src/recall-replay.ts`.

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
