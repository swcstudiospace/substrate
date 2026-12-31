<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/52)","sourcesHash":"33c0c7115e8e2ed6426d432d28c510f12e192cb369b7f029cfd1855545b77e73","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":["packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts"]} -->
# packages/mcp-server/src (38/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory recall, receipt recording and verification, retention forwarding, scheduled consolidation, and scope and bank-space access checks.

## Interface

`packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, `claudeMemRecallGroups`, `claudeMemLegAllowed`, `groupHindsightHits`, and `groupClaudeMemItems`, plus `DerivedMemoryHit`, `RecallReply`, `RecallDeps`, `BankAnswer`, and `UNTRUSTED_MEMORY_NOTICE`. `fanOutBriefRecall` reuses `recallAcrossBanks` and shapes its result through `briefFanoutOf`.

`packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, and `receiptBankFor`. `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt` and `entryDigestMatches`. `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptStoreError`, and SQL constants.

`packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, and `isForgottenMarker`. `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, and `emitRetainWarning`. `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, and `createMemoryReflectJob`.

`packages/mcp-server/src/memory-scope.ts` exports environment parsers, `authorizeMemoryScope`, `canonicalMemoryScope`, and `describeMemoryScope`. `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits`. `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, `readSpaceRegistry`, `spaceRegistry`, and `describeMemorySpaces`.

## Contracts

`recallMemories` in `packages/mcp-server/src/memory-recall.ts` returns empty degraded replies for a missing query, VM guest, or refused bank set; an absent Hindsight configuration is non-degraded. Bank resolution puts a known caller surface first, applies `BANK_SURFACE_ALIASES`, then adds configured names under the required prefix, deduplicated; an empty result is refused. `recallAcrossBanks` shares one abort budget, applies `visibleToCaller` and any caller `keep` predicate before each bank answer settles, and converts bank errors into per-bank `failure` values. Forgotten-entry lookup failure or timeout withholds hits that name an entry and marks the reply through failure text. Ranking optionally adds the capped recency boost and decay multiplier, deduplicates, sorts by score, redacts text in `derive`, and stamps `asOf`. Quality lookup errors clear provenance to an empty map; trust weighting errors leave ranking unchanged. The claude-mem leg requires a configured port, a known caller surface, and a non-guest caller, and races its connector against the same budget.

`verifyMemoryReceipt` in `packages/mcp-server/src/memory-receipt-verify.ts` returns `unavailable` without ports or on caught errors. Its `judge` checks, in order, ledger chain linkage, writer bank, stored hashes, then content digest, returning `chain-broken`, `bank-mismatch`, `hash-mismatch`, or `digest-mismatch`; multiple resolvable readable receipt matches return `ambiguous-receipt`. `recordAcceptedReceipt` in `packages/mcp-server/src/memory-receipts.ts` records only accepted, verified results with an entry, returns `already-recorded` for an existing key, and returns `failed` on store errors or deadlines. Both store adapters in `packages/mcp-server/src/memory-receipts-store.ts` reject event hashes not matching 64 lowercase hexadecimal characters and keep the first row for a bank and dedupe key.

`toCapsuleRecord` in `packages/mcp-server/src/memory-record.ts` returns a tombstone without content for forgotten entries. `supersessionChain` visits each id once and stops at 256 hops per direction, a missing row, a cycle, or a `forgotten:` marker.

`forwardEntry` in `packages/mcp-server/src/memory-retain.ts` refuses VM guests, missing source, expired entries, and text, context, or metadata values changed by redaction rules. A `not-found` retain after `ensureBank` forgets the ensured bank, re-ensures, and retries once. Transient failures enqueue only when an outbox sink accepts them; other failures emit `emitRetainWarning`.

`consolidate` in `packages/mcp-server/src/memory-reflect.ts` includes only `decision` and `fact` entries from the prior UTC day, excludes the `substrate` writer, superseded or empty entries, and scopes outside `global`, `repo:`, and `graph:`. It caps each scope at 25 sources and derives the observation idempotency key from scope, day, source ids, and text.

`authorizeMemoryScope` in `packages/mcp-server/src/memory-scope.ts` allows unregistered scopes as ungoverned; registered scopes require the owner or a grant whose access covers the request. `parseSpaceRegistry` in `packages/mcp-server/src/memory-space-registry.ts` returns an empty registry for a non-1 version, skips malformed rows individually, and keeps duplicates for drift reporting. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with derived bank and space values.

## Connections

`packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts` for bank recall, `memory-banks.ts` and `memory-policy.ts` for topology and visibility, `planes/claude-mem-lifecycle.ts` and `claude-mem-governance.ts` for the second plane, `redact.ts` for served text, and `recall-decay.ts`, `memory-quality.ts`, and `trust-weight.ts` for ranking and annotation. `packages/mcp-server/src/memory-receipt-verify.ts` depends on `memory-record.ts`, `memory-receipts.ts`, and `memory-receipts-store.ts` types. `packages/mcp-server/src/memory-receipts.ts` depends on `@​substrate/ledger` for Merkle proof verification. `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `redact.ts`, and `retain-outbox.ts`. `packages/mcp-server/src/memory-search.ts` consumes the recall reply type and caller visibility from `memory-recall.ts` and `memory-policy.ts`.

## Review notes

Check changes to budget handling in `packages/mcp-server/src/memory-recall.ts` against the shared deadline, forgotten-entry withholding, topology half-budget, and claude-mem race. Check any change to `dedupeHits`, `rankedHits`, recency, decay, quality, or trust for score mutation before sorting and for bank attribution on surviving hits.

Check `packages/mcp-server/src/memory-receipt-verify.ts` for grant checks before verdicts, closed `LedgerStatus` and receipt-failure vocabularies, and the fixed `judge` order. Check `packages/mcp-server/src/memory-receipts-store.ts` that driver error text remains excluded and only SQLSTATE is retained.

Check `packages/mcp-server/src/memory-retain.ts` that redaction findings still stop forwarding and that transient parking does not swallow non-transient failures. Check `packages/mcp-server/src/memory-scope.ts` and `packages/mcp-server/src/memory-space-registry.ts` parsers for fail-closed handling of malformed operator input and duplicate rows.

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
