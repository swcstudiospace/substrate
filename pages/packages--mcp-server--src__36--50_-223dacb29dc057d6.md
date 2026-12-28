<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/50)","sourcesHash":"139a26868239c07035f2d2115f843fbf15d70ca747e6626232cc17e797f775a2","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts"]} -->
# packages/mcp-server/src (36/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements governed memory quality scoring, quota and payload checks, recall, receipt recording and verification, retention, scoping, and scheduled consolidation for the MCP server.

## Interface

- `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, and `attachQuality`, plus `MemoryQuality`, `QualityEvidence`, and `QualityHit`; `packages/mcp-server/src/memory-recall.ts` calls `attachQuality` inside `recallMemories` when `RecallDeps.quality` is supplied.
- `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `payloadIsSafe`, `PAYLOAD_FIELDS`, `QUOTA_REFUSAL_REMEDY`, and the `QuotaDeps`/`QuotaVerdict` types.
- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `attachRelated`, `dedupeHits`, `clampRecallBudgetMs`, `recencyBoostForAgeMs`, `UNTRUSTED_MEMORY_NOTICE`, `LEDGER_STATUSES`, and hit/reply/deps types; `packages/mcp-server/src/memory-search.ts` exports `mergeDerivedHits` and `MergedMemoryResults`, reusing the recall reply type. `recallMemories` also applies trust weighting via the injected `deps.trust`.
- `packages/mcp-server/src/memory-receipts.ts` exports `recordAcceptedReceipt`, `verifyReceipt`, `receiptBankFor`, and receipt/chain/anchor types; `packages/mcp-server/src/memory-receipts-store.ts` exports `PostgresMemoryReceiptStore`, `InMemoryMemoryReceiptStore`, `MemoryReceiptLog`, `LoggedReceipt`, `MemoryReceiptStoreError`, and the `RECEIPT_*_SQL` constants; `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt` and `entryDigestMatches`.
- `packages/mcp-server/src/memory-record.ts` exports `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, and `MAX_CHAIN_HOPS`.
- `packages/mcp-server/src/memory-retain.ts` exports `forwardRetain`, `replayRetain`, `emitRetainWarning`, `retainDocumentId`, `retainJoinKeys`, `RETAIN_JOIN_KEYS`, and `HINDSIGHT_NOT_CONFIGURED`; `packages/mcp-server/src/memory-reflect.ts` exports `consolidate`, `runReflectPass`, `readStandingEntries`, `reflectWindow`, `MemoryReflectJob`, and `createMemoryReflectJob`.
- `packages/mcp-server/src/memory-scope.ts` exports env names, `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `authorizeMemoryScope`, `isGovernedScope`, `describeMemoryScope`, and `memoryScopeRefusalPayload`; `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`.

## Contracts

- In `packages/mcp-server/src/memory-quality.ts`, supersession outranks lifetime; a `forgotten:` value in `supersededBy` is not supersession; lifetime staleness requires a known kind, parseable `created`, and `nowMs - createdMs > lifetimeMs`; absent trust/`ledger_status` evidence yields `unverified`; `attachQuality` does not mutate inputs and only lineage-compares hits with non-empty `subject` and parseable `created`.
- In `packages/mcp-server/src/memory-quota.ts`, `parseMemoryQuota` returns a safe integer ≥ 1 or `null`; `checkQuota` never refuses when `superseding` is set, and propagates a throwing `countFor`; `payloadIsSafe` requires every key in `PAYLOAD_FIELDS` and every string unchanged by `redact`.
- In `packages/mcp-server/src/memory-recall.ts`, empty query and `vmGuest` return degraded empty replies, missing config returns non-degraded empty, and bank refusal returns degraded; `recallAcrossBanks` never throws per bank, mapping timeout to `"budget exceeded"`; forgotten-entry lookup failure withholds only hits carrying `entry_id`; quality and trust lookup throws degrade without failing recall.
- In `packages/mcp-server/src/memory-receipt-verify.ts`, missing ports yield `unavailable`, unreadable or unresolved entries yield `not_found`, multiple resolvable readable matches yield `failed: ambiguous-receipt`, and `judge` checks chain, bank, stored hashes, then digest in that order. In `packages/mcp-server/src/memory-receipts.ts`, `recordAcceptedReceipt` returns `off`/`skipped` without store calls unless the result is accepted and `verified_persisted`, compensating delete runs only for a settled successful insert whose stored row still matches the hash, and `verifyReceipt` checks chain presence, hash, anchor period, then Merkle proof, returning `proof-invalid` when proof verification throws.
- In `packages/mcp-server/src/memory-record.ts`, forgotten entries become tombstones in `toCapsuleRecord` without content; `supersessionChain` visits each id once, stops forward at a forgotten marker, and bounds each direction at `MAX_CHAIN_HOPS`.
- In `packages/mcp-server/src/memory-retain.ts`, forwarding happens only for accepted, verified results with config; refusal paths emit or log `memory.retain.failed` via `emitRetainWarning`; a `not-found` retain after ensure triggers exactly one forget/ensure/retry. In `packages/mcp-server/src/memory-reflect.ts`, `consolidate` excludes `substrate`-written, superseded, out-of-window, and non-`global`/`repo:`/`graph:` entries, caps each scope at 25 sources, and `runReflectPass` emits a ledger note only for newly written, non-deduplicated observations.
- In `packages/mcp-server/src/memory-scope.ts`, parsers return `{ ok: false, problem }` on any malformed entry rather than dropping it; unregistered scopes return `{ ok: true, governed: false }`, owners pass, and a null surface never matches a grant. In `packages/mcp-server/src/memory-space-registry.ts`, parsing skips malformed rows, non-`1` versions yield empty, and accessors require exactly one matching row whose bank and space equal the derived values.

## Connections

- `packages/mcp-server/src/memory-quality.ts` depends on `isForgottenMarker` from `packages/mcp-server/src/memory-record.ts` and `MEMORY_KINDS`/`MemoryKind` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/memory-recall.ts` depends on `packages/mcp-server/src/planes/hindsight.ts` (`recallBank`), `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/memory-policy.ts` (`visibleToCaller`), `packages/mcp-server/src/recall-snapshot.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/memory-quality.ts`.
- `packages/mcp-server/src/memory-receipts-store.ts` implements the `MemoryReceiptStore` port from `packages/mcp-server/src/memory-receipts.ts`, which in turn uses `@​substrate/ledger` and `bankForSurface` from `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/memory-receipt-verify.ts` joins receipts, ledger writes, and entries through injected ports and hashes via `packages/mcp-server/src/memory-record.ts`.
- `packages/mcp-server/src/memory-record.ts` calls `contentHash`, `HASH_TENANT`, and `HASH_VERSION_MARKER` from `packages/mcp-server/src/memory-write.ts`. `packages/mcp-server/src/memory-retain.ts` depends on `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-policy.ts` (`memoryExpiry`), `packages/mcp-server/src/memory-class.ts`, `packages/mcp-server/src/retain-outbox.ts`, and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/memory-scope.ts` depends on `parseScope` from `packages/mcp-server/src/memory-policy.ts` and `refusalDigest` from `packages/mcp-server/src/repo-scope.ts`; `packages/mcp-server/src/memory-space-registry.ts` depends on `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/memory-search.ts` depends on `packages/mcp-server/src/memory-recall.ts` and `packages/mcp-server/src/memory-policy.ts`.

## Review notes

- Check any change to closed vocabularies (`MEMORY_KINDS`, `LEDGER_STATUSES`, `PAYLOAD_FIELDS`, `RECEIPT_VERIFY_FAILURES`, `MEMORY_SCOPE_KINDS`/`ACCESSES`, trust strings) for matching updates at every dispatch and filter site in these files.
- Preserve the fail direction at each boundary: recall and quality/trust legs degrade, forgotten-entry and receipt-store legs withhold or fail, scope parsers fail at boot, and space-registry access denies on duplicates or derived mismatch.
- Verify deadline handling still bounds every injected async port (forgotten lookup, topology lookup, receipt store/chain/anchor calls) and that timers are cleared on settle.
- Confirm redaction and digest-only reporting stay intact: recall hits pass through `redactValue`, retain forwards stop on any `findingRules` hit, scope refusals store `requested_sha256` only, and receipt errors keep only SQLSTATE class.
- Re-check hash and key derivations against their producers: `entryHashFor` preimages in `packages/mcp-server/src/memory-record.ts` against `packages/mcp-server/src/memory-write.ts`, `retainDocumentId` in `packages/mcp-server/src/memory-retain.ts` against recall dedupe, and `receiptBankFor` shared by writer and verifier.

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
