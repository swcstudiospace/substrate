<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/52)","sourcesHash":"3c3338255b9a7f50835bcebb1e212688d159a7a3f17c0f093adb531f21dbe9be","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts"]} -->
# packages/mcp-server/src (38/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory recall, retention, receipt verification, consolidation, and scope and space authorization over Hindsight and the governed index.

## Interface

- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `resolveRecallBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `claudeMemRecallGroups`, `claudeMemLegAllowed`, `groupHindsightHits`, `groupClaudeMemItems`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `clampRecallBudgetMs`, plus types `DerivedMemoryHit`, `RecallReply`, `RecallGroup`, `RecallDeps`, `BankAnswer`, `FanOutOptions`, `BriefFanout`, `RecencySignal`, `RelatedRef` and constants `UNTRUSTED_MEMORY_NOTICE`, `LEDGER_STATUSES`, `MAX_RECALL_PER_BANK` re-export path, `RECENCY_HALF_LIFE_MS`, `MAX_RECENCY_BOOST`, `DEFAULT_RECALL_BUDGET_MS`. `recallMemories` and `fanOutBriefRecall` call `recallAcrossBanks` internally.
- `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits` and `MergedMemoryResults`, appending recall hits after index entries.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `emitRetainWarning`, `retainDocumentId`, `retainJoinKeys`, `RETAIN_JOIN_KEYS`, `HINDSIGHT_NOT_CONFIGURED`, and types `RetainDeps`, `RetainOutboxSink`, `ForwardOutcome`, `RetainTarget`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, `DEFAULT_RECEIPT_DEADLINE_MS`, receipt types and failure vocabularies; `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt`, `entryDigestMatches`, `ReceiptVerifyPorts`, `RECEIPT_VERIFY_FAILURES`, `RECEIPT_STORE_NOT_WIRED`; `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptStoreError`, SQL constants and log types.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-reflect.ts` exports `consolidate`, `runReflectPass`, `readStandingEntries`, `reflectWindow`, `MemoryReflectJob`, `createMemoryReflectJob` and reflect constants.
- `packages/mcp-server/src/memory-scope.ts` exports env parsers, `authorizeMemoryScope`, `accessCovers`, `isGovernedScope`, `describeMemoryScope`, `canonicalMemoryScope`, `memoryScopeRefusalPayload`.
- `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, `readSpaceRegistry`, `spaceRegistry`, `describeMemorySpaces`, `describeMemorySpacesFromEnv`.

## Contracts

- `packages/mcp-server/src/memory-recall.ts`: empty query and `vmGuest` return empty degraded replies; missing config returns non-degraded empty unless the claude-mem leg answers; `resolveRecallBanks` puts the caller bank first, dedupes, drops non-prefixed configured names, and refuses when no bank remains. `recallAcrossBanks` shares one `AbortController` budget, applies `visibleToCaller` and `options.keep` before per-bank caps via `recallBank`, and converts per-bank errors to `BankAnswer.failure`. Forgotten-entry lookups withhold entry-naming hits when the lookup fails or times out. `rankedHits` applies recency boost then decay factor, dedupes, sorts by score descending, redacts text in `derive`, and stamps `asOf`. Ledger status is surfaced only from `verified|untrusted|pending`.
- `packages/mcp-server/src/memory-retain.ts`: non-accepted or unverified results and missing config forward nothing; guest, missing source, expired entry, and any redaction finding on text/context/metadata refuse before retain; `ensureBank` failure and retain failure go through transient-outbox parking when `isTransientRetainReason` matches and a sink accepts, otherwise `emitRetainWarning`; a `not-found` retain after ensure forgets the bank, re-ensures, and retries once.
- `packages/mcp-server/src/memory-receipts.ts`: disabled or non-accepted writes return `off`/`skipped`; store calls use `within` deadlines; duplicate `(bank, dedupe_key)` returns `already-recorded`; `verifyReceipt` checks chain presence, hash, anchor period, then Merkle proof in that order. `packages/mcp-server/src/memory-receipt-verify.ts`: undefined ports or thrown errors return `unavailable`; unreadable or unresolved entries return `not_found`; `judge` checks chain link, bank, stored hashes, then digest in fixed order.
- `packages/mcp-server/src/memory-receipts-store.ts`: both stores reject non-`^[0-9a-f]{64}$` event hashes before insert, keep the first row per `(bank, dedupe_key)`, and map SQLSTATE class `22`/`23` to `invalid`, other driver errors to `unavailable`, retaining only SQLSTATE.
- `packages/mcp-server/src/memory-record.ts`: forgotten entries export as tombstones in capsules; chain walks visit each id once, stop at `forgotten:` markers, report `dangling`, and cap each direction at `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-reflect.ts`: `consolidate` keeps only `decision`/`fact`, non-`substrate`, non-superseded, non-empty entries in `global`/`repo:`/`graph:` scopes inside the previous UTC day, caps 25 per scope, and derives idempotency keys from scope, day, source ids and text; `MemoryReflectJob` runs passes sequentially and logs failures without stopping later passes.
- `packages/mcp-server/src/memory-scope.ts`: registry and grant parsers reject non-canonical scopes, unknown surfaces/kinds/access values, extra registry fields, and invalid timestamps; owner or covering grant allows a registered scope, unregistered scopes return `governed: false`.
- `packages/mcp-server/src/memory-space-registry.ts`: version other than `1` parses to empty; malformed rows are skipped individually; `spaceForBank`, `bankForMappedSurface` and `canAccessSpace` require exactly one row and equality with derived bank/space, with shared access additionally requiring exactly one validated shared row.

## Connections

`packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts`, `planes/claude-mem-lifecycle.ts`, `claude-mem-governance.ts`, `memory-banks.ts`, `memory-policy.ts`, `memory-quality.ts`, `trust-weight.ts`, `recall-decay.ts`, `recall-snapshot.ts`, `docs-freshness.ts`, `redact.ts`, `anchor-provenance.ts` and `types.ts`. `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `retain-outbox.ts`, `event.ts` and `redact.ts`. Receipt modules depend on `memory-receipts.ts`, `memory-record.ts`, `memory-receipts-store.ts`, `planes/hindsight.ts` and `@​substrate/ledger`. `packages/mcp-server/src/memory-reflect.ts` depends on injected index/write/emit ports plus `event.ts` and `redact.ts`. Scope and space modules depend on `memory-policy.ts`, `repo-scope.ts`, `anda/port.ts`, `planes/hindsight.ts` and `types.ts`.

## Review notes

Check bank resolution and alias handling when surfaces or prefixes change; verify visibility, forgotten-entry, topology, recency, decay, quality and trust ordering in `rankedHits` and `recallMemories`; confirm budget sharing across fan-out, topology lookup, forgotten lookup and claude-mem leg. For retain, check refusal ordering, join-key normalization, redaction inputs, outbox parking criteria and the single re-ensure retry. For receipts, check hash format, first-row retention, SQLSTATE mapping, deadline compensation in `recordAcceptedReceipt`, and grant-before-verdict ordering in the verifier. For scope/space changes, check canonicalization, duplicate-row handling, derived-name equality and default-deny branches.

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
