<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/51)","sourcesHash":"04928e1810a727d6187c74690e3c33297d434ae6bc18e4a2bc92b14c220c59d9","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/mesh/products.ts"]} -->
# packages/mcp-server/src (38/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs governed memory writes, historical recall, verification, bank-to-space access, scheduled Hindsight refreshes, and data-product ownership.

## Interface

- `packages/mcp-server/src/memory-space-registry.ts` exports `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`, `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`; `driftReportFromEnv` delegates to `driftReport` using `hindsightBankPrefixFromEnv`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `AsOfSupersession`, `AsOfCandidate`, `AsOfDeps`, `AsOfItem`, `AsOfRejectReason`, `AsOfRefusal`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`; `answerMemoryRecall` delegates present `as_of` requests to `recallAsOf`.
- `packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord`.
- `packages/mcp-server/src/memory-write.ts` exports `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash`, and `governMemoryWrite`; `governMemoryWrite` calls the internal `decide` function and `recordAcceptedReceipt`.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek`, and `MentalModelRefresh` with `start`, `stop`, and `flush`.
- `packages/mcp-server/src/mesh/products.ts` exports `AUTHORITIES`, `Authority`, `DataProduct`, `DATA_PRODUCTS`, `productOfSubject`, and `productOfView`.

## Contracts

- `parseSpaceRegistry` returns an empty v1 registry for non-object input, a missing `mappings` field, non-array `mappings`, or `version !== 1`; malformed rows are skipped individually, while duplicate rows are retained. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with values derived by `derivedSpaceFor` and `derivedBankFor`; `canAccessSpace` additionally requires exactly one valid `shared` row before granting `SHARED_SPACE`.
- `driftReport` reports mismatched, duplicate-surface, duplicate-bank, unmapped-surface, unmapped-bank, and unmapped-space lists, and sets `clean` only when all are empty.
- `recallAsOf` rejects missing queries, invalid or future instants, and disabled `as_of`; candidate counts above `ASOF_CANDIDATE_LIMIT`, log-order faults, port failures, and invalid supersession times produce `unavailable`. Visible items with unknown supersession produce `supersession-unknown`; `verifyLinks` produces `chain-broken` or `receipt-unverified` before an `answered` result is returned.
- `verifyMemoryRecord` throws `MemoryVerifyError` only for an invalid or unknown id in the shown code. Missing `entry_hash`, hash mismatch, missing or session-prefixed `source_event`, anchor timeout, anchor-reader failure, malformed anchor evidence, and each `AnchorStatus` map to distinct `VerifyStatus` values.
- `governMemoryWrite` runs shape checks, RBAC, quarantine, idempotency claiming, optional guard, admission, quota, conflict handling, insertion, and read-back in the order implemented by `decide`. Claim, insert, and outcome operations carry the claim `holder`; replay, orphan recovery, source filling, version conflicts, and receipt failure each have separate result paths.
- `MentalModelRefresh.start` schedules nothing when `models` is empty and returns `false`; otherwise it creates one interval and returns `true`. `run` reuses an in-flight pass promise.
- `productOfSubject` requires the `fabric.` prefix; `covers` treats entries ending in `.` or `_` as prefix families, and `ownerBy` selects the longest covering entry.

## Connections

- `packages/mcp-server/src/memory-space-registry.ts` imports from `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/types.ts`, and `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/memory-time-travel.ts` imports from `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-receipts-store.ts`, and `packages/mcp-server/src/recall-snapshot.ts`; all store access goes through `AsOfDeps`.
- `packages/mcp-server/src/memory-verify.ts` imports hashing and record helpers from `packages/mcp-server/src/memory-record.ts` and types from `packages/mcp-server/src/types.ts`; storage and anchor lookup go through `MemoryVerifyDeps`.
- `packages/mcp-server/src/memory-write.ts` imports from `packages/mcp-server/src/anda/write-admission.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/lesson-content.ts`, `packages/mcp-server/src/memory-classify.ts`, `packages/mcp-server/src/memory-receipts.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/write-guard.ts`, `packages/mcp-server/src/memory-quota.ts`, and `packages/mcp-server/src/types.ts`; persistence goes through `MemoryStore`.
- `packages/mcp-server/src/mental-model-refresh.ts` imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/mesh/products.ts` has no imports in the shown source.

## Review notes

- Check registry changes against duplicate handling, derived bank prefixes, unknown surfaces, and the separate validation of the `shared` row.
- Check time-travel changes for candidate visibility before supersession handling, verification over all receipts at or before the instant, gapless caller-visible sequencing, and candidate-limit behaviour.
- Check verification changes for verdict ordering: content hash before anchor lookup, forgotten-entry handling, proof-reference validation, and timeout or reader-failure mapping.
- Check write changes for stage order, v1/v2 digest compatibility, claim fencing at insert time, takeover and orphan recovery, `request_hash` divergence, and receipt-failure compensation.
- Check refresh changes for single-flight behaviour, empty-model scheduling, non-2xx and malformed-response mapping, and per-model ledger emission after failures.
- Check mesh changes for longest-match precedence, family suffixes, subject descendant matching, and exact matching where `descendant` is `null`.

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
