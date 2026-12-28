<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/48)","sourcesHash":"3ca327cf11eb2a8c6f070aab948e2c06b98cf93930d84571881e350fe783d452","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/reanchor-run.ts","packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts"]} -->
# packages/mcp-server/src (40/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements guarded Solana re-anchoring after a devnet reset and optional learning, decay, enhancement, feedback, prefetch, and provenance logic around memory recall.

## Interface

- `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, `REANCHOR_LOCK_NAME`, and CLI dependency/result types. Its `import.meta.main` block calls `runReanchorCli(process.argv.slice(2), …)` with a filesystem plan reader and `openRealContext`.
- `packages/mcp-server/src/reanchor.ts` exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, genesis/fee/discovery constants, refusal/result/dependency types, and `ReanchorRunUsageError`/`ReanchorPlanError`. `runReanchorCli` calls the parsers, then `dryRunReanchor` or, when executing, injected `open` followed by `executeReanchor`.
- `packages/mcp-server/src/recall-bandit.ts` exports `chooseSourceWeights`, `applyReward`, `applyOutcome`, `sampleBeta`, `armKey`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Beta/state constants, Lua scripts, and cache/snapshot port types.
- `packages/mcp-server/src/recall-decay.ts` exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and `RecallDecayStore`/row types.
- `packages/mcp-server/src/recall-enhance.ts` exports settings loading, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`. `packages/mcp-server/src/recall-enhance-runtime.ts` exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and `namespaceOf`, plus hybrid bounds.
- `packages/mcp-server/src/recall-feedback.ts` exports `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, `writeRecallFeedback`, outcomes, and store/policy types. `packages/mcp-server/src/recall-prefetch.ts` exports `PredictivePrefetch` (`observe`, `stats`), `normalizeQuery`, scripts, subjects, and limits. `packages/mcp-server/src/recall-provenance-export.ts` exports `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, `recallRefsOfHits`, and size caps.

## Contracts

`parseReanchorRunArgs` rejects duplicate, unknown, positional, `--flag=value`, and missing-value forms; `--max-hours` must be 1..`MAX_HOURS_PER_RUN`. `parseSavedPlan` requires schema 1, `dry_run: true`, consistent hour/root/count/memo/signature/genesis fields, and unique sorted hours; an empty plan may have `observed_genesis: null`. `dryRunReanchor` constructs output without injected ports. `executeReanchor` returns code 1 with `[reanchor] REFUSED <​code>` for closed `RefusalCode` values rather than throwing for handled refusals; it performs gate checks and discovery for all hours before sends, caps sends, adopts recorded or earlier sends, calls `substrate.emit` for notes, and does not call an `anchors`-writing ledger method. `fileLock` creates the lock with `wx`, breaks it only for a dead recorded pid or an unreadable lock older than `LOCK_STALE_MS`, and releases only if file contents still match its own text.

Bandit, decay, enhance-runtime, and prefetch reads/writes are bounded by explicit deadlines and generally fail by returning static/prior/caller data, logging, or doing nothing; `chooseSourceWeights` returns static weights for `off`, zero observations, or below `minSamples`. `writeRecallFeedback` refuses in order: disabled, not granted, missing store, store failure, then `unknown-recall`; repeats return `stored: false`. `exportRecallProvenance` refuses the whole export for invalid or oversize input instead of truncating; fields with surrounding whitespace or values changed by `redact` are invalid, and blank `ref` is omitted.

## Connections

The reanchor files depend on `@​substrate/ledger`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, and `packages/mcp-server/src/reanchor-plan.ts`. Recall modules depend on injected cache, snapshot, index, Qdrant, embedding, concept, entry-resolution, and publish ports, plus types/helpers from `brief-recall-intent.ts`, `cache.ts`, `cache-adaptive.ts`, `memory-policy.ts`, `memory-search.ts`, `types.ts`, `anda/*`, `planes/*`, and `redact.ts`.

## Review notes

Check that new reanchor refusals remain closed codes, occur before the first send when read-only, preserve stale-note repair idempotency, and keep lock release content-checked. Check recall changes preserve deadline/fail-open behavior, static-weight fallbacks, grant and issued-recall checks, queue/token bounds, cache generation/namespace keys, and provenance refuse-whole behavior.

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
