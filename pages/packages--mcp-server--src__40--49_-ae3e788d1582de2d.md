<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/49)","sourcesHash":"9cb1dbdc8840959b8ae402a1da3ff0e8c1aa111f3a7ea8d96a780e9d69ddbb7f","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/reanchor-run.ts","packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts"]} -->
# packages/mcp-server/src (40/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements guarded re-anchoring of stored hourly anchors onto a reset Solana cluster and adaptive, feedback-driven weighting, decay, enhancement, prefetch, and provenance for memory recall.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/reanchor-run.ts`: `runReanchorCli(argv, deps)` is called by its `import.meta.main` block with a filesystem `readPlan` and `openRealContext`; it calls `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, and `executeReanchor`. It also exports `openRealContext`, `fileLock`, `reanchorLockPath`, `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, `REANCHOR_LOCK_NAME`, and the CLI/deps types.
- `packages/mcp-server/src/reanchor.ts`: `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `MAINNET_BETA_GENESIS_HASH`, `TESTNET_GENESIS_HASH`, `SEND_FEE_LAMPORTS`, `DISCOVERY_PAGE_SIZE`, `DISCOVERY_MAX_PAGES`, `SEND_SETTLE_MINUTES`, `REANCHOR_RUN_USAGE`, error classes, and plan/deps/result types. No external caller is shown except via `reanchor-run.ts`.
- `packages/mcp-server/src/recall-bandit.ts`: `armKey`, `applyReward`, `applyOutcome`, `sampleBeta`, `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Lua script constants, `BANDIT_PRIOR`, `BANDIT_STATE_KEY`, `BANDIT_READ_DEADLINE_MS`.
- `packages/mcp-server/src/recall-decay.ts`: `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and store/row types.
- `packages/mcp-server/src/recall-enhance.ts`: `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, static `namespaceOf`; `HYBRID_MAX_ADDED`, `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts`: `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, `writeRecallFeedback`, outcome/subject constants.
- `packages/mcp-server/src/recall-prefetch.ts`: `PredictivePrefetch.observe/stats`, `normalizeQuery`, subject/key/cap/deadline constants and Lua scripts.
- `packages/mcp-server/src/recall-provenance-export.ts`: `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, `recallRefsOfHits`, size caps.

## Contracts (invariants and failure behaviour the code enforces)

- Re-anchor defaults to dry run; `runReanchorCli` returns exit `2` for usage, unreadable/invalid plan, missing `--confirm-genesis` with `--execute`, or `open` refusal, and `0` for an empty plan without opening deps. `parseSavedPlan` requires schema `1`, `dry_run: true`, self-consistent memo/root/count/signature/genesis per hour, unique whole-hour timestamps, and sorts hours ascending.
- `executeReanchor` runs genesis, signer, balance, surface, stored-row/digest, previous-signature-absence, notes, and discovery checks before any `runner` send; refusals are `Refusal` codes rendered as `[reanchor] REFUSED <​code>:` with exit `1`. It acquires `deps.lock` before discovery/send/record and releases it in `finally`; `fileLock` creates the lock with `wx`, breaks it only for a dead pid or an unreadable file older than `LOCK_STALE_MS`, and unlinks on release only if contents still match.
- Sends are capped by `maxHours` (1..`MAX_HOURS_PER_RUN`, default 1); adopted/recorded hours do not consume the send path in-loop except via `state.sent` counting. Recording uses `buildReanchorEvent` and `substrate.emit`, with `repairIdempotencyKey` when superseding a stale note.
- Bandit, decay, enhance-runtime, and prefetch reads/writes are deadline-bounded (`settleWithin`/`settleWithinMs`/`withDeadline`) and fail to prior/static/caller result/no publish on timeout or error rather than throwing across the shown boundaries. `chooseSourceWeights` returns static weights for `off`, zero observations, or below `minSamples`.
- `writeRecallFeedback` refuses in order: disabled, not granted, null store, store throw, then `unknown-recall`; repeats return `stored: false`.
- `exportRecallProvenance` refuses the whole export as `oversize` or `invalid` for non-array input, >50 sources, >65,536-char text, empty/oversize/whitespace-padded/redaction-altering fields, redaction-altering or empty-after-redact text, or >16,384 serialized bytes.

## Connections (what it depends on)

- Re-anchor: `@​substrate/ledger`, `node:fs`/`node:path`/`node:crypto`, `packages/mcp-server/src/config.ts`, `greptime.ts`, `service.ts`, `anchor-verify-deps.ts`, `anchor.ts`, `reanchor-plan.ts`, `redact.ts`.
- Recall: `brief-recall-intent.ts`, `cache.ts`, `cache-adaptive.ts`, `anda/reliability.ts`, `anda/wiring.ts`, `anda/recall-compose.ts`, `recall-feedback.ts` types, `types.ts`, `memory-policy.ts`, `memory-search.ts`, `planes/qdrant.ts`, `vector-collections.ts`, `dataplane-router.ts`, `env-flag.ts`, `planes/plane-kit.ts`, `fabric-outbox.ts`, `redact.ts`.

## Review notes (what to check when it changes)

- Re-anchor gate ordering: any new check that must precede spending must stay before the first `sendMemo`; check lock scope, stale-note repair keys, signer-set block-time judging, discovery paging horizon/cap, and that `anchors` rows are only read.
- Plan/memo parsing: keep `parseSavedPlan`, `checkHour`, and discovery using the same period/root/count/heads-root comparisons; v1 vs v2 memo divergence is a refusal path.
- Async deadlines: verify changed timeouts still convert rejection/late settlement to the local fallback and do not leak store error text via `reasonOf` or logs.
- Caches/bandit: preserve namespace components, generation checks, LRU caps, deterministic rng consumption order in `mixOf`, and snapshot seeding with `HSETNX` semantics.
- Provenance/feedback: keep refusal-before-hash ordering for oversize text, redaction-altering identity refusal, and feedback refusal order and dedupe key shape.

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
