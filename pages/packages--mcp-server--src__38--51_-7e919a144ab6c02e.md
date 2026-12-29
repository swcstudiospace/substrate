<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/51)","sourcesHash":"4a6be68766c5f379cab8078c41acd5578fa4a6b8f94838c6eae6df09a30fa9cc","sourceSha":"b32fdc53b2ec56832fc8cfc4c26c0a9d0dbee1e6","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/mesh/products.ts"]} -->
# packages/mcp-server/src (38/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs governed memory writes, historical and anchored recall, bank-to-space access, mental-model refresh, and data-product ownership lookup.

## Interface

- In `packages/mcp-server/src/memory-space-registry.ts`: `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, `canAccessSpace`, and types `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`.
- In `packages/mcp-server/src/memory-time-travel.ts`: `answerMemoryRecall` returns `absent` without `as_of` and otherwise delegates to `recallAsOf`; exports `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `AsOfDeps`, `AsOfCandidate`, `AsOfItem`, and result types.
- In `packages/mcp-server/src/memory-verify.ts`: `verifyMemoryRecord(deps, id)`, `MemoryVerifyError`, `ANCHOR_STATUSES`, `VERIFY_STATUSES`, `DEFAULT_ANCHOR_TIMEOUT_MS`, and evidence/result types.
- In `packages/mcp-server/src/memory-write.ts`: `governMemoryWrite` wraps internal `decide`, plus `contentHash`, `MemoryStore`, `GovernanceDeps`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `HASH_TENANT`, `HASH_VERSION_MARKER`.
- In `packages/mcp-server/src/mental-model-refresh.ts`: class `MentalModelRefresh` with `start`, `stop`, `flush`, and `isoWeek`; constants `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`.
- In `packages/mcp-server/src/mesh/products.ts`: `DATA_PRODUCTS`, `AUTHORITIES`, `productOfSubject`, `productOfView`.

## Contracts

- `parseSpaceRegistry` returns `{version:1,mappings:[]}` for non-object input, missing `mappings`, non-array `mappings`, or `version !== 1`; malformed rows are skipped individually, non-string `bank` values are skipped rather than coerced to `null`, and duplicates are preserved. `derivedRegistry` deduplicates surfaces, skips `shared` in the loop, and appends the shared row only when mappings exist or `shared` was requested.
- `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with derived bank/space; `canAccessSpace` also requires exactly one valid shared row before granting `SHARED_SPACE`.
- `driftReport` reports first mismatching row per surface, extra registry surfaces as mismatches, duplicates separately, and sets `clean` only when all six lists are empty; duplicate banks are excluded from `mappedBanks`.
- `recallAsOf` rejects empty query, invalid instant, and future instant; returns `unavailable` on port timeout/throw, log-order faults, invalid candidate supersession time, or more than `ASOF_CANDIDATE_LIMIT` candidates; refuses `supersession-unknown`, `chain-broken`, or `receipt-unverified` before answering; `seq` is assigned only over caller-visible receipts.
- `verifyMemoryRecord` throws `MemoryVerifyError` only for bad or unknown `id`; empty `entry_hash` returns `unverified`, hash mismatch returns before anchor lookup, missing or `session:` `source_event` returns `unanchored`, and timeout, throw, or malformed anchor evidence returns `unverified`; anchored without `proof_ref` is remapped to `unverified`.
- `governMemoryWrite` sequences shape checks, RBAC, classification, idempotency claim, optional guard/admission/quota, conflict handling, insert, and read-back; text is redacted then capped at 4000; claims carry `holder` fencing to `finishWrite`, `releaseWrite`, `restoreWrite`, and `insertEntry`; `mayHaveWritten` gates claim release on throw; receipt failure converts accepted output to `denied` and attempts `deleteEntry` compensation.
- `MentalModelRefresh.start` schedules nothing for empty `models`, `run` is single-flight via `this.pass`, per-model failures continue the loop, and `record` swallows `emit` errors.

## Connections

- Registry: `SHARED_SPACE`, `spaceForSurface` from `packages/mcp-server/src/anda/port.ts`; `SURFACES` from `packages/mcp-server/src/types.ts`; `bankForSurface`, `hindsightBankPrefixFromEnv`, `HindsightConfig` from `packages/mcp-server/src/planes/hindsight.ts`.
- Time-travel: `redact`, `visibleToCaller`, `UNTRUSTED_MEMORY_NOTICE`, `LoggedReceipt`, `withDeadline`, `SYSTEM_TIMERS`.
- Verify: hashing and record helpers from `packages/mcp-server/src/memory-record.ts`.
- Write: admission, classification, policy, receipts, quota, guard, lesson, event hashing, and redaction modules named in its imports; all persistence goes through injected `MemoryStore`.
- Refresh: `send` and `FetchLike` from `packages/mcp-server/src/planes/hindsight.ts`, injected `emit`, `fetchImpl`, timers, and clock.
- Products: no imports; lookup is over the in-file `DATA_PRODUCTS` table.

## Review notes

- Check any change to exactly-one matching, derived equality, shared-row validation, duplicate handling, or string validation in the registry, since accessors and drift share those predicates.
- Check time-travel changes against ordering, caller-visibility filtering before `seq` assignment, verification over all receipts at or before the instant, and the candidate-limit branch.
- Check verify changes for ordering of hash before anchor, early returns that skip anchor lookup, and sanitisation limits in `oneLine` and `parseEvidence`.
- Check write changes for claim fencing, takeover and orphan recovery, hash-version dual digests, `sourceFill` conditions, and which branches release versus retain the claim.
- Check refresh changes for empty-model scheduling, single-flight reset in `finally`, `operation_id` acceptance, and fixed failure-reason vocabulary.
- Check product changes for family suffixes `.`/`_`, longest-match selection, and the `fabric.` prefix requirement in `productOfSubject`.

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
