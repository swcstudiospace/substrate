<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"d985732528614018f9b7134cc2befd930f6b066a00c79c6f1372874a833c3bec","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides a hash-chained, append-only record of tool calls, their allow/deny decisions, and whether each call may proceed when recording fails.

## Interface

`packages/audit/src/index.ts` re-exports three areas. From `packages/audit/src/record.ts`: types `AuditDecision`, `AuditMode`, `AuditRecord`, `AuditRecordInput`, `AuditStats`, `AuditTransport`, `ChainVerdict`, `KnownBreak`, `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_IDENTIFIER`, `MAX_RECORD_BYTES`, `MAX_TOOL_NAME`, `NO_POSITION`; and `ChainWalker`, `StatsAccumulator`, `argDigest`, `auditStats`, `buildRecord`, `canonicalJson`, `isAuditRecord`, `recordHash`, `sanitizeField`, `sealRecord`, `sha256Hex`, `verifyAuditChain`. From `packages/audit/src/log.ts`: `AuditLog`, `AuditUnavailableError`, types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`, plus `KNOWN_BREAKS_PATH`, `MAX_WALK_ATTEMPTS`, `knownBreakPass`, `listAuditSegments`, `loadKnownBreaks`, `orderSegments`, `parseSegmentName`, `readCheckpointFile`, `rolloverBytesFromEnv`, `segmentPath`, `verifyAuditSegments`, `walkAuditFiles`. From `packages/audit/src/policy.ts`: `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`. Internal callers shown are `AuditLog` using `buildRecord`, `ChainWalker`, `StatsAccumulator`, `sanitizeField`, `isAuditRecord`, and `walkAuditFiles`; `packages/audit/src/test-support.ts` exports only `defined` for tests.

## Contracts

`buildRecord` in `packages/audit/src/record.ts` redacts then length-caps `surface`, `tool`, `reason`, `graph_id`, `node_id`, `session_id`, `actor`, and argument names via `sanitizeField`, defaulting empty `surface` to `"unknown"` and empty `tool` to `"unnamed"`. `argDigest` stores sorted, deduplicated, capped argument key names and a SHA-256 digest over `canonicalJson(args)`; argument values are not stored in `AuditRecord`. `recordHash` hashes every field except `hash`, including `prev`. `ChainWalker.push` rejects non-record shapes via `isAuditRecord` at `NO_POSITION`, then rejects content-hash mismatches; only genesis, `prev`, or `seq` faults may be excused by its `accept` callback. It keeps only the first break but continues counting records. With genesis required, the first record must have `seq` 1 and `prev: null`.

`AuditLog` in `packages/audit/src/log.ts` advances `chainSeq`/`chainTip` only in `commit`, after a successful append or for a memory-only log. `append` throws `AuditUnavailableError` only when `input.mode` is `"fail-closed"` and writing is refused or fails; otherwise it returns `written: false` with `error`. `open` sets `refuseWrites` when a second live writer holds `<​path>.lock`, when lock ownership is later lost, when the file has bytes but no readable record and no usable checkpoint, or when recovery throws. A checkpoint ahead of the file sets `MissingHistory.kind: "missing"`; a record at the checkpoint `seq` with a different hash sets `"rewritten"`, and `judgeVerdict` then returns `ok: false` at `NO_POSITION` regardless of the walked records. Any `unparseable` count also makes the verdict fail. Rollover renames the active file to `segmentPath` only when it holds a committed record and that name does not already exist; a failed rename leaves the active file in place.

`auditMode` in `packages/audit/src/policy.ts` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS`, otherwise `"fail-closed"`, including unknown names. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, otherwise `granted`.

## Connections

`packages/audit/src/log.ts` depends on `node:fs`, `node:path`, `Bun.file`, and `packages/audit/src/record.ts`. `packages/audit/src/record.ts` depends on `Bun.CryptoHasher`. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`. `loadKnownBreaks` reads a JSON file at the given path and throws if it is not a list of valid `KnownBreak` entries; a missing file yields an empty list. `verifyAuditSegments` and `AuditLog.scan` share `walkAuditFiles`, which retries up to `MAX_WALK_ATTEMPTS` when the segment set or active-file continuity changes during a pass.

## Review notes

Check any change to `FAIL_CLOSED_TOOLS` or `FAIL_OPEN_TOOLS` against `auditMode`'s default-deny behaviour. Check redaction and cap changes in `sanitizeField`, `argDigest`, and `buildRecord` together, since stored selection in `verifiedView` re-sanitises `graphId` to match stored form. Check `ChainWalker` fault ordering and the `accept` hook so hash failures remain unexcusable. Check `open`, `append`, `rollover`, checkpoint writing, and lock handling together: `seq`, `prev`, `activeFirstSeq`, `activeBytes`, and `lostHistory` must stay consistent across recovery, failed writes, and segment boundaries.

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
