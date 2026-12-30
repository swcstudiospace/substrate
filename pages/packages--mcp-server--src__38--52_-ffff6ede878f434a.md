<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/52)","sourcesHash":"e3db4227eeed99eb02e5b35f6f1d666ebb0d0d95a0b48fe66722bc32eebff389","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts"]} -->
# packages/mcp-server/src (38/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory recall, forwarding, consolidation, scope authorisation, and receipt verification for the MCP server.

## Interface

`packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `clampRecallBudgetMs`, `dedupeHits`, `attachRelated`, `recencyBoostForAgeMs`, `groupHindsightHits`, `groupClaudeMemItems`, `claudeMemRecallGroups`, and `claudeMemLegAllowed`, with types including `DerivedMemoryHit`, `RecallReply`, `RecallDeps`, `BankAnswer`, and `ClaudeMemRecallPort`. `recallMemories` orchestrates the bank fan-out; `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits`, which consumes a `RecallReply` and appends derived hits after index entries. `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, and `emitRetainWarning`. `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `contentOf`, `entryHashFor`, and `matchEntryHash`. `packages/mcp-server/src/memory-reflect.ts` exports `readStandingEntries`, `reflectWindow`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, and `createMemoryReflectJob`. `packages/mcp-server/src/memory-scope.ts` exports parsers `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, and `memoryScopeFromEnv`, plus `authorizeMemoryScope`, `isGovernedScope`, and `describeMemoryScope`. `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, `readSpaceRegistry`, `spaceRegistry`, and `describeMemorySpaces`. Receipt handling is split across `packages/mcp-server/src/memory-receipts.ts` (`recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`), `packages/mcp-server/src/memory-receipts-store.ts` (`PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, SQL constants, `MemoryReceiptStoreError`), and `packages/mcp-server/src/memory-receipt-verify.ts` (`verifyMemoryReceipt`, `entryDigestMatches`).

## Contracts

`resolveRecallBanks` puts a known caller surface's bank first, then configured banks matching the prefix, deduplicated; with none it returns `refused`. `recallAcrossBanks` shares one `AbortController` budget, filters hits through `visibleToCaller` before per-bank capping, and converts bank errors into `BankAnswer.failure`. `recallMemories` returns empty degraded replies for missing query, VM guests, and refused bank resolution; unresolved topology, forgotten-entry, and bank failures add failure strings and set `degraded`. Forgotten-entry lookup failure withholds hits naming an entry. `clampRecallBudgetMs` falls back to the default for non-finite input and otherwise truncates and clamps. Receipt verification in `verifyMemoryReceipt` returns `unavailable` without ports, catches errors into `unavailable`, and `judge` checks chain linkage, bank, stored hashes, then digest in that order. `recordAcceptedReceipt` returns `off`, `skipped`, `already-recorded`, `recorded`, or `failed` without throwing. Both receipt stores reject non-64-lowercase-hex event hashes before insert and keep the first row per bank and dedupe key. `supersessionChain` visits each id once, caps each direction at `MAX_CHAIN_HOPS`, and treats `forgotten:` markers as terminal. `authorizeMemoryScope` allows unregistered scopes as ungoverned, allows owners, and otherwise requires a covering grant. Space-registry accessors require exactly one matching row equal to the derived bank and space.

## Connections

`packages/mcp-server/src/memory-recall.ts` depends on `planes/hindsight.ts`, `planes/claude-mem-lifecycle.ts`, `memory-banks.ts`, `memory-policy.ts`, `recall-decay.ts`, `recall-snapshot.ts`, `trust-weight.ts`, `memory-quality.ts`, and `redact.ts`. `packages/mcp-server/src/memory-retain.ts` depends on `planes/hindsight.ts`, `memory-class.ts`, `memory-policy.ts`, `retain-outbox.ts`, and `redact.ts`. `packages/mcp-server/src/memory-receipts.ts` uses `verifyMerkleProofAgainstCommitment` from `@​substrate/ledger`; `packages/mcp-server/src/memory-receipts-store.ts` uses Bun `SQL`. `packages/mcp-server/src/memory-space-registry.ts` reads `node:fs` and derives names via `anda/port.ts` and `planes/hindsight.ts`.

## Review notes

Check shared-budget accounting across topology lookup, fan-out, forgotten lookup, and the claude-mem leg; visibility filtering before caps; dedupe and score mutation order for recency, decay, and trust; receipt ambiguity handling after unreadable matches are skipped; hash acceptance for both v1 and v2 preimages; store error classification by SQLSTATE class; scope canonicalisation in parsers versus gate lookups; and registry duplicate handling in drift reporting versus accessor denial.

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
