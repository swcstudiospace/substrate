<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"7d5b7b4914074c2def3d336b93bcbc9e5ffcebc31d54b8ba1ad2ffa6e5ef4c33","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides a hash-chained audit trail of tool calls, with file persistence, chain verification, and fail-open/fail-closed policy decisions.

Interface

`packages/audit/src/index.ts` re-exports all public names from `packages/audit/src/record.ts`, `packages/audit/src/log.ts`, and `packages/audit/src/policy.ts`.

From `packages/audit/src/record.ts`: `canonicalJson`, `sha256Hex`, `sanitizeField`, `argDigest`, `recordHash`, `sealRecord`, `buildRecord`, `isAuditRecord`, `verifyAuditChain`, `ChainWalker`, `StatsAccumulator`, `auditStats`, constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_IDENTIFIER`, `MAX_TOOL_NAME`, `MAX_ARG_KEYS`, `MAX_ARG_KEY`, `MAX_RECORD_BYTES`, `NO_POSITION`, and types `AuditDecision`, `AuditMode`, `AuditTransport`, `AuditRecordInput`, `AuditRecord`, `ChainVerdict`, `VerifyChainOptions`, `AuditStats`.

From `packages/audit/src/log.ts`: `AuditLog` with `open`, `append`, `recent`, `readAll`, `scan`, `verify`, `report`, `verifiedView` and getters `path`, `rolloverLimit`, `durable`, `seq`, `tip`, `missingHistory`; plus `AuditUnavailableError`, `segmentPath`, `parseSegmentName`, `orderSegments`, `listAuditSegments`, `rolloverBytesFromEnv`, `walkAuditFiles`, `verifyAuditSegments`, `MAX_WALK_ATTEMPTS`, and types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`. Internally, `append` calls `buildRecord`, and `scan`, `verify`, and `report` use `ChainWalker`, `StatsAccumulator`, and `walkAuditFiles`.

From `packages/audit/src/policy.ts`: `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`. `packages/audit/src/test-support.ts` exports only `defined` for tests.

Contracts

`buildRecord` redacts then length-caps every caller-supplied field via `sanitizeField`, defaults missing `surface` to `"unknown"` and `tool` to `"unnamed"`, defaults `transport` to `"mcp"`, stores only sorted top-level argument names via `argDigest`, and stores `arg_digest` as the SHA-256 of the canonical JSON of the arguments as submitted. `recordHash` hashes canonical JSON of all fields except `hash`, with `prev` included; `sealRecord` attaches it.

`ChainWalker.push` counts every pushed value, records only the first failure, and fails on: a value failing `isAuditRecord`, a hash mismatch, a first record not at `seq: 1` with `prev: null` when genesis is required, a `prev` mismatching the preceding hash, or a `seq` not equal to the expected next value. `verifyAuditChain` folds an array through the same walker.

`AuditLog.append` builds the record at `chainSeq + 1` with `prev` set to the current tip, and advances `chainSeq`, `chainTip`, and retained records only through `commit` after a successful write or for a memory-only log. On write failure it returns `written: false` for fail-open inputs and throws `AuditUnavailableError` for `mode: "fail-closed"`; the same throw occurs when `refuseWrites` is set. `open` sets `refuseWrites` when a non-empty file yields no readable record and no checkpoint fallback exists. Checkpoint/file disagreement at `open`, and anchor hash mismatch during `scan`, set `lostHistory` as `missing` or `rewritten`; `judgeVerdict` then returns `ok: false` with `brokenAt: NO_POSITION`. A verdict also fails when `unparseable > 0` and the walker otherwise passes. `requireGenesis` is false only for a memory-only log whose retained count no longer equals `chainSeq`.

`rollover` renames the active file to `segmentPath(path, firstSeq, lastSeq)` only when `activeFirstSeq` is non-null and not greater than `chainSeq`, and never overwrites an existing segment path; a failed rename leaves the active file in place. `parseSegmentName` accepts only `<​basename>.<​firstSeq>-<​lastSeq>.jsonl` with positive integers and `firstSeq <​= lastSeq`.

`auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS`; every other name, listed or not, returns `"fail-closed"`. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, otherwise `granted`.

Connections

`packages/audit/src/log.ts` depends on `node:fs` and `node:path` synchronous APIs, on `Bun.file(path).stream()` in `readLines`, and on `record.ts` for building, validating, walking, and tallying records. `packages/audit/src/record.ts` uses `Bun.CryptoHasher` for SHA-256. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `record.ts`. `AuditLog` receives `redact` and `now` as injected options with identity and current-time defaults, and reads rollover configuration from `SUBSTRATE_AUDIT_ROLLOVER_BYTES` when `rolloverBytes` is undefined.

Review notes

Check any new tool name against `FAIL_OPEN_TOOLS` and `FAIL_CLOSED_TOOLS` in `packages/audit/src/policy.ts`, since unlisted names default to fail-closed via `auditMode`. Check field-cap changes in `record.ts` against `MAX_RECORD_BYTES`, because `AuditLog` floors `tailBytes` at `MAX_RECORD_BYTES + 1024` and recovery correctness depends on that relationship. Check changes to segment naming, `listAuditSegments`, or `walkAuditFiles` for ordering, the `MAX_WALK_ATTEMPTS` retry on rollover races, and continuity of `seq`/`prev` across segment boundaries. Check checkpoint writes and `readCheckpointFile` validation, since `open`, `scan`, and `verifyAuditSegments` all derive missing/rewritten history from the stored `seq` and `hash`. Check `scan` changes for the bounded ring behaviour: `matched` and `stats` must cover all matches while `records` keeps only the most recent `maxCollected`.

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
