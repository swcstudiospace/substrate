<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/51)","sourcesHash":"54f40aa4ad8dc93e73852919bb0167fd8a7b99c5a69848f39ba2f12b2786195f","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts"]} -->
# packages/mcp-server/src (37/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory recall, retention, quality scoring, quotas, receipts, scope authorisation, and consolidation.

## Interface

- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, `UNTRUSTED_MEMORY_NOTICE`, `LEDGER_STATUSES`, and types `DerivedMemoryHit`, `RecallReply`, `RecallDeps`, `BankAnswer`; `packages/mcp-server/src/memory-search.ts` calls it via `mergeDerivedHits`.
- `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, `attachQuality`, and types `MemoryQuality`, `QualityEvidence`, `QualityHit`; `recallMemories` calls `attachQuality` when `deps.quality` is set.
- `packages/mcp-server/src/memory-recall-dataplane.ts` exports `applyRecallFeatures`, `recallKeep`, `edgesShadowed`, `RecallPassContext`, and `EdgeShadow`.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, `emitRetainWarning`, `RETAIN_JOIN_KEYS`, and `HINDSIGHT_NOT_CONFIGURED`.
- `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `PAYLOAD_FIELDS`, `payloadIsSafe`, and `QUOTA_REFUSAL_REMEDY`.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, and `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, and `DEFAULT_RECEIPT_DEADLINE_MS`; `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, the `RECEIPT_*_SQL` constants, and `MemoryReceiptStoreError`; `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt` and `entryDigestMatches`.
- `packages/mcp-server/src/memory-scope.ts` exports `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `authorizeMemoryScope`, `isGovernedScope`, `describeMemoryScope`, and `canonicalMemoryScope`.
- `packages/mcp-server/src/memory-reflect.ts` exports `consolidate`, `runReflectPass`, `readStandingEntries`, `reflectWindow`, `MemoryReflectJob`, `createMemoryReflectJob`, `REFLECT_WRITER`, and `REFLECT_INTERVAL_MS`.

## Contracts

- `qualityOf` in `packages/mcp-server/src/memory-quality.ts`: a non-empty `supersededBy` that is not a forgotten marker yields `stale/superseded` and outranks lifetime; otherwise expiry requires a known kind, a finite parsed `created`, and `nowMs - createdMs > lifetimeMs`; verification is `verified` only for trust `verified-by-test`/`human-confirmed` or `ledgerStatus === "verified"`.
- `attachQuality` does not mutate inputs, merges provenance over hit metadata, and supersedes every hit in a `scope\0kind\0subject` lineage except the newest by `created`.
- `checkQuota` in `packages/mcp-server/src/memory-quota.ts` never refuses when `superseding` is true; `parseMemoryQuota` returns `null` unless the value is a safe integer `>= 1`; `payloadIsSafe` rejects non-allowlisted keys and any string changed by `redact`.
- `recallMemories` returns empty degraded replies for empty query and `vmGuest`, empty non-degraded for missing config, and degraded for no resolvable bank; `withoutForgotten` withholds hits naming an entry when the forgotten lookup fails or times out.
- `forwardEntry` in `packages/mcp-server/src/memory-retain.ts` forwards only `accepted && verified_persisted` results, refuses `vm-guest`, unsourced, expired, and redaction-finding cases via `emitRetainWarning`, and queues only transient reasons when an outbox sink accepts them.
- `verifyMemoryReceipt` returns `unavailable` when ports are undefined or a port throws; `judge` checks in order `chain-broken`, `bank-mismatch`, `hash-mismatch`, `digest-mismatch`; `verifyByReceipt` skips unreadable or unresolvable matches and returns `ambiguous-receipt` only for more than one readable match.
- Both receipt stores keep the first row per `(bank, dedupe_key)` and reject event hashes not matching `/^[0-9a-f]{64}$/`; `PostgresMemoryReceiptStore` maps SQLSTATE class `22`/`23` to `invalid`, otherwise `unavailable`.
- `authorizeMemoryScope` allows unregistered scopes with `governed: false`, allows the registered owner, otherwise requires a grant where `accessCovers` holds; parsers return `ok: false` on non-canonical scopes, unknown surfaces, extra registry fields, or bad timestamps.
- `supersessionChain` visits each id once, stops at forgotten markers, and caps each direction at `MAX_CHAIN_HOPS`; `toCapsuleRecord` returns a tombstone without content for forgotten entries.
- `consolidate` in `packages/mcp-server/src/memory-reflect.ts` includes only `decision`/`fact`, non-`substrate`, non-superseded entries in `global`/`repo:`/`graph:` scopes within the previous UTC day, capped at 25 per scope.

## Connections

- `packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts`, `memory-banks.ts`, `memory-policy.ts`, `recall-snapshot.ts`, `recall-decay.ts`, `trust-weight.ts`, `redact.ts`, and `types.ts`.
- `packages/mcp-server/src/memory-recall-dataplane.ts` depends on `dataplane/engine/engine.ts`, `dataplane/features/memory/*`, `memory-banks.ts`, and `redact.ts`.
- `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `retain-outbox.ts`, `event.ts`, and `redact.ts`.
- `packages/mcp-server/src/memory-receipts.ts` depends on `@​substrate/ledger` Merkle verification and `planes/hindsight.ts`; `packages/mcp-server/src/memory-receipts-store.ts` depends on `bun` `SQL`; `packages/mcp-server/src/memory-record.ts` depends on `memory-write.ts` hashing.

## Review notes

- Check closed vocabularies stay closed: `MEMORY_KINDS`, `LEDGER_STATUSES`, `VERIFIED_TRUSTS`, `PAYLOAD_FIELDS`, scope kinds/accesses.
- Check fail-closed paths remain so: forgotten-entry lookup, receipt verification ambiguity, quota payload rejection, retain redaction refusal, and dataplane `inForceOnly` withholding.
- Check shared-budget arithmetic in `recallAcrossBanks`, `withoutForgotten`, and topology lookup, and that advisory dataplane steps still return prior hits on throw.
- Check `entryHashFor`/`matchEntryHash` v1/v2 preimages against `memory-write.ts`, and receipt SQL ordering/conflict handling against the in-memory twin.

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

- `packages/mcp-server/src/memory-quality.ts`
- `packages/mcp-server/src/memory-quota.ts`
- `packages/mcp-server/src/memory-recall-dataplane.ts`
- `packages/mcp-server/src/memory-recall.ts`
- `packages/mcp-server/src/memory-receipt-verify.ts`
- `packages/mcp-server/src/memory-receipts-store.ts`
- `packages/mcp-server/src/memory-receipts.ts`
- `packages/mcp-server/src/memory-record.ts`
- `packages/mcp-server/src/memory-reflect.ts`
- `packages/mcp-server/src/memory-retain.ts`
- `packages/mcp-server/src/memory-scope.ts`
- `packages/mcp-server/src/memory-search.ts`
