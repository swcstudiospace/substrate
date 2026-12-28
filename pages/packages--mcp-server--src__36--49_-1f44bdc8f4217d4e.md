<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/49)","sourcesHash":"3e59d6ba860337bd68d54ae23e5b48f7b6de27c85e004ff9eb5c2d91fece488d","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts"]} -->
# packages/mcp-server/src (36/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements Hindsight-backed memory recall, retention, receipt verification, scope governance, and historical recall for governed memory entries.

## Interface

- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `clampRecallBudgetMs`, `recencyBoostForAgeMs`, `fanOutBriefRecall`, and `briefFanoutOf`, plus `DerivedMemoryHit`, `RecallReply`, `RecallDeps`, `BankAnswer`, `UNTRUSTED_MEMORY_NOTICE`, and `LEDGER_STATUSES`. `fanOutBriefRecall` and `briefFanoutOf` expose the same fan-out as ranked `DerivedMemoryHit` values with answering-bank names.
- `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits` and `MergedMemoryResults`; it consumes a `RecallReply` and returns index `entries` unchanged in order with filtered `derived` hits appended.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, `emitRetainWarning`, `RETAIN_JOIN_KEYS`, and `HINDSIGHT_NOT_CONFIGURED`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, `MemoryReceipt`, `MemoryReceiptStore`, and `DEFAULT_RECEIPT_DEADLINE_MS`. `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptStoreError`, `LoggedReceipt`, `MemoryReceiptLog`, and the `RECEIPT_*_SQL` constants.
- `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt`, `entryDigestMatches`, `ReceiptVerifyPorts`, `RECEIPT_VERIFY_FAILURES`, and `RECEIPT_STORE_NOT_WIRED`.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, and `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, `createMemoryReflectJob`, `REFLECT_WRITER`, `REFLECT_ACTION`, and `REFLECT_INTERVAL_MS`.
- `packages/mcp-server/src/memory-scope.ts` exports `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `authorizeMemoryScope`, `accessCovers`, `isGovernedScope`, `describeMemoryScope`, `canonicalMemoryScope`, and `memoryScopeRefusalPayload`.
- `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `answerMemoryRecall`, `recallAsOf`, `ASOF_CANDIDATE_LIMIT`, and `ISO_INSTANT`.

## Contracts

- In `packages/mcp-server/src/memory-recall.ts`, `resolveRecallBanks` puts a known caller's `${prefix}${surface}` bank first, then configured banks starting with `prefix`, deduplicated; an empty result returns `refused`. `derive` applies `redactValue` to hit text and sets `derived: true`; `ledgerStatusOf` only accepts values in `LEDGER_STATUSES`. `clampRecallBudgetMs` returns `DEFAULT_RECALL_BUDGET_MS` for non-finite input and otherwise clamps to `MIN_RECALL_BUDGET_MS..MAX_RECALL_BUDGET_MS`.
- `recallAcrossBanks` shares one `AbortController` and timeout across banks, passes a `keep` predicate combining `visibleToCaller` and `options.keep` into `recallBank`, maps timeout errors to `failure: { reason: "budget exceeded", timedOut: true }`, and converts rejected bank promises to `failure: { reason: "unreachable", timedOut: false }`. `withoutForgotten` withholds hits naming an entry when the forgotten lookup returns `gone: null`.
- `recallMemories` returns empty degraded replies for empty query, `vmGuest`, and refused banks; returns empty non-degraded reply when `deps.config` is null; otherwise aggregates bank failures, topology-unread, and forgotten-check failures into `degraded: true` with a `reason` truncated via `failures.join("; ").slice(0, 300)`.
- In `packages/mcp-server/src/memory-receipt-verify.ts`, `judge` checks in order: missing/mismatched ledger write (`chain-broken`), bank mismatch (`bank-mismatch`), hash mismatch (`hash-mismatch`), then `entryDigestMatches` (`digest-mismatch`). `verifyByReceipt` skips matches with no write, no entry, or `canRead` false, returns `not_found` when none remain, and `ambiguous-receipt` when more than one remains.
- In `packages/mcp-server/src/memory-receipts-store.ts`, `checkReceipt` throws `MemoryReceiptStoreError` with code `invalid` unless `event_hash` matches `/^[0-9a-f]{64}$/`; driver errors keep only a 5-character SQLSTATE and map classes `22`/`23` to `invalid`, others to `unavailable`. Both stores keep the first row for a `(bank, dedupe_key)` key.
- In `packages/mcp-server/src/memory-record.ts`, `toCapsuleRecord` returns a tombstone without content when state is `forgotten`; `supersessionChain` visits each id once, stops each direction at `MAX_CHAIN_HOPS`, and treats `forgotten:` values as terminal markers.
- In `packages/mcp-server/src/memory-scope.ts`, parsers return `{ ok: false, problem }` for non-canonical keys/scopes, unknown kinds/accesses/surfaces, extra registry fields, and invalid timestamps. `authorizeMemoryScope` allows unregistered scopes with `governed: false`, allows the owner, otherwise requires a covering grant.
- In `packages/mcp-server/src/memory-space-registry.ts`, `parseSpaceRegistry` returns an empty registry for non-object input, wrong `version`, or non-array `mappings`, and skips malformed rows individually. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with derived bank/space values.
- In `packages/mcp-server/src/memory-time-travel.ts`, `recallAsOf` rejects empty query, invalid or future instants, returns `unavailable` above `ASOF_CANDIDATE_LIMIT` candidates, and `verifyLinks` returns `chain-broken` for missing `entry_id`/`entry_hash` and `receipt-unverified` for hash or digest mismatch.

## Connections

- `packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts` (`recallBank`, `MAX_RECALL_PER_BANK`), `memory-banks.ts`, `memory-policy.ts` (`visibleToCaller`), `recall-snapshot.ts`, `recall-decay.ts`, `memory-quality.ts`, `trust-weight.ts`, `redact.ts`, and `types.ts` (`SURFACES`).
- `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts` (`bankForSurface`, `ensureBank`, `forgetEnsuredBank`, `retainMemories`), `memory-class.ts`, `memory-policy.ts` (`memoryExpiry`), `retain-outbox.ts`, `redact.ts`, and `event.ts`.
- `packages/mcp-server/src/memory-receipts.ts` depends on `@​substrate/ledger` (`verifyMerkleProofAgainstCommitment`) and `planes/hindsight.ts` (`bankForSurface`). `packages/mcp-server/src/memory-receipt-verify.ts` depends on `memory-record.ts` and `memory-receipts.ts`.
- `packages/mcp-server/src/memory-reflect.ts` depends on `event.ts` (`canonicalJson`, `sha256Hex`), `redact.ts`, and types from `types.ts`. `packages/mcp-server/src/memory-time-travel.ts` depends on `memory-receipts-store.ts` types, `recall-snapshot.ts` (`withDeadline`), `memory-policy.ts`, and `memory-recall.ts`.

## Review notes

- Check shared-budget accounting in `packages/mcp-server/src/memory-recall.ts`: topology lookup, fan-out, and forgotten-entry lookup all consume the same deadline, and `enforce` filters `notFound` failures only for topology-added banks.
- Check ordering in `packages/mcp-server/src/memory-recall.ts`: recency boost, then decay multiplication, then `dedupeHits`, then score sort, then `attachRelated`, quality, and trust re-ranking.
- Check divergent failure modes: recall withholds entry-naming hits when the forgotten lookup fails, while quality and trust lookups in `recallMemories` swallow errors and leave hits or ranking unchanged.
- Check `packages/mcp-server/src/memory-receipt-verify.ts` grant ordering: the `memory_id` path reads the entry before receipts, while the `receipt_id` path reads writes and entries before skipping unreadable matches.
- Check `packages/mcp-server/src/memory-retain.ts` refusal order: `vmGuest`, missing source, expiry, then redaction findings across text, context, and metadata values before any `ensureBank` or `retainMemories` call.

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
