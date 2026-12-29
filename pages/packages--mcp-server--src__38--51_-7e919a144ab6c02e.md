<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/51)","sourcesHash":"b1f5b3aa048a72178778c49272283e628c4c1a125d2715d95ab77d7101b25e9d","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/memory-space-registry.ts","packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts"]} -->
# packages/mcp-server/src (38/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs memory writes, historical recall, record verification, bank-to-space access control, and scheduled mental-model refresh.

## Interface

`packages/mcp-server/src/memory-space-registry.ts` exports `SpaceMapping`, `SpaceRegistry`, `SpaceDrift`, `parseSpaceRegistry`, `derivedRegistry`, `driftReport`, `driftReportFromEnv`, `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace`. No external call sites are shown; `driftReportFromEnv` supplies the bank prefix from the environment before delegating to `driftReport`.

`packages/mcp-server/src/memory-time-travel.ts` exports `AsOfSupersession`, `AsOfCandidate`, `AsOfDeps`, `AsOfItem`, `AsOfRejectReason`, `AsOfRefusal`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, `ISO_INSTANT`, `answerMemoryRecall`, and `recallAsOf`. `answerMemoryRecall` delegates present, enabled `as_of` requests to `recallAsOf`; all storage and clock access arrives through `AsOfDeps`.

`packages/mcp-server/src/memory-verify.ts` exports `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord`, using injected entry and anchor readers.

`packages/mcp-server/src/memory-write.ts` exports `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash`, and `governMemoryWrite`. `governMemoryWrite` stamps writer and optional truncation/admission data onto the internal `decide` result, then records any accepted receipt.

`packages/mcp-server/src/mental-model-refresh.ts` exports `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek`, and `MentalModelRefresh` with `start`, `stop`, and `flush`.

## Contracts

`packages/mcp-server/src/memory-space-registry.ts` returns an empty registry for non-object input, unsupported versions, or non-array `mappings`; malformed rows are skipped individually while duplicates are retained for drift reporting. `spaceForBank`, `bankForMappedSurface`, and `canAccessSpace` require exactly one matching row and equality with names derived from the surface, bank prefix, and shared-space constant. `canAccessSpace` also requires exactly one valid shared row before granting shared access. `driftReport.clean` is true only when mismatch, duplicate, and unmapped lists are all empty; banks claimed by multiple rows are excluded from mapped banks.

`packages/mcp-server/src/memory-time-travel.ts` returns `absent` without `as_of`, rejects disabled, malformed, future, or query-less requests, and returns `unavailable` for more than 500 candidates, invalid log order, or port timeout/failure. Sequence numbers are assigned only over receipts whose entries are caller-visible candidates. Verification covers every receipt at or before the instant: missing ledger linkage yields `chain-broken`, hash or digest mismatch yields `receipt-unverified`, and a visible candidate with unknown supersession yields `supersession-unknown`. Forgotten candidates are excluded; superseded candidates are excluded when supersession time is at or before the instant.

`packages/mcp-server/src/memory-verify.ts` throws `MemoryVerifyError` only for malformed or unknown ids. Missing stored hashes return `unverified`; forgotten entries with empty text skip content rehashing; content mismatch returns `hash-mismatch` before anchor lookup. Missing or `session:` source events return `unanchored`; anchor timeout, exception, malformed evidence, or anchored status without `proof_ref` returns `unverified`.

`packages/mcp-server/src/memory-write.ts` runs shape checks, RBAC, classification/quarantine, idempotency claiming, optional guard/admission, conflict resolution, insert, and read-back in that order. Claim operations carry a holder token, takeover recovery checks any reserved entry before inserting, and mismatched recovered content restores the prior claim before returning `idempotency.reused`. Guard, admission, and quota refusals release the claim; insert-attempt failures retain it. Replay distinguishes request identity through `requestHash`, separately from `contentHash`. Accepted writes whose receipt recording fails are returned `denied`, with deletion attempted when `deleteEntry` exists.

`packages/mcp-server/src/mental-model-refresh.ts` schedules nothing without models, does not run at `start`, allows only one pass at a time, requires a 2xx response with non-empty `operation_id`, isolates per-model failures, and ignores ledger-emission failures.

## Connections

`packages/mcp-server/src/memory-space-registry.ts` depends on `./anda/port.ts`, `./types.ts`, and `./planes/hindsight.ts`. `packages/mcp-server/src/memory-time-travel.ts` depends on redaction, caller visibility, recall types, receipt types, and deadline timers. `packages/mcp-server/src/memory-verify.ts` depends on record hashing/conversion helpers and `MemoryEntry`. `packages/mcp-server/src/memory-write.ts` depends on admission, canonical hashing, lesson checks, classification, receipts, policy, redaction, write guard, quota, and shared types. `packages/mcp-server/src/mental-model-refresh.ts` depends on config types, timer types, Hindsight transport, and ledger event types.

## Review notes

Check registry changes against duplicate handling, unknown surfaces, bank-prefix changes, and the shared row. Check time-travel changes for verification scope, log ordering, caller-visible sequencing, supersession branches, and candidate-limit behaviour; `noRead` and `hiddenWithTime` are populated in the shown code but not subsequently read. Check verify changes for verdict ordering and bounded, sanitized reader output. Check write changes for claim fencing at insert time, v1/v2 digest compatibility, replay identity, receipt compensation, and hash-preimage changes. Check refresh changes for cadence, single-flight state, response acceptance, and failure isolation.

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
