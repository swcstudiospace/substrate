<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/48)","sourcesHash":"355f2bcef2b3613b469f215fecd6682de81b0adb184c6c35c3d006e8f792251c","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/memory-receipts-store.ts","packages/mcp-server/src/memory-receipts.ts","packages/mcp-server/src/memory-record.ts","packages/mcp-server/src/memory-reflect.ts","packages/mcp-server/src/memory-retain.ts","packages/mcp-server/src/memory-scope.ts","packages/mcp-server/src/memory-search.ts","packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts"]} -->
# packages/mcp-server/src (36/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase records, verifies, consolidates, forwards, and governs access to governed memory entries and their receipts.

## Interface

`packages/mcp-server/src/memory-receipts.ts` exports `MemoryReceipt`, `MemoryReceiptStore`, `MemoryReceiptWiring`, `DEFAULT_RECEIPT_DEADLINE_MS`, `receiptBankFor`, `recordAcceptedReceipt`, `ReceiptChain`, `ReceiptAnchors`, `VerifyReceiptDeps`, `RECEIPT_FAILURES`, and `verifyReceipt`; no caller is shown in the given sources except that `recordAcceptedReceipt` calls `wiring.store.find/insert/delete` and `verifyReceipt` calls injected `chain` and `anchors` ports. `packages/mcp-server/src/memory-receipts-store.ts` exports the SQL constants `RECEIPT_FIND_SQL`, `RECEIPT_INSERT_SQL`, `RECEIPT_DELETE_SQL`, `RECEIPT_LOG_SQL`, `RECEIPT_BY_EVENT_SQL`, plus `LoggedReceipt`, `MemoryReceiptLog`, `MemoryReceiptStoreError`, `PostgresMemoryReceiptStore`, and `InMemoryMemoryReceiptStore` (with `receipts()`). `packages/mcp-server/src/memory-record.ts` exports `FORGOTTEN_PREFIX`, `MAX_CHAIN_HOPS`, `NexusRecord`, `CapsuleRecord`, `TombstoneRecord`, `entryHashFor`, `matchEntryHash`, `contentOf`, `isForgottenMarker`, `toNexusRecord`, `toCapsuleRecord`, and `supersessionChain`; `packages/mcp-server/src/memory-verify.ts` reuses its hash and marker helpers. `packages/mcp-server/src/memory-reflect.ts` exports `REFLECT_WRITER`, `REFLECT_ACTION`, `REFLECT_INTERVAL_MS`, `REFLECT_SOURCE_KINDS`, `MAINTENANCE_MAX_ROWS`, `EntryReader`, `readStandingEntries`, `reflectWindow`, `Observation`, `consolidate`, `runReflectPass`, `MemoryReflectJob`, and `createMemoryReflectJob`. `packages/mcp-server/src/memory-retain.ts` exports `HINDSIGHT_NOT_CONFIGURED`, `RetainDeps`, `ForwardOutcome`, `emitRetainWarning`, `retainDocumentId`, `RETAIN_JOIN_KEYS`, `retainJoinKeys`, `forwardRetain`, and `replayRetain`. `packages/mcp-server/src/memory-scope.ts` exports registry/grant parsers, `memoryScopeFromEnv`, `canonicalMemoryScope`, `accessCovers`, `authorizeMemoryScope`, `isGovernedScope`, `memoryScopeRefusalPayload`, and `describeMemoryScope`. `packages/mcp-server/src/memory-search.ts` exports `MergedMemoryResults` and `mergeDerivedHits`. `packages/mcp-server/src/memory-space-registry.ts` exports `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`. `packages/mcp-server/src/memory-time-travel.ts` exports `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`. `packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `VERIFY_STATUSES`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `MemoryVerifyError`, and `verifyMemoryRecord`.

## Contracts

Receipt inserts require `event_hash` matching `/^[0-9a-f]{64}$/` in both store adapters, throwing `MemoryReceiptStoreError("invalid", ...)` before writing; Postgres uses `on conflict (bank, dedupe_key) do nothing` and the in-memory map only sets absent keys. Driver failures are converted to `invalid` for SQLSTATE class `22`/`23`, otherwise `unavailable`, keeping only a 5-character SQLSTATE. `recordAcceptedReceipt` never throws: it returns `off`, `skipped`, `already-recorded`, `recorded`, or `failed`, each store call raced against `deadlineMs ?? 2000`; compensation deletes only when the insert settled successfully and a re-read row has the same hash. `verifyReceipt` checks chain presence, then hash equality, then `anchor_period` equality, then Merkle inclusion, returning `chain-broken`, `hash-mismatch`, or `proof-invalid`; a null period passes after chain/hash checks. In `packages/mcp-server/src/memory-record.ts`, `superseded_by` starting `forgotten:` makes state `forgotten`, hides the successor, and makes `toCapsuleRecord` emit a tombstone without content; `supersessionChain` visits each id once, stops at forgotten markers, dangling ids, cycles, or 256 hops. `consolidate` in `packages/mcp-server/src/memory-reflect.ts` only accepts `decision`/`fact`, non-`substrate`, non-superseded, non-empty entries in `global`/`repo:`/`graph:` scopes inside the previous UTC day, caps 25 sources per scope, and derives `idempotency_key` from scope, day, sorted source ids, and text; `MemoryReflectJob` runs passes sequentially per tick, skips overlapping ticks, and logs per-pass failures redacted. `forwardRetain` forwards only accepted, verified entries; `forwardEntry` refuses guest, unsourced, expired, or redaction-finding cases, retries one `not-found` retain after forgetting and re-ensuring the bank, and enqueues transient failures only when a sink accepts them. Scope parsers return failure for any malformed registry/grant entry rather than dropping it; `authorizeMemoryScope` allows unregistered scopes as ungoverned, allows owners, otherwise requires a covering grant. Space-registry parsing skips malformed rows, returns empty for non-v1 versions, and its accessors require exactly one row matching derived bank/space values. `recallAsOf` rejects missing/invalid/future queries, returns `unavailable` above 500 candidates or on log-order faults, verifies every receipt at or before the instant, and assigns gapless `seq` only over caller-visible candidates. `verifyMemoryRecord` throws only `bad_id`/`not_found`; empty stored hashes, timeouts, reader errors, and malformed anchor evidence become `unverified` verdicts.

## Connections

These files depend on `bun` `SQL`, `@​substrate/ledger` Merkle proof verification, `./planes/hindsight.ts` bank/retain functions, `./memory-write.ts` `contentHash`, `./memory-policy.ts` scope/expiry/visibility helpers, `./repo-scope.ts` refusal digests, `./event.ts` canonical JSON and hashing, `./redact.ts`, `./memory-class.ts`, `./retain-outbox.ts`, `./recall-snapshot.ts` deadlines, `./anda/port.ts` spaces, and shared types from `./types.ts`.

## Review notes

Check that SQL and in-memory receipt ordering, first-write wins, hash validation, and error sanitisation stay identical; that deadline compensation cannot delete a concurrent or still-pending receipt; that v1/v2 hash preimages in `packages/mcp-server/src/memory-record.ts` stay aligned with the gate; that forgotten entries never export content; that reflect idempotency keys include every text-affecting input; that retain redaction covers text, context, and all metadata values and that transient/permanent classification is unchanged; that scope parsing remains all-or-nothing while space-registry access remains exactly-one-match and derived-value checked; and that `as_of` verification still covers the full receipt prefix before any item is returned.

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
