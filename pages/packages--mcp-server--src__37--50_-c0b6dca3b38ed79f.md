<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/50)","sourcesHash":"820cc82811c97b75ac39739d2c6b16b84c38ba671099486db547fe5ac0d8dea3","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/memory-receipt-verify.ts","packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts"]} -->
# packages/mcp-server/src (37/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory receipts, verification, consolidation, forwarding, scope gating, and recall views over the memory index, ledger, and Hindsight/Anda planes.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/memory-receipts.ts`: `MemoryReceipt`, `MemoryReceiptStore`, `MemoryReceiptWiring`, `receiptBankFor`, `recordAcceptedReceipt`, `verifyReceipt`, `RECEIPT_FAILURES`, `DEFAULT_RECEIPT_DEADLINE_MS`. `recordAcceptedReceipt` is the write-side recorder; `verifyReceipt` checks a receipt against injected `ReceiptChain`/`ReceiptAnchors` ports.
- `packages/mcp-server/src/memory-receipts-store.ts`: `PostgresMemoryReceiptStore` and `InMemoryMemoryReceiptStore` implementing `MemoryReceiptStore`/`MemoryReceiptLog`, `LoggedReceipt`, SQL constants `RECEIPT_FIND_SQL`, `RECEIPT_INSERT_SQL`, `RECEIPT_DELETE_SQL`, `RECEIPT_LOG_SQL`, `RECEIPT_BY_EVENT_SQL`, and `MemoryReceiptStoreError`.
- `packages/mcp-server/src/memory-receipt-verify.ts`: `verifyMemoryReceipt`, `entryDigestMatches`, `ReceiptVerifyPorts`, `LedgerWrite`, `ReceiptVerifyInput`, `MemoryReceiptVerifyResult`, `RECEIPT_VERIFY_FAILURES`, `RECEIPT_STORE_NOT_WIRED`. Split into `verifyByMemory` and `verifyByReceipt`, both ending in internal `judge`.
- `packages/mcp-server/src/memory-record.ts`: `toNexusRecord`, `toCapsuleRecord`, `supersessionChain`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `FORGOTTEN_PREFIX`, `MAX_CHAIN_HOPS`. Used by `memory-receipt-verify.ts` and `packages/mcp-server/src/memory-verify.ts` for hashing and provenance views.
- `packages/mcp-server/src/memory-verify.ts`: `verifyMemoryRecord`, `MemoryVerifyDeps`, `AnchorEvidence`, `MemoryVerifyResult`, `MemoryVerifyError`, `ANCHOR_STATUSES`, `VERIFY_STATUSES`, `DEFAULT_ANCHOR_TIMEOUT_MS`.
- `packages/mcp-server/src/memory-reflect.ts`: `consolidate`, `reflectWindow`, `readStandingEntries`, `runReflectPass`, `MemoryReflectJob`, `createMemoryReflectJob`, `REFLECT_WRITER`, `REFLECT_ACTION`, `REFLECT_INTERVAL_MS`, `REFLECT_SOURCE_KINDS`, `MAINTENANCE_MAX_ROWS`.
- `packages/mcp-server/src/memory-retain.ts`: `forwardRetain`, `replayRetain`, `retainDocumentId`, `retainJoinKeys`, `emitRetainWarning`, `RETAIN_JOIN_KEYS`, `HINDSIGHT_NOT_CONFIGURED`, `RetainDeps`, `ForwardOutcome`.
- `packages/mcp-server/src/memory-scope.ts`: `parseMemoryScopeRegistry`, `parseMemoryScopeGrants`, `memoryScopeFromEnv`, `canonicalMemoryScope`, `authorizeMemoryScope`, `accessCovers`, `isGovernedScope`, `describeMemoryScope`, `memoryScopeRefusalPayload`, env-name and refusal constants.
- `packages/mcp-server/src/memory-search.ts`: `mergeDerivedHits`, `MergedMemoryResults`.
- `packages/mcp-server/src/memory-space-registry.ts`: `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, `SpaceRegistry`, `SpaceDrift`.
- `packages/mcp-server/src/memory-time-travel.ts`: `answerMemoryRecall`, `recallAsOf`, `AsOfDeps`, `AsOfCandidate`, `AsOfResult`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`.

## Contracts (invariants and failure behaviour the code enforces)

- `verifyMemoryReceipt` returns `unavailable` when ports are undefined or a port throws, truncating the error text to 200 characters; unreadable or missing entries answer `not_found`. `judge` checks in fixed order: ledger `entry_id` match (`chain-broken`), `receiptBankFor` equality (`bank-mismatch`), stored hashes (`hash-mismatch`), then content recomputation via `matchEntryHash` (`digest-mismatch`). Multiple readable matches for one event hash answer `failed: ambiguous-receipt`; the `memory_id` path with a ledger write but no receipt answers `chain-broken`.
- `verifyReceipt` checks chain presence, hash, anchor-period equality, then Merkle proof; unanchored receipts pass after the period check, and malformed commitments map to `proof-invalid`.
- `recordAcceptedReceipt` returns `off`, `skipped`, `recorded`, `already-recorded`, or `failed` without throwing; each store call is wrapped in `within` with `deadlineMs ?? DEFAULT_RECEIPT_DEADLINE_MS`. Compensation deletes only a settled, successful insert whose stored hash still matches.
- Both receipt stores reject non-`^[0-9a-f]{64}$` event hashes before insert, keep the first row per `(bank, dedupe_key)`, and map driver errors to `MemoryReceiptStoreError` keeping only SQLSTATE, classifying classes 22/23 as `invalid`, otherwise `unavailable`. The in-memory store copies values in and out and reports null ledger fields in `list`.
- `memory-record.ts` accepts either v1 or v2 hash preimages in `matchEntryHash`; `toCapsuleRecord` returns a tombstone without content for forgotten entries; `supersessionChain` visits each id once and stops at `MAX_CHAIN_HOPS`, cycles, missing links, or `forgotten:` markers.
- `verifyMemoryRecord` throws `MemoryVerifyError` only for malformed or unknown ids; empty `entry_hash`, forgotten-with-empty-text, missing or `session:` `source_event`, timeout, reader throw, and malformed evidence all return verdicts (`unverified`, `unanchored`, `hash-mismatch`, `pending`, `anchor-mismatch`, `verified`). Evidence parsing rejects unknown statuses and empty or over-200-character `proof_ref` values.
- `consolidate` includes only `decision`/`fact` entries not written by `REFLECT_WRITER`, not superseded, with non-empty text, in `global`/`repo:`/`graph:` scopes inside the window, capped per scope; `runReflectPass` counts `written`/`deduplicated`/`refused` and emits a ledger note only for newly written observations. `MemoryReflectJob` runs passes sequentially, logs failures redacted, and prevents overlapping runs.
- `forwardRetain`/`replayRetain` forward only accepted, verified entries with config present; `forwardEntry` refuses guest, unsourced, expired, and redaction-finding cases via `emitRetainWarning`, parks transient failures in the optional outbox, retries `ensureBank` once after a retain `not-found`, and classifies entries only when `classMode` is not `off`.
- Scope parsing returns failure outcomes rather than dropping malformed registry or grant entries; `authorizeMemoryScope` allows unregistered scopes as ungoverned, allows the owner, otherwise requires a covering grant. Space-registry parsing skips malformed rows individually, returns empty for unsupported versions, and its accessors require exactly one row matching derived bank and space, with shared access additionally requiring one validated shared row.
- `mergeDerivedHits` leaves index entry order unchanged, appends plane hits filtered by `visibleToCaller` and optional scope, and always attaches the untrusted-memory notice. `recallAsOf` returns `absent` without `as_of`, rejects disabled/invalid/future/missing-query inputs, refuses on unverified links or unknown supersession, and returns `unavailable` above `ASOF_CANDIDATE_LIMIT` or on out-of-order logs; sequence numbers count only caller-visible receipts.

## Connections (what it depends on)

Internal: `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/memory-write.ts` (`contentHash`, hash markers), `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-class.ts`, `packages/mcp-server/src/retain-outbox.ts`, `packages/mcp-server/src/repo-scope.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/recall-snapshot.ts`, `packages/mcp-server/src/dataplane-router.ts`, `packages/mcp-server/src/anda/recall-compose.ts`. External shown: `@​substrate/ledger` (`verifyMerkleProofAgainstCommitment`) and Bun `SQL` in the Postgres store.

## Review notes (what to check when it changes)

- Preserve check ordering in `judge`, `verifyReceipt`, and `verifyLinks`; swapping steps changes named failure reasons.
- Check grant timing: where `canRead` and `visibleToCaller` are applied relative to ledger, entry, and successor reads, and that skipped matches do not create or hide `ambiguous-receipt`.
- Keep `receiptBankFor`, writer bank derivation, and registry-derived bank/space names in agreement; a change in one place affects receipt lookup, retain forwarding, and `canAccessSpace`.
- Recheck hash preimages in `entryHashFor` against `memory-write.ts`, SQL join keys and ordering in `RECEIPT_LOG_SQL`/`RECEIPT_BY_EVENT_SQL`, deadline handling in `within`/`withDeadline`, and any new error path for leaked text, hashes beyond intended fields, or unredacted reasons.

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
- `packages/mcp-server/src/memory-verify.ts`
