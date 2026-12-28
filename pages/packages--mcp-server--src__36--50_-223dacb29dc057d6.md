<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/50)","sourcesHash":"e0ee72d144cdd893802a2ae347435c37e4431d26703b9a758ecee93585950036","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts"]} -->
# packages/mcp-server/src (36/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory recall, retention, receipts, quality, quotas, scoping, and scheduled maintenance over the governed index and Hindsight plane.

## Interface

`packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, and `attachQuality`; `packages/mcp-server/src/memory-recall.ts` calls `attachQuality` inside `recallMemories`. `packages/mcp-server/src/memory-recall.ts` also exports `recallMemories`, `recallAcrossBanks`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, `fanOutBriefRecall`, and `briefFanoutOf`. `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits`, consuming `RecallReply`. `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `payloadIsSafe`, `PAYLOAD_FIELDS`, and `QUOTA_REFUSAL_REMEDY`. Receipt code spans `packages/mcp-server/src/memory-receipts.ts` (`recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`), `packages/mcp-server/src/memory-receipts-store.ts` (`PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, SQL constants), and `packages/mcp-server/src/memory-receipt-verify.ts` (`verifyMemoryReceipt`, `entryDigestMatches`). `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, and `isForgottenMarker`. `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, and `emitRetainWarning`. `packages/mcp-server/src/memory-reflect.ts` exports `consolidate`, `reflectWindow`, `readStandingEntries`, `runReflectPass`, `MemoryReflectJob`, and `createMemoryReflectJob`. `packages/mcp-server/src/memory-scope.ts` exports parsers, `authorizeMemoryScope`, and `describeMemoryScope`; `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`.

## Contracts

`qualityOf` in `packages/mcp-server/src/memory-quality.ts` gives supersession precedence over lifetime expiry; a `forgotten:` value from `isForgottenMarker` is not a successor, unknown kinds or unparseable dates produce no lifetime stale result, and verification requires `verified-by-test`, `human-confirmed`, or `ledgerStatus === "verified"`. `attachQuality` does not mutate inputs and supersedes all but the newest hit per scope+kind+subject lineage. `checkQuota` in `packages/mcp-server/src/memory-quota.ts` never refuses a superseding write and propagates `countFor` errors; `payloadIsSafe` rejects non-allowlisted keys or string values changed by `redact`. `recallMemories` in `packages/mcp-server/src/memory-recall.ts` returns empty degraded replies for missing query, guest, or refused banks, empty non-degraded for unconfigured Hindsight, and partial results on bank failure; failed or timed-out forgotten-entry checks withhold hits naming an entry. `verifyMemoryReceipt` returns only `verified`, `failed`, `not_found`, or `unavailable`, filtering unreadable entries to `not_found` before judging. `recordAcceptedReceipt` in `packages/mcp-server/src/memory-receipts.ts` never throws and returns `failed` on store error or deadline. `supersessionChain` in `packages/mcp-server/src/memory-record.ts` is cycle-safe and bounded by `MAX_CHAIN_HOPS = 256`. Parsers in `packages/mcp-server/src/memory-scope.ts` reject an entire registry or grant set on any invalid entry; unregistered scopes return `{ ok: true, governed: false }`. `parseSpaceRegistry` in `packages/mcp-server/src/memory-space-registry.ts` returns empty for unsupported versions, skips malformed rows, and accessors deny duplicate or non-derived mappings.

## Connections

`packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts`, `memory-banks.ts`, `memory-policy.ts`, `recall-decay.ts`, `recall-snapshot.ts`, `trust-weight.ts`, and `redact.ts`. `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `retain-outbox.ts`, and `redact.ts`. Receipt modules depend on `memory-record.ts`, `memory-receipts.ts`, `planes/hindsight.ts`, and `@​substrate/ledger`. `packages/mcp-server/src/memory-reflect.ts` depends on `event.ts` and `redact.ts` plus injected reader, writer, and emitter ports. `packages/mcp-server/src/memory-space-registry.ts` depends on `anda/port.ts` and `planes/hindsight.ts`.

## Review notes

Check closed vocabularies (`MEMORY_KINDS`, `LEDGER_STATUSES`, `SURFACES`, trust values, scope kinds) when adding values, since mismatches silently degrade to absent or unverified. Preserve deadline and abort handling in recall, receipt, and retain paths, and the fail-closed forgotten-entry and receipt-store paths versus fail-open recall, quality, and trust paths. Verify redaction runs before any text or metadata leaves `packages/mcp-server/src/memory-recall.ts` or `packages/mcp-server/src/memory-retain.ts`, and that SQL constants in `packages/mcp-server/src/memory-receipts-store.ts` still match the store contract in `packages/mcp-server/src/memory-receipts.ts`.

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
- `packages/mcp-server/src/memory-recall.ts`
- `packages/mcp-server/src/memory-receipt-verify.ts`
- `packages/mcp-server/src/memory-receipts-store.ts`
- `packages/mcp-server/src/memory-receipts.ts`
- `packages/mcp-server/src/memory-record.ts`
- `packages/mcp-server/src/memory-reflect.ts`
- `packages/mcp-server/src/memory-retain.ts`
- `packages/mcp-server/src/memory-scope.ts`
- `packages/mcp-server/src/memory-search.ts`
- `packages/mcp-server/src/memory-space-registry.ts`
