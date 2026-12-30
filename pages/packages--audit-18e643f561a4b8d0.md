<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"7f34c64d1cc28daf6f56863706dbcd75c14da6426ddbc3707932cd197fe85de1","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package implements a hash-chained, append-only audit trail for tool calls, including record construction, file storage, chain verification, and fail-open/fail-closed policy decisions.

## Interface

`packages/audit/src/index.ts` re-exports the public surface from three modules and does not itself define behaviour.

From `packages/audit/src/record.ts`: types `AuditDecision`, `AuditMode`, `AuditRecord`, `AuditRecordInput`, `AuditStats`, `AuditTransport`, `ChainVerdict`, `KnownBreak`, and `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_IDENTIFIER`, `MAX_RECORD_BYTES`, `MAX_TOOL_NAME`, and `NO_POSITION`; classes `ChainWalker` and `StatsAccumulator`; and functions `argDigest`, `auditStats`, `buildRecord`, `canonicalJson`, `isAuditRecord`, `recordHash`, `sanitizeField`, `sealRecord`, `sha256Hex`, and `verifyAuditChain`.

From `packages/audit/src/log.ts`: types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, and `MissingHistory`; class `AuditLog` with `open`, `append`, `recent`, `readAll`, `scan`, `verify`, `report`, and `verifiedView`; error class `AuditUnavailableError`; constant `KNOWN_BREAKS_PATH` and `MAX_WALK_ATTEMPTS`; and functions `knownBreakPass`, `listAuditSegments`, `loadKnownBreaks`, `orderSegments`, `parseSegmentName`, `readCheckpointFile`, `rolloverBytesFromEnv`, `segmentPath`, `verifyAuditSegments`, and `walkAuditFiles`.

From `packages/audit/src/policy.ts`: sets `FAIL_CLOSED_TOOLS` and `FAIL_OPEN_TOOLS`, types `ClaimDecision` and `ClaimVerdict`, and functions `auditMode` and `decideClaim`.

`packages/audit/src/test-support.ts` exports only `defined`, which returns a non-null value or throws.

## Contracts

`canonicalJson` in `packages/audit/src/record.ts` sorts object keys recursively, preserves array order, and omits `undefined` values. `recordHash` hashes every field except `hash`, including `prev`; `ChainWalker` and `verifyAuditChain` reject records failing shape, hash, genesis, `prev`, or `seq` checks, keep only the first break, and continue counting later records.

`buildRecord` passes caller-supplied fields through `sanitizeField` with the injected redactor and length caps; `argDigest` stores sorted, capped argument key names and a digest of the arguments as submitted, not the argument values. `StatsAccumulator` keeps exact totals while collapsing tool and surface breakdowns into an overflow bucket past its key cap.

`AuditLog` in `packages/audit/src/log.ts` advances `seq` and the chain tip only through `commit` after a successful write. For file-backed logs it takes a single-writer lock, reads a checkpoint anchor at `open`, and records `MissingHistory` as `missing` or `rewritten` when the file disagrees with that checkpoint; `judgeVerdict` then fails verification regardless of the surviving records, and any unparseable line also fails an otherwise sound chain. When the position cannot be trusted it sets `refuseWrites`: `append` throws `AuditUnavailableError` for `fail-closed` input and returns `written: false` otherwise. With `path: null` the chain is memory-only and appends always report `written: true`.

Rollover renames the active file via `segmentPath` only when it holds a committed record and the target name does not already exist; a failed rename leaves the active file in place. `parseSegmentName` accepts only strict `<​base>.<​firstSeq>-<​lastSeq>.jsonl` names with `firstSeq <​= lastSeq`. `walkAuditFiles` restarts a pass up to `MAX_WALK_ATTEMPTS` times when the segment set or active-file continuity changes underneath it.

In `packages/audit/src/policy.ts`, `auditMode` returns `fail-open` only for names in `FAIL_OPEN_TOOLS` and `fail-closed` for every other name. `decideClaim` returns `contended` when not claimed, `revoked` with `quarantineReason: "unrecorded-claim"` when recording was required but absent, and `granted` otherwise.

## Connections

`packages/audit/src/log.ts` imports record construction, sanitisation, and verification primitives from `packages/audit/src/record.ts`, plus synchronous `node:fs` and `node:path` APIs; its streaming reader uses `Bun.file`. `packages/audit/src/record.ts` uses `Bun.CryptoHasher` for SHA-256. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`. Redaction and the clock are injected through `AuditLogOptions` and function parameters rather than imported.

## Review notes

Check any change to record fields or `canonicalJson` against `recordHash`, since the hash covers all fields except `hash` itself. Check cap changes against `MAX_RECORD_BYTES` and the recovery window derived from it in `AuditLog`. Check new tool names against both policy sets, remembering unlisted names default to `fail-closed`. Check checkpoint, lock, and rollover changes together: `open`, `append`, `scan`, and `verifyAuditSegments` each re-derive trust from the same anchor. Confirm known-break hooks still cannot excuse shape or content-hash failures in `ChainWalker.push`.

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
