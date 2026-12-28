<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/50)","sourcesHash":"e25d757e1a8003d8333ec22a61e7cb64d09711ffd89f6dde46bf37743b65fffa","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/reanchor-run.ts","packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts"]} -->
# packages/mcp-server/src (41/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements guarded re-anchoring of stored ledger hours onto a reset Solana cluster and feedback-driven recall weighting, decay, enhancement, prefetch, and provenance export for memory search.

## Interface

- `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, and `REANCHOR_LOCK_NAME`; its `import.meta.main` block wires `runReanchorCli` to `readFileSync` and `openRealContext`.
- `packages/mcp-server/src/reanchor.ts` exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `REANCHOR_RUN_USAGE`, `ReanchorRunUsageError`, `ReanchorPlanError`, refusal codes, and the `ReanchorDeps`/`ReanchorOptions`/`SavedPlan` types consumed by `packages/mcp-server/src/reanchor-run.ts`.
- `packages/mcp-server/src/recall-bandit.ts` exports `chooseSourceWeights`, `applyReward`, `applyOutcome`, `sampleBeta`, `armKey`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, and Dragonfly Lua scripts `BANDIT_RECORD_SCRIPT`, `BANDIT_READ_SCRIPT`, `BANDIT_SEED_SCRIPT`.
- `packages/mcp-server/src/recall-decay.ts` exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, and decay constants; `packages/mcp-server/src/recall-feedback.ts` exports `recallIdFor`, `recordIssuedRecall`, `writeRecallFeedback`, and `feedbackMessage`.
- `packages/mcp-server/src/recall-enhance.ts` exports pure functions `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `explainOrder`, `normalizeQuery`, `loadRecallEnhanceSettings`, plus `SemanticRecallCache` and `NegativeRecallMemory`; `packages/mcp-server/src/recall-enhance-runtime.ts` exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, and `stats`.
- `packages/mcp-server/src/recall-prefetch.ts` exports `PredictivePrefetch` (`observe`, `stats`), `normalizeQuery`, and prefetch scripts; `packages/mcp-server/src/recall-provenance-export.ts` exports `exportRecallProvenance`, `recallContentHash`, `withProvenanceExport`, and `recallRefsOfHits`.

## Contracts

- `executeReanchor` in `packages/mcp-server/src/reanchor.ts` performs all genesis, signer-set, balance, operator-surface, stored-row/digest, previous-signature-absence, recorded-note, and earlier-send discovery checks before the first `runner` call; only `sendMemo` failure, read-back, or `recordReanchor` can refuse after a send. `dryRunReanchor` takes no ports and mutates nothing. The `anchors` table is never written; recording is one `substrate.emit` of an `anchor.reanchor` event.
- `parseSavedPlan` rejects non-schema-1, non-dry-run, duplicate-hour, non-whole-hour, and memo/root/count-inconsistent plans; an empty plan is the only accepted plan with `observed_genesis: null`. `parseReanchorRunArgs` rejects duplicate, unknown, positional, and `--flag=value` forms.
- `fileLock` in `packages/mcp-server/src/reanchor-run.ts` creates the lock with `wx`; a lock whose parsed pid is alive is never broken, an unparseable lock is broken only after `LOCK_STALE_MS`, and release unlinks only if file content still equals the holder's own JSON.
- Bandit, decay, prefetch, and enhance-runtime reads are deadline-bounded (`BANDIT_READ_DEADLINE_MS`, `DECAY_READ_DEADLINE_MS`, `PREFETCH_READ_DEADLINE_MS`, `HYBRID_DEADLINE_MS`) and fall back to static weights, no penalty, no publish, or the caller's answer on failure. `chooseSourceWeights` returns static weights in `off`/`shadow` or below `minSamples`; sampled weights are floored and sum to one.
- `exportRecallProvenance` refuses the whole export (`oversize`/`invalid`) above 50 sources, 256-char fields, 65,536-char text, or 16,384 serialized bytes, and when `redact` would alter plane, id, ref, or text; `withProvenanceExport` leaves the reply unchanged when `wanted` is false.

## Connections

- Re-anchoring depends on `@​substrate/ledger` (`createRpc`, `execFileRunner`, memo/signer helpers), `packages/mcp-server/src/config.ts`, `greptime.ts`, `service.ts`, `anchor.ts`, `anchor-verify-deps.ts`, `reanchor-plan.ts`, and `redact.ts`.
- Recall modules depend on `brief-recall-intent.ts`, `cache.ts`/`cache-adaptive.ts`, `anda/reliability.ts`, `anda/wiring.ts`, `anda/recall-compose.ts`, `types.ts`, `memory-policy.ts`, `memory-search.ts`, `fabric-outbox.ts`, `planes/qdrant.ts`, `vector-collections.ts`, `dataplane-router.ts`, `env-flag.ts`, and `planes/plane-kit.ts` for types, stores, and settings.

## Review notes

- Check any change to `packages/mcp-server/src/reanchor.ts` preserves gate-before-send ordering, `MAX_HOURS_PER_RUN`/`DISCOVERY_MAX_PAGES` caps, newest-note-only adoption, and repair idempotency keys; check lock changes in `packages/mcp-server/src/reanchor-run.ts` against pid-reuse and stale-break behaviour.
- Check new recall sources, stores, kinds, or intents update the closed mappings in `recall-bandit.ts` (`PARITY_SOURCE`, `mixOf`), `recall-enhance-runtime.ts` (per-kind collection search), and `recall-decay.ts` (`MEMORY_KINDS` refresh).
- Check cache changes preserve namespace, generation/epoch, TTL, and revalidation checks in `RecallEnhanceRuntime.early`, and that provenance or feedback changes keep refuse-whole and refusal-order semantics rather than truncating or partially writing.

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
