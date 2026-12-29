<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/50)","sourcesHash":"54f40aa4ad8dc93e73852919bb0167fd8a7b99c5a69848f39ba2f12b2786195f","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts"]} -->
# packages/mcp-server/src (36/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory storage support: recall fan-out and ranking, recall-time quality, quotas, retention forwarding, receipts, scope governance, and scheduled consolidation.

## Interface

- `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, and `attachQuality`; `attachQuality` is called by `recallMemories` in `packages/mcp-server/src/memory-recall.ts`.
- `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `QUOTA_REFUSAL_REMEDY`, `PAYLOAD_FIELDS`, and `payloadIsSafe`.
- `packages/mcp-server/src/memory-recall.ts` exports `resolveRecallBanks`, `recallAcrossBanks`, `recallMemories`, `fanOutBriefRecall`, `briefFanoutOf`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, `UNTRUSTED_MEMORY_NOTICE`, `LEDGER_STATUSES`, and the `DerivedMemoryHit`, `RecallReply`, and `RecallDeps` types.
- `packages/mcp-server/src/memory-recall-dataplane.ts` exports `recallKeep`, `applyRecallFeatures`, and `edgesShadowed`, taking a `RecallPassContext` containing a `FeatureEngine`, visibility predicate, and entry reader.
- `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits`, which appends derived recall hits after index entries.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, `emitRetainWarning`, `RETAIN_JOIN_KEYS`, and `HINDSIGHT_NOT_CONFIGURED`.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, and `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-receipts.ts` exports `receiptBankFor`, `recordAcceptedReceipt`, `verifyReceipt`, and `DEFAULT_RECEIPT_DEADLINE_MS`; `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt`, `entryDigestMatches`, `RECEIPT_VERIFY_FAILURES`, and `RECEIPT_STORE_NOT_WIRED`; `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptStoreError`, and the `RECEIPT_*_SQL` constants.
- `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, `createMemoryReflectJob`, and related constants.
- `packages/mcp-server/src/memory-scope.ts` exports `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `authorizeMemoryScope`, `isGovernedScope`, `describeMemoryScope`, `canonicalMemoryScope`, and `memoryScopeRefusalPayload`.

## Contracts

- In `memory-quality.ts`, a non-forgotten `supersededBy` link takes precedence over a same-reply lineage override and over lifetime expiry; lifetime staleness requires a known kind, parseable `created`, and `nowMs - createdMs > lifetimeMs`; verification is `verified` only for trusts `verified-by-test`/`human-confirmed` or `ledgerStatus === "verified"`, otherwise `unverified` with null `verified_by`/`verified_at`.
- In `memory-quota.ts`, `parseMemoryQuota` returns a safe integer `>= 1` or `null`; `checkQuota` returns `ok: false` only when not superseding and `used >= max`; `payloadIsSafe` rejects keys outside `PAYLOAD_FIELDS` and string values changed by `redact`.
- In `memory-recall.ts`, `resolveRecallBanks` puts the known caller's bank first, then deduplicated configured banks with the required prefix, and refuses when none remain; `recallAcrossBanks` maps per-bank failures to `BankAnswer.failure` rather than throwing for bank errors; `recallMemories` returns empty degraded replies for missing query, `vmGuest`, and refused banks, and an empty non-degraded reply when config is null; forgotten-entry lookup withholding sets `unchecked` when the lookup fails or times out.
- In `memory-recall-dataplane.ts`, `applyRecallFeatures` returns the reply unchanged when the memory engine is absent; `inForceOnly` withholds hits naming an entry or summary when tombstone reading fails, while `collapse`, `mark`, and `rank` are wrapped by `advisory` and return prior hits on error.
- In `memory-receipt-verify.ts`, missing ports yield `unavailable`; lookup errors are caught and yield `unavailable`; unresolved or unreadable entries yield `not_found`; `judge` checks chain, bank, stored hashes, then digest in that order.
- In `memory-receipts.ts`, `recordAcceptedReceipt` returns `off` when disabled, `skipped` for non-accepted or unverified results, and `failed` on store error or deadline without throwing; `verifyReceipt` checks chain presence, hash, anchor period, then Merkle proof.
- In `memory-record.ts`, `supersessionChain` visits each id once, stops at `forgotten:` markers, and caps each direction at `MAX_CHAIN_HOPS`; `toCapsuleRecord` returns a tombstone shape without content when state is `forgotten`.
- In `memory-scope.ts`, registry and grant parsers return `ok: false` for malformed JSON, non-canonical scopes, unknown surfaces/kinds/accesses, and invalid timestamps; `authorizeMemoryScope` allows unregistered scopes with `governed: false`, allows the owner, otherwise requires a covering grant.

## Connections

- `memory-quality.ts` depends on `isForgottenMarker` from `memory-record.ts` and `MEMORY_KINDS` from `types.ts`.
- `memory-recall.ts` depends on `planes/hindsight.ts`, `memory-banks.ts`, `memory-policy.ts`, `recall-decay.ts`, `recall-snapshot.ts`, `trust-weight.ts`, and `redact.ts`.
- `memory-recall-dataplane.ts` depends on the dataplane feature modules under `dataplane/features/memory/`, `memory-banks.ts`, and `redact.ts`.
- `memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `retain-outbox.ts`, `event.ts`, and `redact.ts`.
- `memory-receipts.ts` depends on `@​substrate/ledger` and `planes/hindsight.ts`; `memory-receipts-store.ts` depends on `bun` SQL types and `memory-receipts.ts`.

## Review notes

- Check changes to closed vocabularies (`MEMORY_KINDS`, `LEDGER_STATUSES`, trust values, scope kinds/accesses) against every membership test that gates on them.
- Check any change to dedupe, lineage, or supersession keys in `memory-recall.ts`, `memory-quality.ts`, and `memory-record.ts` for cross-bank and same-reply collisions.
- Check failure paths that withhold versus pass through hits: forgotten-entry lookup, dataplane advisory steps, quality/trust lookups, and receipt deadlines each choose differently.
- Check that new fields added to hits, receipts, or payloads are covered by the allowlist, redaction, or metadata filtering code that already handles sibling fields.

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
