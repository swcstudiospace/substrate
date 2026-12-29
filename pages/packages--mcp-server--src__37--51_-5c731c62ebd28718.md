<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/51)","sourcesHash":"0307d9eda78e7d048b8d9519f02625374c722fd54c9e33637b9780e77776021b","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts"]} -->
# packages/mcp-server/src (37/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection implements governed memory recall, ranking, retention, receipts, consolidation, and scope enforcement in `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `MemoryQuality`, `QualityEvidence`, `QualityHit`, `qualityOf`, and `attachQuality`; `recallMemories` in `packages/mcp-server/src/memory-recall.ts` calls `attachQuality`. `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `QuotaDeps`, `QuotaVerdict`, `checkQuota`, `QUOTA_REFUSAL_REMEDY`, `PAYLOAD_FIELDS`, and `payloadIsSafe`. `packages/mcp-server/src/memory-recall-dataplane.ts` exports `RecallPassContext`, `recallKeep`, `applyRecallFeatures`, `EdgeShadow`, and `edgesShadowed`. `packages/mcp-server/src/memory-recall.ts` exports `UNTRUSTED_MEMORY_NOTICE`, `DerivedMemoryHit`, `RecallReply`, `RecallDeps`, `groupHindsightHits`, `groupClaudeMemItems`, `claudeMemRecallGroups`, `claudeMemLegAllowed`, `recencyBoostForAgeMs`, `resolveRecallBanks`, `attachRelated`, `clampRecallBudgetMs`, `dedupeHits`, `recallAcrossBanks`, `recallMemories`, `fanOutBriefRecall`, and `briefFanoutOf`. `packages/mcp-server/src/memory-search.ts` exports `MergedMemoryResults` and `mergeDerivedHits`.

`packages/mcp-server/src/memory-record.ts` exports `FORGOTTEN_PREFIX`, `MAX_CHAIN_HOPS`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `toNexusRecord`, `toCapsuleRecord`, and `supersessionChain`. `packages/mcp-server/src/memory-receipts.ts` exports `MemoryReceipt`, `MemoryReceiptStore`, `MemoryReceiptWiring`, `receiptBankFor`, `recordAcceptedReceipt`, `ReceiptChain`, `ReceiptAnchors`, and `verifyReceipt`. `packages/mcp-server/src/memory-receipts-store.ts` exports its SQL constants, `LoggedReceipt`, `MemoryReceiptLog`, `MemoryReceiptStoreError`, `PostgresMemoryReceiptStore`, and `InMemoryMemoryReceiptStore`. `packages/mcp-server/src/memory-receipt-verify.ts` exports `LedgerWrite`, `ReceiptVerifyPorts`, `RECEIPT_VERIFY_FAILURES`, `RECEIPT_STORE_NOT_WIRED`, `entryDigestMatches`, and `verifyMemoryReceipt`. `packages/mcp-server/src/memory-reflect.ts` exports `REFLECT_WRITER`, `REFLECT_ACTION`, `REFLECT_INTERVAL_MS`, `REFLECT_SOURCE_KINDS`, `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, and `createMemoryReflectJob`. `packages/mcp-server/src/memory-retain.ts` exports `RetainDeps`, `ForwardOutcome`, `emitRetainWarning`, `retainDocumentId`, `RETAIN_JOIN_KEYS`, `retainJoinKeys`, `forwardRetain`, and `replayRetain`. `packages/mcp-server/src/memory-scope.ts` exports registry and grant parsers, `memoryScopeFromEnv`, `authorizeMemoryScope`, `isGovernedScope`, and `describeMemoryScope`.

## Contracts

In `packages/mcp-server/src/memory-quality.ts`, supersession outranks lifetime expiry; a `forgotten:` marker is not supersession; unknown kinds and unparseable dates produce no lifetime staleness; absent trust evidence is `unverified`. `attachQuality` does not mutate inputs and compares same-reply hits by scope, kind, and subject. In `packages/mcp-server/src/memory-quota.ts`, `parseMemoryQuota` accepts only safe integers at least `1`; superseding writes pass `checkQuota` regardless of count; `payloadIsSafe` rejects non-allowlisted keys and string values changed by `redact`.

In `packages/mcp-server/src/memory-recall.ts`, empty queries, VM guests, missing banks, and bank failures return degraded replies rather than throwing from `recallMemories`; forgotten-entry lookup failure or timeout withholds hits naming an entry. `recallAcrossBanks` applies visibility before per-bank caps. In `packages/mcp-server/src/memory-recall-dataplane.ts`, the retraction filter handles unavailable tombstones by withholding entry-linked hits, while `collapse`, `mark`, and `rank` failures leave prior hits unchanged through `advisory`.

In `packages/mcp-server/src/memory-receipts-store.ts`, insert keeps the first row for a bank and dedupe key, and `checkReceipt` rejects event hashes not matching 64 lowercase hexadecimal characters. In `packages/mcp-server/src/memory-receipts.ts`, `recordAcceptedReceipt` returns `failed` on store errors or deadline expiry and never throws. `verifyReceipt` checks chain presence, hash, anchor period, then Merkle proof in that order. In `packages/mcp-server/src/memory-receipt-verify.ts`, unreadable entries resolve to `not_found`, and `judge` checks chain, bank, hashes, then digest in fixed order. In `packages/mcp-server/src/memory-record.ts`, chain walks visit each id once and stop after `MAX_CHAIN_HOPS`.

In `packages/mcp-server/src/memory-reflect.ts`, `consolidate` excludes `substrate` writes, superseded entries, non-durable kinds, blank text, and scopes other than `global`, `repo:`, or `graph:`. In `packages/mcp-server/src/memory-retain.ts`, unaccepted or unverified results forward nothing; unsourced, VM-guest, expired, and redaction-failing entries are refused. In `packages/mcp-server/src/memory-scope.ts`, unregistered scopes return `governed: false`; registered scopes require ownership or a covering grant.

## Connections

`packages/mcp-server/src/memory-quality.ts` depends on `isForgottenMarker` from `packages/mcp-server/src/memory-record.ts` and `MEMORY_KINDS` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-recall.ts` depends on `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-quality.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/trust-weight.ts`, and Claude-mem modules. `packages/mcp-server/src/memory-recall-dataplane.ts` depends on the data-plane feature engine and memory feature modules. `packages/mcp-server/src/memory-receipts.ts` depends on `@​substrate/ledger` and `bankForSurface`. `packages/mcp-server/src/memory-retain.ts` depends on Hindsight plane functions, classification, expiry policy, redaction, and the retain outbox. `packages/mcp-server/src/memory-scope.ts` depends on `parseScope`, `refusalDigest`, and surface types.

## Review notes

Check lifetime and supersession precedence together when quality logic changes, and confirm forgotten markers remain excluded. Check recall changes preserve fail-closed forgotten handling, shared-budget behaviour, visibility-before-cap ordering, and degraded-reply shapes. Check receipt changes preserve first-write wins, deadline handling, fixed verdict ordering, and grant-before-verdict behaviour in the `receipt_id` path. Check retain changes keep redaction refusal before any plane call and keep transient failures distinct from permanent refusals. Check scope parser changes still reject non-canonical scopes and unknown fields rather than dropping them.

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
