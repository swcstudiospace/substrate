<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/51)","sourcesHash":"a9ed7ef628291d9ae80b8a33950d5dfa10a4d4e8ec065921563f32f81961f102","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/mesh/products.ts"]} -->
# packages/mcp-server/src (38/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs memory writes, scoped access, historical recall and verification, alongside scheduled mental-model refresh and data-product ownership.

## Interface

- `packages/mcp-server/src/memory-space-registry.ts` exports `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`, `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, `readSpaceRegistry`, `spaceRegistry`, `MemorySpaceDescription`, `MemorySpaceReport`, `describeMemorySpaces`, and `describeMemorySpacesFromEnv`. Internal helpers include `derivedSpaceFor` and `derivedBankFor`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `AsOfSupersession`, `AsOfCandidate`, `AsOfDeps`, `AsOfItem`, `AsOfRejectReason`, `AsOfRefusal`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`. No external caller is shown in the provided source.
- `packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord`.
- `packages/mcp-server/src/memory-write.ts` exports `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash`, and `governMemoryWrite`; `decide`, `replay`, and `reused` are internal.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek`, and `MentalModelRefresh`.
- `packages/mcp-server/src/mesh/products.ts` exports `AUTHORITIES`, `Authority`, `DataProduct`, `DATA_PRODUCTS`, `productOfSubject`, and `productOfView`.

## Contracts

- `parseSpaceRegistry` returns an empty registry for a non-object, an array, a missing `mappings` field, a non-array `mappings`, or a present `version` other than `1`. Malformed rows are skipped individually; duplicate rows are retained. `stringOrNull` rejects empty strings and strings containing whitespace or control characters.
- `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with the derived bank and space. Unknown surfaces derive `null` for both values. `canAccessSpace` additionally requires exactly one `shared` row with `bank: null` and `space: SHARED_SPACE` before granting shared-space access.
- `driftReport` reports mismatches, duplicate surfaces, duplicate banks, unmapped surfaces, and unmapped observed banks and spaces. Banks claimed by multiple rows are excluded from the mapped-bank set. `clean` is true only when every reported list is empty.
- `readSpaceRegistry` returns `null` when reading or JSON parsing throws; `spaceRegistry` caches its first result, including `null`, for the process.
- In `memory-time-travel.ts`, an absent `as_of` returns `{state:"absent"}`. A present `as_of` returns `rejected` when disabled, non-string, not matching `ISO_INSTANT`, unparseable, in the future, or accompanied by an empty query. More than 500 candidates, an out-of-order or invalid receipt log, and port failures return `unavailable`. Verification runs over receipts at or before the instant and returns `chain-broken`, `receipt-unverified`, or `supersession-unknown` before an `answered` result. Item text passes through `redact`; `seq` is assigned only over receipts proved caller-visible.
- `verifyMemoryRecord` throws `MemoryVerifyError` only for an invalid id or a missing entry. A missing `entry_hash` returns `unverified`; a non-matching recomputed hash returns `hash-mismatch` without calling the anchor reader. Anchor timeouts, reader throws, and malformed evidence return `unverified`. An `anchored` status without a proof reference also returns `unverified`.
- `governMemoryWrite` validates writer, scope, kind, and TTL before RBAC, quarantine, claiming, guard/admission checks, conflict resolution, insertion, and read-back. Insert results `standing-moved`, `claim-lost`, and `standing-exists` return `conflict`. After an accepted result, a failed receipt returns `denied` with `receipt.failed` and attempts `store.deleteEntry` when available.
- `MentalModelRefresh.start` schedules nothing when `models` is empty and returns `false`; repeated `start` calls keep the existing timer. `run` reuses an in-flight pass. Refresh and emit failures are converted into per-model outcomes or ignored inside `record`.
- In `mesh/products.ts`, `covers` treats entries ending in `.` or `_` as prefixes. `ownerBy` selects the longest covering entry. `productOfSubject` returns `null` unless the subject starts with `fabric.`.

## Connections

- `memory-space-registry.ts` imports `node:fs`, `SHARED_SPACE` and `spaceForSurface` from `packages/mcp-server/src/anda/port.ts`, `SURFACES` from `packages/mcp-server/src/types.ts`, and bank helpers from `packages/mcp-server/src/planes/hindsight.ts`.
- `memory-time-travel.ts` depends on `redact`, `visibleToCaller`, `UNTRUSTED_MEMORY_NOTICE`, `LoggedReceipt`, and `withDeadline` through injected `AsOfDeps` ports.
- `memory-verify.ts` depends on hash and record helpers from `packages/mcp-server/src/memory-record.ts` and on injected `getEntry` and `anchorEvidence` readers.
- `memory-write.ts` depends on write admission, classification, policy, receipts, write-guard, quota, redaction, event hashing, and lesson-content modules; persistence is through the injected `MemoryStore`.
- `mental-model-refresh.ts` depends on `send` from `packages/mcp-server/src/planes/hindsight.ts` and injected fetch, emit, clock, and timer functions.
- `mesh/products.ts` reads no store and imports no runtime dependency shown in the provided source.

## Review notes

- Check that any new surface, bank prefix, or space derivation updates `derivedRegistry`, `driftReport`, and the exactly-one-match accessors together.
- Preserve the distinction between an unreadable registry (`null`) and a parsed empty registry in `memory-space-registry.ts`.
- For `memory-time-travel.ts`, verify changes against disabled, invalid, future, truncated, out-of-order, invisible-successor, and unknown-supersession cases, plus receipt verification over non-matching receipts.
- For `memory-verify.ts`, check that reader output remains validated by `parseEvidence` and that content hashes are checked before anchor evidence.
- For `memory-write.ts`, review claim fencing by `holder`, takeover and orphan handling, claim release only before `mayHaveWritten`, and receipt-failure compensation.
- For `mental-model-refresh.ts`, check the seven-day interval, single-flight behaviour, fixed failure vocabulary, and that one model’s failure does not stop later models.
- For `mesh/products.ts`, check longest-match and family-prefix behaviour when adding subjects or views to `DATA_PRODUCTS`.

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

- `packages/mcp-server/src/memory-space-registry.ts`
- `packages/mcp-server/src/memory-time-travel.ts`
- `packages/mcp-server/src/memory-verify.ts`
- `packages/mcp-server/src/memory-write.ts`
- `packages/mcp-server/src/mental-model-refresh.ts`
- `packages/mcp-server/src/mesh/products.ts`
