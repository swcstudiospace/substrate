<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/51)","sourcesHash":"11ad79c793f02e6fff46300d360b89726a8a5f505adf04fcd62d4f18cf5c5840","sourceSha":"132f81c6b5033d0cbfadae5b6f767ea890d3d96a","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/mesh/products.ts"]} -->
# packages/mcp-server/src (38/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs memory writes, historical and verified recall, bank-to-space access mapping, weekly mental-model refresh, and data-mesh ownership.

Interface

- `packages/mcp-server/src/memory-space-registry.ts` exports `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`, `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`; `driftReportFromEnv` calls `driftReport`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `AsOfSupersession`, `AsOfCandidate`, `AsOfDeps`, `AsOfItem`, `AsOfRejectReason`, `AsOfRefusal`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`; `answerMemoryRecall` calls `recallAsOf` only when `as_of` is present and enabled.
- `packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord`.
- `packages/mcp-server/src/memory-write.ts` exports `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash`, and `governMemoryWrite`; `governMemoryWrite` wraps the internal `decide` function.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek`, and `MentalModelRefresh` with `start`, `stop`, and `flush`.
- `packages/mcp-server/src/mesh/products.ts` exports `AUTHORITIES`, `Authority`, `DataProduct`, `DATA_PRODUCTS`, `productOfSubject`, and `productOfView`.
- No external call sites are shown in the given sources.

Contracts

- In `packages/mcp-server/src/memory-space-registry.ts`, unsupported registry versions and non-object input parse to an empty registry, malformed rows are skipped individually, and duplicate or non-derived bank/space rows do not grant access through `spaceForBank`, `bankForMappedSurface`, or `canAccessSpace`; `canAccessSpace` also requires exactly one validated shared row for shared-space access.
- In `packages/mcp-server/src/memory-time-travel.ts`, absent `as_of` returns `absent`, disabled or invalid/future values return `rejected`, more than `ASOF_CANDIDATE_LIMIT` candidates or port timeouts return `unavailable`, and verification failures return `refused` before any answered items; `seq` is assigned only over caller-visible receipts.
- In `packages/mcp-server/src/memory-verify.ts`, `verifyMemoryRecord` throws `MemoryVerifyError` only for malformed or unknown ids; content-hash checks precede anchor checks, missing hash returns `unverified`, hash mismatch returns `hash-mismatch` without an anchor lookup, and malformed, timed-out, or throwing anchor evidence maps to verdicts rather than exceptions.
- In `packages/mcp-server/src/memory-write.ts`, `governMemoryWrite` stamps `writer` on every result, claims an idempotency key before insert, fences later store operations with the claim holder, keeps the claim after an insert attempt may have written, verifies persistence by read-back and digest comparison, and converts receipt-recording failure into `denied` with attempted compensation through `deleteEntry` when available.
- In `packages/mcp-server/src/mental-model-refresh.ts`, `start` schedules nothing when no models are configured, `run` is single-flight, per-model failures produce `failed` outcomes without stopping later models, and `flush` never rejects.
- In `packages/mcp-server/src/mesh/products.ts`, entries ending in `.` or `_` match by prefix, other entries match exactly or by subject descendant, the longest matching entry wins, and subjects require the `fabric.` prefix.

Connections

- `packages/mcp-server/src/memory-space-registry.ts` depends on `SHARED_SPACE` and `spaceForSurface` from `./anda/port.ts`, `SURFACES` from `./types.ts`, and bank derivation helpers from `./planes/hindsight.ts`.
- `packages/mcp-server/src/memory-time-travel.ts` depends on `redact`, `visibleToCaller`, `UNTRUSTED_MEMORY_NOTICE`, `LoggedReceipt`, and deadline timers from sibling modules.
- `packages/mcp-server/src/memory-verify.ts` depends on hash and record-conversion helpers from `./memory-record.ts` and `MemoryEntry` from `./types.ts`.
- `packages/mcp-server/src/memory-write.ts` depends on admission, classification, policy, receipts, redaction, guard, quota, lesson, and event-hashing modules.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on `MentalModelRef`, `TimerApi`, Hindsight `send`, and ledger event types.
- `packages/mcp-server/src/mesh/products.ts` reads no store and imports no runtime dependency shown.

Review notes

- Check changes to derived bank/space names, surface lists, duplicate handling, and shared-row validation together, since access and drift use the same derived equality.
- Check hash-version changes in `packages/mcp-server/src/memory-write.ts` against stored v1/v2 digests, derived keys, parked quarantine/review lookups, and replay comparisons.
- Check any change to claim takeover, `tookOverFrom`, `restoreWrite`, or `mayHaveWritten` handling for duplicate-insert and lost-claim paths.
- Check time-travel changes for verification over all receipts at or before the instant, not only returned items, and for candidate-limit and deadline behaviour.
- Check verify changes for ordering: malformed ids still throw, while record and anchor failures remain verdicts with bounded reasons.
- Check registry changes in `packages/mcp-server/src/mesh/products.ts` for longest-match and family-prefix effects on both subjects and views.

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
