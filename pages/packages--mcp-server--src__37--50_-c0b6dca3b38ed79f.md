<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/50)","sourcesHash":"b1f5b3aa048a72178778c49272283e628c4c1a125d2715d95ab77d7101b25e9d","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts"]} -->
# packages/mcp-server/src (37/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory writes, verification, historical recall, bank-to-space access control, and scheduled mental-model refresh.

Interface

- `packages/mcp-server/src/memory-space-registry.ts` exports `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`, `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`; `driftReportFromEnv` derives the bank prefix from an environment map or `process.env`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `AsOfSupersession`, `AsOfCandidate`, `AsOfDeps`, `AsOfItem`, `AsOfRejectReason`, `AsOfRefusal`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`, all driven through injected ports in `AsOfDeps`.
- `packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord`.
- `packages/mcp-server/src/memory-write.ts` exports `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash`, and `governMemoryWrite`; callers provide a `MemoryStore` implementation through `GovernanceDeps`.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek`, and `MentalModelRefresh` with `start()`, `stop()`, and `flush()`.

Contracts

- In `packages/mcp-server/src/memory-space-registry.ts`, `parseSpaceRegistry` returns `{version:1,mappings:[]}` for non-object input, missing `mappings`, non-array `mappings`, or `version !== 1`, and skips individual rows lacking `surface`/`space`/`bank`, with empty, whitespace, or control-containing strings, or a non-null non-string `bank`; duplicates are retained. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with `derivedSpaceFor`/`derivedBankFor`, which return `null` for surfaces outside `SURFACES` plus `shared`. `canAccessSpace` grants only the derived own space, plus `SHARED_SPACE` only when exactly one `shared` row has `bank:null` and `space:SHARED_SPACE`. `derivedRegistry` deduplicates surfaces, skips `spaceForSurface(surface)===null`, and appends the shared row only if a mapping exists or `shared` was requested. `driftReport` sets `clean` only when `mismatched`, `duplicateSurfaces`, `duplicateBanks`, `unmappedSurfaces`, `unmappedBanks`, and `unmappedSpaces` are all empty; banks counted more than once are excluded from `mappedBanks`.
- In `packages/mcp-server/src/memory-time-travel.ts`, `answerMemoryRecall` returns `absent` when `as_of` is `undefined`, `rejected:as-of-disabled` without reading ports when `enabled` is false, and `rejected:as-of-invalid` for a non-string. `recallAsOf` rejects empty queries, non-`ISO_INSTANT` or unparseable instants, and instants after `deps.now()`; returns `unavailable` when candidates exceed `ASOF_CANDIDATE_LIMIT`, when the receipt log is out of `(recorded_at,bank,dedupe_key)` order or has unparseable times, or when a port times out or throws with the redacted message truncated to 200 characters. Visibility filters receipts to `recorded_at <​= asOf`, requires the entry to appear in `visibleCandidates` after `visibleToCaller`, excludes candidates with `supersession.state==="forgotten"`, excludes items whose parsed successor time is `<​= asOf`, and numbers remaining receipts gaplessly starting at 1. Any visible receipt whose entry is in `unknownSupersession` refuses the whole result as `supersession-unknown`; `verifyLinks` refuses `chain-broken` for null `entry_id`/`entry_hash` or a null digest and `receipt-unverified` for `entry_hash !== event_hash` or a false digest, checked over every receipt at or before the instant.
- In `packages/mcp-server/src/memory-verify.ts`, `verifyMemoryRecord` throws `MemoryVerifyError` with `bad_id` for a non-string, empty, or over-200-character id and `not_found` when `getEntry` returns null. An empty `entry_hash` returns `unverified` with `content_checked:false` and `anchor:null`; a hash mismatch returns `hash-mismatch` before any anchor lookup; a forgotten entry with empty text skips recomputation. A null `source_event` or one starting `session:` returns `unanchored`; anchor timeout, thrown errors, non-object evidence, unknown status, or an invalid `proof_ref` return `unverified`; `anchored` without `proof_ref` also returns `unverified`, otherwise `verified`, `pending`, `unanchored`, or `anchor-mismatch` follow the evidence status.
- In `packages/mcp-server/src/memory-write.ts`, `governMemoryWrite` runs shape checks, grant lookup, quarantine, idempotency claim, optional guard/admission/quota, conflict planning, `insertEntry`, `finishWrite`, and read-back in that order; text is redacted before truncation to `MAX_MEMORY_TEXT`. Claim, insert, and finish operations carry the claim `holder`; after the insert is attempted the claim is released only when the store reports a rolled-back refusal, not on thrown errors. A non-`claimed` result goes through `replay`, which returns `accepted` only for matching request/content hashes, with a narrow source-fill exception, and otherwise `idempotency.reused` or `write.in-flight`. If `recordAcceptedReceipt` returns `failed`, the result is rewritten to `denied:receipt.failed`, optionally deleting the newly inserted entry.
- In `packages/mcp-server/src/mental-model-refresh.ts`, `start()` schedules nothing when `models` is empty, is idempotent, and first fires after `REFRESH_INTERVAL_MS`; `run()` reuses an in-flight pass instead of starting another. Each model is refreshed independently, a non-2xx or body without a non-empty string `operation_id` yields `failed`, and `record` swallows `emit` errors.

Connections

- `packages/mcp-server/src/memory-space-registry.ts` depends on `SHARED_SPACE` and `spaceForSurface` from `./anda/port.ts`, `SURFACES` from `./types.ts`, and `bankForSurface`, `hindsightBankPrefixFromEnv`, and `HindsightConfig` from `./planes/hindsight.ts`.
- `packages/mcp-server/src/memory-time-travel.ts` depends on `redact`, `visibleToCaller`, `UNTRUSTED_MEMORY_NOTICE`, `LoggedReceipt`, and `withDeadline`/`SYSTEM_TIMERS` from sibling modules.
- `packages/mcp-server/src/memory-verify.ts` depends on `entryHashFor`, `isForgottenMarker`, `matchEntryHash`, `contentOf`, and `toNexusRecord` from `./memory-record.ts`.
- `packages/mcp-server/src/memory-write.ts` depends on write admission, classification, policy, receipts, quota, write-guard, lesson-content, redaction, and event hashing modules, plus `randomUUID` from `node:crypto`.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on `MentalModelRef`, `TimerApi`, `send`/`FetchLike`/`HindsightConfig`, and `EventInput`.

Review notes

- Check any change to exactly-one matching, derived-name equality, or shared-row validation in `packages/mcp-server/src/memory-space-registry.ts`, and to duplicate handling in `driftReport`, since accessors and drift use different treatments of duplicates.
- Check changes to candidate visibility, receipt ordering, `ASOF_CANDIDATE_LIMIT`, and the all-receipts scope of `verifyLinks` in `packages/mcp-server/src/memory-time-travel.ts`, since `as_of_seq` and `chain_head` are computed only from caller-visible candidates.
- Check v1/v2 hash selection, request-hash divergence, claim takeover/restore, and receipt-failure compensation in `packages/mcp-server/src/memory-write.ts`, and the early-return order in `packages/mcp-server/src/memory-verify.ts`.
- Check timer setup, single-flight state, status-to-reason mapping, and `operation_id` acceptance in `packages/mcp-server/src/mental-model-refresh.ts`.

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
