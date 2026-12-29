<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/50)","sourcesHash":"29baab1b36c1c63e40668ead3e19386fb92001b293a39ad83beb828b867cff43","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (41/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements a guarded Solana re-anchor executor and several bounded, fail-open mechanisms for learning from and reordering memory recall.

## Interface

- `packages/mcp-server/src/reanchor.ts`: exports `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, `REANCHOR_RUN_USAGE`, `ReanchorRunUsageError`, `ReanchorPlanError`, plus `MAINNET_BETA_GENESIS_HASH`, `TESTNET_GENESIS_HASH`, `SEND_FEE_LAMPORTS`, `DISCOVERY_PAGE_SIZE`, `DISCOVERY_MAX_PAGES`, and `SEND_SETTLE_MINUTES`. `executeReanchor` internally calls gate, discovery, send, and recording helpers; no external caller is shown.
- `packages/mcp-server/src/recall-bandit.ts`: exports `armKey`, `applyReward`, `applyOutcome`, `sampleBeta`, `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, `applyParityReport`, Lua scripts, `BANDIT_PRIOR`, `BANDIT_STATE_KEY`, and `BANDIT_READ_DEADLINE_MS`.
- `packages/mcp-server/src/recall-decay.ts`: exports `utilityOf`, `decayFactor`, `decayFactorOf`, `loadRecallDecayState`, decay constants, and store/row types.
- `packages/mcp-server/src/recall-enhance.ts`: exports `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: exports `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and `namespaceOf`, plus `HYBRID_MAX_ADDED` and `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts`: exports `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, and `writeRecallFeedback`.
- `packages/mcp-server/src/recall-prefetch.ts`: exports `PredictivePrefetch.observe`/`stats`, `normalizeQuery`, prefetch scripts, subject, limits, and deadlines.
- `packages/mcp-server/src/recall-provenance-export.ts`: exports `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, and `recallRefsOfHits`.
- `packages/mcp-server/src/recall-replay.ts` and `packages/mcp-server/src/recall-replay-producer.ts`: export `parseRecallRecord`, `joinVerdicts`, `rankUnder`, `replayRecalls`, `recordedRecallOf`, `publishRecordedRecall`, and `RECALL_REPLAY_TOPIC`.

## Contracts

- Reanchor argument and plan parsing reject duplicate flags, `--flag=value` forms for value flags, unknown flags, malformed hashes/signatures/roots, non-hour-aligned plans, duplicate hours, non-schema-1 input, and plans whose `dry_run` is not `true`.
- `dryRunReanchor` takes no dependency ports and returns `sent: 0`. `executeReanchor` returns dry-run output when `execute` is false and otherwise converts refusals to `code: 1` results with a `RefusalCode`.
- Before any reanchor send, code checks confirmed genesis, devnet URL, live genesis against confirmation and plan, excluded mainnet/testnet genesis values, keypair/pubkey equality, current signer acceptance, balance, operator surface, stored rows, and recomputed digests. It then acquires the injected lock and performs previous-signature, recorded-note, and earlier-send discovery for every hour.
- Discovery refuses unreadable RPC data, missing block times for signer-window checks, incomplete notes, and paging beyond `DISCOVERY_MAX_PAGES`. Accepted recorded or earlier transactions are adopted; differing root/count/heads data produces `root-mismatch`.
- A send must parse a signature and read back the exact memo, payer, signed status, and no error at `confirmed`; otherwise it returns `send-failed`. Recording emits one `anchor.reanchor` event and never calls a ledger method that writes the `anchors` row in the shown code.
- Bandit weights use `alpha = 1 + successes` and `beta = 1 + failures`; `off` performs no sampling, `shadow` returns static weights, and `enforce` returns sampled weights only after `minSamples`. Loads and writes use a 250 ms settle deadline and return empty/static behaviour on failure.
- Decay returns factor `1` for missing/unparseable hit metadata, unknown kinds, and failed or late state reads. Stale or incomplete state starts at most one background refresh per store object.
- Recall enhancement is bounded: fusion is deterministic, expansion caps terms and query length, caches enforce capacity/TTL/generation/cosine checks, negative entries expire, hybrid addition is capped at `HYBRID_MAX_ADDED`, and the runtime catches step failures and returns caller data.
- Feedback refuses in order for disabled mode, no grant, missing store, store failure, then unknown recall. Provenance export refuses the whole export for invalid or oversize input rather than truncating it. Replay skips malformed records and counts them.

## Connections

- `packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and injected ledger/RPC/runner/substrate/lock ports.
- Bandit and prefetch depend on injected cache script ports and snapshot stores; parity types come from `packages/mcp-server/src/anda/reliability.ts`, feedback types from `packages/mcp-server/src/recall-feedback.ts`, and intent/source types from `packages/mcp-server/src/brief-recall-intent.ts`.
- The enhance runtime depends on Qdrant through `packages/mcp-server/src/planes/qdrant.ts`, collection naming, memory policy checks, and injected embedding/concept/resolution functions. Replay publishing depends on `packages/mcp-server/src/planes/redpanda.ts`.

## Review notes

- Check that every new reanchor refusal remains before the first send unless it is the send/read-back/recording failure itself, and that signer acceptance always uses transaction block time where required.
- Check repair-note idempotency, newest-note selection, discovery horizon/paging, and that adopted hours do not consume the send cap.
- Check cache namespace inputs, generation handling, semantic-cache revalidation, and grant filtering after cached hits.
- Check new recall sources or parity stores against closed mappings such as `PARITY_SOURCE`, `mixOf`, and `RECALL_SOURCE_NAMES`.
- Check provenance field/text bounds and replay record parsing for fail-closed handling of malformed, padded, oversize, or redaction-altering values.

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
