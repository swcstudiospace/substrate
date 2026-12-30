<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/52)","sourcesHash":"29baab1b36c1c63e40668ead3e19386fb92001b293a39ad83beb828b867cff43","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/reanchor.ts","packages/mcp-server/src/recall-bandit.ts","packages/mcp-server/src/recall-decay.ts","packages/mcp-server/src/recall-enhance-runtime.ts","packages/mcp-server/src/recall-enhance.ts","packages/mcp-server/src/recall-feedback.ts","packages/mcp-server/src/recall-prefetch.ts","packages/mcp-server/src/recall-provenance-export.ts","packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts"]} -->
# packages/mcp-server/src (43/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase re-anchors ledger hours after a devnet reset and implements learned, decayed, fused, cached, and replayable memory recall ranking.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/reanchor.ts`: `parseReanchorRunArgs`, `parseSavedPlan`, `dryRunReanchor`, `executeReanchor`, `repairIdempotencyKey`, `reasonOf`, plus `ReanchorOptions`, `SavedPlan`, `ReanchorDeps`, `ReanchorResult`, `RefusalCode`, `MAINNET_BETA_GENESIS_HASH`, `TESTNET_GENESIS_HASH`, `SEND_FEE_LAMPORTS`, `DISCOVERY_PAGE_SIZE`, `DISCOVERY_MAX_PAGES`, and `SEND_SETTLE_MINUTES`. `executeReanchor` operates only through injected `ReanchorDeps`: `ledger`, `rpc`, `runner`, `substrate`, `env`, `surface`, `operatorSurfaces`, `notes`, `signers`, `lock`, and optional `clock`.
- `packages/mcp-server/src/recall-bandit.ts`: `armKey`, `applyReward`, `applyOutcome`, `sampleBeta`, `chooseSourceWeights`, `loadBanditArms`, `recordBanditReward`, `recordBanditOutcome`, and `applyParityReport`, with `BanditDeps`, `BanditCache`, and `BanditSnapshotStore` as ports.
- `packages/mcp-server/src/recall-decay.ts`: `utilityOf`, `decayFactor`, `decayFactorOf`, and `loadRecallDecayState` over `RecallDecayStore`.
- `packages/mcp-server/src/recall-enhance.ts`: `loadRecallEnhanceSettings`, `anyRecallEnhance`, `fuseRrf`, `rerankHits`, `expandQuery`, `lshBucket`, `cosine`, `SemanticRecallCache`, `NegativeRecallMemory`, `normalizeQuery`, and `explainOrder`.
- `packages/mcp-server/src/recall-enhance-runtime.ts`: `RecallEnhanceRuntime` with `early`, `finish`, `remember`, `stats`, and `namespaceOf`, driven by `RecallEnhanceDeps`.
- `packages/mcp-server/src/recall-feedback.ts`: `recallIdFor`, `feedbackMessage`, `recordIssuedRecall`, and `writeRecallFeedback` over `RecallFeedbackStore`.
- `packages/mcp-server/src/recall-prefetch.ts`: `PredictivePrefetch.observe` and `stats`, plus `normalizeQuery`.
- `packages/mcp-server/src/recall-provenance-export.ts`: `recallContentHash`, `exportRecallProvenance`, `withProvenanceExport`, and `recallRefsOfHits`.
- `packages/mcp-server/src/recall-replay-producer.ts`: `recordedRecallOf` and `publishRecordedRecall`.
- `packages/mcp-server/src/recall-replay.ts`: `parseRecallRecord`, `joinVerdicts`, `rankUnder`, and `replayRecalls`.

## Contracts (invariants and failure behaviour the code enforces)

- `packages/mcp-server/src/reanchor.ts` parses strict CLI flags and schema-1 dry-run plans, rejecting duplicate hours, non-hour periods, malformed roots, counts, signatures, memos, and target geneses. `dryRunReanchor` takes no ports. `executeReanchor` never throws; refusals return `code: 1` and a `RefusalCode`. Before sending, it checks confirmed genesis, devnet URL, live genesis, signer key and balance, current signer-set membership, operator surface, stored-row/root/memo agreement, recomputed digest, absence of the previous signature, recorded notes, earlier sends, and the run lock. Adopted hours do not consume the `maxHours` send budget. It sends with `transferMemoArgv`, reads back at `confirmed`, emits one `anchor.reanchor` note, and does not write the `anchors` table in the shown code. Stale-note repairs use `repairIdempotencyKey`.
- `packages/mcp-server/src/recall-bandit.ts` maintains Beta arms `alpha = 1 + S`, `beta = 1 + F`; graded rewards split between success and failure mass. `off` reads/writes nothing, `shadow` returns static weights, `enforce` returns Thompson-sampled weights only at or above `minSamples`; sampled weights include a floor. Reads time out at `BANDIT_READ_DEADLINE_MS`; failures log and fall back toward snapshot/prior state. Snapshot seeding uses `HSETNX` semantics in `BANDIT_SEED_SCRIPT`.
- `packages/mcp-server/src/recall-decay.ts` multiplies by a factor in `(0, 1]`; missing kind/created/state or non-finite age yields `1`. Reads fail to `null` after `DECAY_READ_DEADLINE_MS`. Stale or incomplete state triggers one background refresh per store via a `WeakMap`.
- `packages/mcp-server/src/recall-enhance.ts` fuses by reciprocal rank with deterministic tie-breaking, reranks with neutral utility `0.5` when absent, caps expansion terms/query length, and expires semantic/negative caches by TTL, generation, capacity, namespace, and for semantic hits cosine threshold.
- `packages/mcp-server/src/recall-enhance-runtime.ts` catches errors in `early`, `remember`, and `finish`, returning caller data unchanged; semantic hits are re-resolved and grant-filtered before serving. Hybrid vector additions are capped by `HYBRID_MAX_ADDED` and deadline `HYBRID_DEADLINE_MS`.
- `packages/mcp-server/src/recall-feedback.ts` refuses disabled feedback, ungranted writers, missing stores, and `unknown-recall` before returning stored/repeated rows.
- `packages/mcp-server/src/recall-prefetch.ts` does nothing unless enabled with a publish function; publishes are token-bucket, queue, successor-count, TTL, and deadline bounded.
- `packages/mcp-server/src/recall-provenance-export.ts` refuses whole exports over source, field, text, or serialized-byte caps, and refuses empty, whitespace-padded, or redaction-altering identity/text fields.
- `packages/mcp-server/src/recall-replay.ts` counts unparsable records as `skipped`; `replayRecalls` computes changed top hits and judged top-`k` helpful share. `packages/mcp-server/src/recall-replay-producer.ts` returns `null` for no entries and maps publish outcomes to `published`, `skipped`, or `failed` without throwing.

## Connections (what it depends on)

- `packages/mcp-server/src/reanchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`, plus Node `crypto` and `path`.
- Recall modules depend on `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/cache-adaptive.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/anda/wiring.ts`, `packages/mcp-server/src/anda/recall-compose.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-search.ts`, `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/planes/redpanda.ts`, `packages/mcp-server/src/vector-collections.ts`, `packages/mcp-server/src/fabric-outbox.ts`, and each other.

## Review notes (what to check when it changes)

- Check reanchor gate ordering: no `runner` send may precede genesis, signer-set-at-block-time, digest, lock, notes-completeness, or discovery-completeness checks; preserve paging horizons, page caps, adoption, and repair-key behaviour.
- Check bandit/decay/enhance deadlines and swallowed-error paths do not turn failures into learned state, served cache entries, or reordered results.
- Check cache namespace, generation, grant revalidation, deterministic tie-breaks, and caps when changing fusion, rerank, semantic cache, negative memory, prefetch, provenance, or replay joins.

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
