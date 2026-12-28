<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/48)","sourcesHash":"3e59d6ba860337bd68d54ae23e5b48f7b6de27c85e004ff9eb5c2d91fece488d","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts"]} -->
# packages/mcp-server/src (36/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory recall, retention, receipt verification, scope authorisation, consolidation, and historical recall over the Hindsight plane and the governed index.

## Interface

- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `attachRelated`, `dedupeHits`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, `LEDGER_STATUSES`, `UNTRUSTED_MEMORY_NOTICE`, and the types `RecallInput`, `RecallReply`, `RecallDeps`, `DerivedMemoryHit`, `BankAnswer`, `FanOutOptions`, `BriefFanout`, `RecencySignal`, `RelatedRef`. `recallMemories` and `fanOutBriefRecall` both call `recallAcrossBanks`.
- `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits` and `MergedMemoryResults`, importing `RecallReply` and `DerivedMemoryHit` from `packages/mcp-server/src/memory-recall.ts`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, `MemoryReceipt`, `MemoryReceiptStore`, `MemoryReceiptWiring`, and `RECEIPT_FAILURES`. `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptStoreError`, `LoggedReceipt`, `MemoryReceiptLog`, and the SQL constants `RECEIPT_FIND_SQL`, `RECEIPT_INSERT_SQL`, `RECEIPT_DELETE_SQL`, `RECEIPT_LOG_SQL`, `RECEIPT_BY_EVENT_SQL`.
- `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt`, `entryDigestMatches`, `ReceiptVerifyPorts`, `RECEIPT_VERIFY_FAILURES`, and `RECEIPT_STORE_NOT_WIRED`.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, and `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `emitRetainWarning`, `retainDocumentId`, `retainJoinKeys`, `RETAIN_JOIN_KEYS`, `HINDSIGHT_NOT_CONFIGURED`, `RetainDeps`, and `ForwardOutcome`.
- `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, `createMemoryReflectJob`, `REFLECT_WRITER`, `REFLECT_ACTION`, `REFLECT_INTERVAL_MS`, `REFLECT_SOURCE_KINDS`, and `MAINTENANCE_MAX_ROWS`.
- `packages/mcp-server/src/memory-scope.ts` exports `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `authorizeMemoryScope`, `canonicalMemoryScope`, `accessCovers`, `isGovernedScope`, `describeMemoryScope`, and `memoryScopeRefusalPayload`.
- `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `answerMemoryRecall`, `recallAsOf`, `AsOfDeps`, `AsOfCandidate`, `ASOF_CANDIDATE_LIMIT`, and `ISO_INSTANT`.

## Contracts

- In `packages/mcp-server/src/memory-recall.ts`, `recallMemories` returns empty results with `degraded: true` for empty query, `vmGuest`, and bank refusal; empty results with `degraded: false` when `deps.config` is null. `resolveRecallBanks` puts a known caller's bank first, then configured banks starting with the prefix, deduplicated, and refuses when the list is empty. `recallAcrossBanks` shares one `AbortController` across banks, converts timeout failures to `budget exceeded`, and never throws: per-bank failures become `BankAnswer.failure`. Visibility via `visibleToCaller` is applied inside `recallBank`'s `keep` predicate before the per-bank cap. `withoutForgotten` withholds every hit naming an entry when the forgotten lookup throws or times out. `ledgerStatusOf` surfaces only `verified`, `untrusted`, or `pending`. `derive` applies `redactValue` to hit text and sets `derived: true`. `dedupeHits` collapses first by bank plus `document_id` or text, then across banks by identical text only, keeping the highest score. Recency boost is capped by `MAX_RECENCY_BOOST` and decay multiplies score; neither filters hits.
- In `packages/mcp-server/src/memory-receipt-verify.ts`, `verifyMemoryReceipt` returns `unavailable` when ports are undefined or any port throws. `verifyByMemory` returns `not_found` for missing entry, missing idempotency key, or `canRead` false. `verifyByReceipt` skips matches whose write, entry, or grant does not resolve, returns `not_found` when none remain, and `failed` with `ambiguous-receipt` when more than one remains. `judge` checks in order: `chain-broken`, `bank-mismatch`, `hash-mismatch`, `digest-mismatch`.
- In `packages/mcp-server/src/memory-receipts.ts`, `recordAcceptedReceipt` returns `off` when wiring is absent or disabled, `skipped` unless the result is accepted and `verified_persisted` with an entry, `already-recorded` when a row exists, and `failed` on store error or deadline; on failure it deletes the inserted row only when the insert settled successfully and a re-read row matches the receipt hash. `verifyReceipt` checks chain presence, hash, anchor period equality, then Merkle proof via `verifyMerkleProofAgainstCommitment`, returning `chain-broken`, `hash-mismatch`, or `proof-invalid`.
- In `packages/mcp-server/src/memory-receipts-store.ts`, `checkReceipt` rejects event hashes not matching `/^[0-9a-f]{64}$/`. Both stores keep the first row per `(bank, dedupe_key)`. Driver errors become `MemoryReceiptStoreError` with code `invalid` for SQLSTATE classes 22 or 23 and `unavailable` otherwise, carrying only the SQLSTATE.
- In `packages/mcp-server/src/memory-record.ts`, `toCapsuleRecord` returns a tombstone without content when state is `forgotten`. `supersessionChain` visits each id once, bounds each direction by `MAX_CHAIN_HOPS`, treats `forgotten:` markers as terminal, and reports `dangling` ids.
- In `packages/mcp-server/src/memory-retain.ts`, `forwardRetain` forwards nothing for unaccepted, unverified, or unconfigured results. `forwardEntry` refuses `vm-guest`, missing source, expired entries, and any text, context, or metadata value changed by a redaction rule. A `not-found` retain after `ensureBank` triggers one forget, re-ensure, and retry. Transient failures enqueue to `deps.outbox` when present and taken.
- In `packages/mcp-server/src/memory-reflect.ts`, `consolidate` includes only `decision` and `fact` kinds, excludes writer `substrate`, superseded entries, empty text, and scopes other than `global`, `repo:`, and `graph:`, capped at 25 sources per scope. `runReflectPass` counts non-accepted or unverified writes as `refused` and emits a ledger note only for newly written observations. `MemoryReflectJob.run` reuses an in-flight pass promise.
- In `packages/mcp-server/src/memory-scope.ts`, registry and grant parsers return `ok: false` on the first malformed entry rather than dropping it. `authorizeMemoryScope` returns `governed: false` for unregistered scopes, allows the owner, otherwise requires a covering grant.
- In `packages/mcp-server/src/memory-space-registry.ts`, `parseSpaceRegistry` returns empty for non-object input or `version` other than 1 and skips malformed rows individually. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row whose bank and space equal the derived values; `canAccessSpace` additionally requires exactly one valid shared row for shared access.
- In `packages/mcp-server/src/memory-time-travel.ts`, `recallAsOf` rejects empty query, non-ISO or unparseable `asOf`, and future instants; returns `unavailable` when candidates exceed `ASOF_CANDIDATE_LIMIT`, when the log is out of order, or when any port throws or times out. Forgotten candidates are always excluded, unknown supersession among visible receipts refuses with `supersession-unknown`, and `verifyLinks` checks every receipt at or before the instant before any item is returned.

## Connections

- `packages/mcp-server/src/memory-recall.ts` imports from `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/recall-snapshot.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/memory-quality.ts`, `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/anchor-provenance.ts`, `packages/mcp-server/src/planes/relations.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/memory-retain.ts` imports from `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-class.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/retain-outbox.ts`, `packages/mcp-server/src/event.ts`, and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/memory-receipts.ts` imports `verifyMerkleProofAgainstCommitment` from `@​substrate/ledger` and `bankForSurface` from `packages/mcp-server/src/planes/hindsight.ts`. `packages/mcp-server/src/memory-receipt-verify.ts` imports from `packages/mcp-server/src/memory-record.ts`, `packages/mcp-server/src/memory-receipts.ts`, and `packages/mcp-server/src/memory-receipts-store.ts`.
- `packages/mcp-server/src/memory-time-travel.ts` imports `LoggedReceipt` from `packages/mcp-server/src/memory-receipts-store.ts` and `withDeadline` from `packages/mcp-server/src/recall-snapshot.ts`.
- `packages/mcp-server/src/memory-scope.ts` imports `parseScope` from `packages/mcp-server/src/memory-policy.ts` and `refusalDigest` from `packages/mcp-server/src/repo-scope.ts`. `packages/mcp-server/src/memory-space-registry.ts` imports from `packages/mcp-server/src/anda/port.ts` and `packages/mcp-server/src/planes/hindsight.ts`. Most external effects are injected: `fetchImpl`, `emit`, receipt stores, `writeFor`, `readEntry`, `searchCandidates`, `ledgerDigest`, timers, and grant lookups.

## Review notes

- Check the asymmetry in `packages/mcp-server/src/memory-recall.ts`: forgotten-entry failures fail closed while bank failures, quality lookup failures, and trust lookup failures leave results served with `degraded` or unchanged ranking.
- Check that topology `enforce` waits at most half the budget in `neighboursWithin` and that the remaining budget passed to `recallAcrossBanks` stays positive, and that `shadow` mode calls `onShadow` with `null` on lookup failure.
- Check that `packages/mcp-server/src/memory-receipt-verify.ts` grant checks happen before any verdict in both input paths, and that skipped matches in `verifyByReceipt` cannot suppress an `ambiguous-receipt` outcome for readable matches.
- Check deadline handling in `packages/mcp-server/src/memory-receipts.ts` and `packages/mcp-server/src/memory-time-travel.ts`: timers must be cleared and timeouts must not fall back to live data.
- Check `packages/mcp-server/src/memory-retain.ts` for metadata or context values reaching `retainMemories` without passing `findingRules`, and for the single-retry bound after `not-found`.
- Check scope and space parsers for new fields or kinds: `packages/mcp-server/src/memory-scope.ts` rejects unknown registry fields, and `packages/mcp-server/src/memory-space-registry.ts` accessors must keep requiring derived equality on both bank and space.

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
- `packages/mcp-server/src/memory-time-travel.ts`
