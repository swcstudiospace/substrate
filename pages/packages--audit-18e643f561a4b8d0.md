<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"e4eb33398a32daf11582090efe5f314fb105cb48cafadabeb45d3b300e233844","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides a hash-chained, append-only record of tool calls, their allow/deny decisions, and whether recording failure blocks the call.

## Interface

`packages/audit/src/index.ts` re-exports the public surface from three files and defines no logic itself.

`packages/audit/src/record.ts` exports record construction and verification: `buildRecord`, `sealRecord`, `recordHash`, `argDigest`, `sanitizeField`, `canonicalJson`, `sha256Hex`, `isAuditRecord`, `verifyAuditChain`, `ChainWalker`, `StatsAccumulator`, `auditStats`, constants `MAX_IDENTIFIER`, `MAX_TOOL_NAME`, `MAX_ARG_KEYS`, `MAX_ARG_KEY`, `MAX_RECORD_BYTES`, `NO_POSITION`, and types `AuditRecord`, `AuditRecordInput`, `AuditDecision`, `AuditMode`, `AuditTransport`, `AuditStats`, `ChainVerdict`, `VerifyChainOptions`.

`packages/audit/src/log.ts` exports the file sink `AuditLog` with `open`, `append`, `recent`, `readAll`, `scan`, `verify`, `report`, and `verifiedView`, plus `AuditUnavailableError`, segment helpers `segmentPath`, `parseSegmentName`, `orderSegments`, `listAuditSegments`, `walkAuditFiles`, `verifyAuditSegments`, `rolloverBytesFromEnv`, `MAX_WALK_ATTEMPTS`, and types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`.

`packages/audit/src/policy.ts` exports `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`. `packages/audit/src/test-support.ts` exports `defined`, which throws when a value is `null` or `undefined`.

Within the shown code, `AuditLog` calls `buildRecord`, `ChainWalker`, and `StatsAccumulator`; `walkAuditFiles` is called by both `AuditLog.scan` and `verifyAuditSegments`; `verifiedView` calls `scan`. No callers outside this module are shown.

## Contracts

Records are sealed by `recordHash`: SHA-256 over `canonicalJson` of every field except `hash`, including `prev`. `canonicalJson` sorts object keys recursively, drops `undefined` values, and preserves array order.

`buildRecord` redacts then truncates `surface`, `tool`, `reason`, `graph_id`, `node_id`, `session_id`, and `actor` via `sanitizeField`; empty results become `null`, with `surface` and `tool` falling back to `"unknown"` and `"unnamed"`. `argDigest` stores sorted, deduplicated, truncated argument key names and a digest of the arguments as submitted; argument values are not stored in the record.

`isAuditRecord` requires a string `hash`, integer `seq`, `prev` as string or `null`, and `graph_id` as string, `null`, or `undefined`. `ChainWalker` counts every pushed value, records only the first failure, and reports shape failures at `NO_POSITION`, hash mismatches, genesis failures when the first record is not `seq` 1 with `prev: null`, `prev` mismatches, and `seq` jumps.

`AuditLog.append` builds the record at `chainSeq + 1` with `prev` set to the current tip, and advances `chainSeq`, `chainTip`, and the retained buffer only in `commit`, after a successful write or for a memory-only chain. On write failure it returns `written: false` for fail-open inputs and throws `AuditUnavailableError` for inputs whose `mode` is `"fail-closed"`. When `open` cannot establish the position because the file holds bytes but no readable record and no usable checkpoint, `refuseWrites` is set and the same split applies. A checkpoint that is ahead of the recovered record, or whose hash differs from the record at its `seq`, sets `lostHistory` to `missing` or `rewritten` and resumes from the checkpoint position; `judgeVerdict` then forces `ok: false` at `NO_POSITION` regardless of the walk, and any unparseable line also forces `ok: false` when the chain itself is sound.

`auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS`; every other name, listed or not, returns `"fail-closed"`. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, and `granted` otherwise.

Retention and collection are bounded: `retained` is trimmed to `maxRetained`, `scan` keeps only the most recent `maxCollected` matches, and `StatsAccumulator` collapses breakdown keys past its cap into `_overflow` while totals remain exact.

## Connections

`packages/audit/src/log.ts` depends on `node:fs` synchronous file operations and `node:path`, imports record helpers from `packages/audit/src/record.ts`, and reads file lines through `Bun.file(path).stream()`. `packages/audit/src/record.ts` hashes through `Bun.CryptoHasher`. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`.

`AuditLog` takes injected dependencies through `AuditLogOptions`: a `redact` function defaulting to identity, a `now` clock defaulting to `new Date()`, and a path that may be `null` for a memory-only chain. Rollover size comes from `AuditLogOptions.rolloverBytes` or, when undefined, from `SUBSTRATE_AUDIT_ROLLOVER_BYTES` via `rolloverBytesFromEnv`, which returns `null` for unset, zero, or non-positive-integer values.

## Review notes

Check any change to field caps or `MAX_RECORD_BYTES` against the recovery window in `AuditLog`: `tailBytes` is forced to at least `MAX_RECORD_BYTES + 1024` and `maxScanBytes` to at least `tailBytes`, and recovery depends on the last record fitting that scan.

Check changes to `open`, `writeCheckpoint`, `readCheckpointFile`, or the anchor check in `scan` together, since `missing` and `rewritten` detection spans all four. Check rollover changes against `segmentPath`, `parseSegmentName`, `orderSegments`, and `walkAuditFiles`, including the retry limit `MAX_WALK_ATTEMPTS` and the rule that a file holding no committed record is not rolled. Check additions to either tool set in `packages/audit/src/policy.ts` against `auditMode`'s default, and check `ChainWalker` changes in both entry points, `verifyAuditChain` and streaming `scan`.

<!-- openwiki:generated -->

## Used by

- `scripts/audit-custody.ts`
- `scripts/audit-verify.ts`
- `scripts/desktop-smoke.ts`

## Files

- `packages/audit/src/index.ts`
- `packages/audit/src/log.ts`
- `packages/audit/src/policy.ts`
- `packages/audit/src/record.ts`
- `packages/audit/src/test-support.ts`
