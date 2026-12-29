<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/51)","sourcesHash":"7c12a0d9b1ee5fa27505f34c55f97fda9dd3359c0cfc6d64a77c86734a5dbaad","sourceSha":"77ac700cc25186770bbe1d7586f8cb7980f867e9","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts"]} -->
# packages/mcp-server/src (37/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory recall, retention, quality scoring, quotas, receipts, scoping, reflection, and search merging for the MCP server.

## Interface

- `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, `attachQuality`, and types `MemoryQuality`, `QualityEvidence`, `QualityHit`. `recallMemories` in `packages/mcp-server/src/memory-recall.ts` calls `attachQuality` when `deps.quality` is present.
- `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `payloadIsSafe`, `PAYLOAD_FIELDS`, `QUOTA_REFUSAL_REMEDY`, `QuotaDeps`, and `QuotaVerdict`. No caller is shown in the given sources.
- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `clampRecallBudgetMs`, `recencyBoostForAgeMs`, `groupHindsightHits`, `groupClaudeMemItems`, `claudeMemRecallGroups`, `claudeMemLegAllowed`, `fanOutBriefRecall`, `briefFanoutOf`, `UNTRUSTED_MEMORY_NOTICE`, `LEDGER_STATUSES`, and related types. `packages/mcp-server/src/memory-search.ts` consumes `RecallReply` and `DerivedMemoryHit`; `packages/mcp-server/src/memory-recall-dataplane.ts` consumes `DerivedMemoryHit` and `RecallReply`.
- `packages/mcp-server/src/memory-recall-dataplane.ts` exports `RecallPassContext`, `recallKeep`, `applyRecallFeatures`, `EdgeShadow`, and `edgesShadowed`.
- `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt`, `entryDigestMatches`, `RECEIPT_VERIFY_FAILURES`, `RECEIPT_STORE_NOT_WIRED`, `LedgerWrite`, `ReceiptVerifyPorts`, `ReceiptVerifyInput`, and `MemoryReceiptVerifyResult`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, `DEFAULT_RECEIPT_DEADLINE_MS`, `RECEIPT_FAILURES`, and receipt, store, chain, anchor, and verdict types. `packages/mcp-server/src/memory-receipts-store.ts` exports SQL constants, `LoggedReceipt`, `MemoryReceiptLog`, `MemoryReceiptStoreError`, `PostgresMemoryReceiptStore`, and `InMemoryMemoryReceiptStore`.
- `packages/mcp-server/src/memory-record.ts` exports `FORGOTTEN_PREFIX`, `MAX_CHAIN_HOPS`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `toNexusRecord`, `toCapsuleRecord`, and `supersessionChain`, used by `packages/mcp-server/src/memory-quality.ts` and `packages/mcp-server/src/memory-receipt-verify.ts`.
- `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, `createMemoryReflectJob`, and reflect constants and types.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `emitRetainWarning`, `retainDocumentId`, `retainJoinKeys`, `RETAIN_JOIN_KEYS`, `HINDSIGHT_NOT_CONFIGURED`, `ForwardOutcome`, `RetainDeps`, `RetainOutboxSink`, and `RetainTarget`.
- `packages/mcp-server/src/memory-scope.ts` exports `canonicalMemoryScope`, `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `accessCovers`, `authorizeMemoryScope`, `isGovernedScope`, `memoryScopeRefusalPayload`, `describeMemoryScope`, environment names, and scope types.
- `packages/mcp-server/src/memory-search.ts` exports `MergedMemoryResults` and `mergeDerivedHits`.

## Contracts

- In `packages/mcp-server/src/memory-quality.ts`, a non-forgotten `supersededBy` link outranks lifetime expiry; same-reply lineage comparison only supplies an override when that link is absent. Unknown kinds have no lifetime, unparseable creation dates do not expire, and verification is `verified` only for trust `verified-by-test` or `human-confirmed`, or `ledgerStatus === "verified"`.
- `checkQuota` in `packages/mcp-server/src/memory-quota.ts` allows a superseding write even at the cap; `parseMemoryQuota` accepts only safe integers `>= 1`. `payloadIsSafe` rejects non-allowlisted keys and any string changed by `redact`.
- `recallMemories` returns empty degraded replies for an empty query, VM guests, and refused bank resolution; missing Hindsight configuration returns non-degraded empty results unless the claude-mem leg answers. Forgotten-entry lookup failure or timeout withholds hits naming an entry. Bank failures are collected into `reason` and mark the reply degraded without throwing from `recallAcrossBanks`.
- `applyRecallFeatures` in `packages/mcp-server/src/memory-recall-dataplane.ts` returns the reply unchanged when the memory engine is absent or not running `memory`; the `collapse`, `mark`, and `rank` steps return their input on error, while tombstone-read failure withholds entry- or summary-naming hits.
- `verifyMemoryReceipt` returns `unavailable` when ports are absent or a port throws. `judge` checks, in order, ledger-write linkage, bank, stored hashes, then recomputed digest; multiple readable matches by event hash return `failed` with `ambiguous-receipt`.
- `recordAcceptedReceipt` returns `off`, `skipped`, `recorded`, `already-recorded`, or `failed` rather than throwing; compensation deletion runs only for a settled successful insert whose stored row still has the same event hash. Both receipt stores reject event hashes not matching 64 lowercase hex characters and keep the first row for a `(bank, dedupe_key)` key.
- `toCapsuleRecord` in `packages/mcp-server/src/memory-record.ts` returns a tombstone without content for forgotten entries. `supersessionChain` visits each id once, stops at forgotten markers, reports dangling links, and bounds each direction by `MAX_CHAIN_HOPS`.
- `consolidate` in `packages/mcp-server/src/memory-reflect.ts` includes only non-`substrate`, non-superseded `decision`/`fact` entries in `global`, `repo:`, or `graph:` scopes from the previous UTC day, capped per scope. `forwardRetain` forwards only `accepted` results with `verified_persisted`; redaction findings, VM-guest state, missing source, and expiry refuse before any plane call.
- `authorizeMemoryScope` allows unregistered scopes with `governed: false`; registered scopes allow only the owner or a grantee whose access covers the request. Registry and grant parsers return a problem for malformed entries rather than skipping them.

## Connections

These files depend on `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-write.ts`, `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/recall-snapshot.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/repo-scope.ts`, `packages/mcp-server/src/memory-class.ts`, `packages/mcp-server/src/memory-receipts-store.ts`, and the dataplane feature modules under `packages/mcp-server/src/dataplane/`. `packages/mcp-server/src/memory-receipts.ts` also imports `verifyMerkleProofAgainstCommitment` from `@​substrate/ledger`; `packages/mcp-server/src/memory-receipts-store.ts` takes a Bun `SQL` connection.

## Review notes

- Check precedence and fallback order when changing `qualityOf`, `attachQuality`, `verifyMemoryReceipt`, or `recordAcceptedReceipt`, especially supersession over lifetime, grant checks before verdicts, and first-row receipt retention.
- Check every new recall path against the shared budget, forgotten-entry withholding, visibility filtering, and the non-mutation of input hits.
- Check any new retained or payload field against redaction, allowlists, metadata keys, and document-id construction, since those determine refusal and dedupe behaviour.
- Check parsers in `packages/mcp-server/src/memory-scope.ts` and `packages/mcp-server/src/memory-receipts-store.ts` for fail-closed handling of malformed input and for errors that expose only codes, not stored values.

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
