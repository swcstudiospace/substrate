<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"f5c250897d269990b3248759bead957a0a7ab7929b3c4e2850cdbbc795cb6feb","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package builds, stores, and verifies a hash-chained audit record of tool calls and whether each was allowed.

## Interface

`packages/audit/src/index.ts` re-exports the public surface of `packages/audit/src/record.ts`, `packages/audit/src/log.ts`, and `packages/audit/src/policy.ts`.

`packages/audit/src/record.ts` exports types `AuditDecision`, `AuditMode`, `AuditRecord`, `AuditRecordInput`, `AuditStats`, `AuditTransport`, `ChainVerdict`, `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_IDENTIFIER`, `MAX_RECORD_BYTES`, `MAX_TOOL_NAME`, `NO_POSITION`; and functions/classes `argDigest`, `auditStats`, `buildRecord`, `canonicalJson`, `ChainWalker`, `isAuditRecord`, `recordHash`, `sanitizeField`, `sealRecord`, `sha256Hex`, `StatsAccumulator`, `verifyAuditChain`. `AuditLog` calls `buildRecord`, `ChainWalker`, `StatsAccumulator`, `isAuditRecord`, and `sanitizeField`; `verifyAuditChain` folds records through `ChainWalker`.

`packages/audit/src/log.ts` exports `AuditLog`, `AuditUnavailableError`, types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`, and functions `listAuditSegments`, `orderSegments`, `parseSegmentName`, `rolloverBytesFromEnv`, `segmentPath`, `verifyAuditSegments`, `walkAuditFiles`, plus `MAX_WALK_ATTEMPTS`. `AuditLog` provides `open`, `append`, `recent`, `readAll`, `scan`, `verify`, `report`, `verifiedView`, and getters `path`, `rolloverLimit`, `durable`, `seq`, `tip`, `missingHistory`. Its own `scan` and exported `verifyAuditSegments` both call `walkAuditFiles`.

`packages/audit/src/policy.ts` exports `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`. `packages/audit/src/test-support.ts` exports `defined`, which returns a non-nullish value or throws.

## Contracts

In `packages/audit/src/record.ts`, `canonicalJson` sorts object keys recursively, drops `undefined` values, and preserves array order; `recordHash` hashes every field except `hash`, including `prev`. `sanitizeField` applies the injected `redact` function, truncates to the given limit, and maps empty results to `null`. `buildRecord` defaults missing `surface` to `"unknown"`, missing `tool` to `"unnamed"`, and missing `transport` to `"mcp"`. `argDigest` returns no keys and a null digest for nullish arguments; otherwise its digest is over the submitted arguments, while stored keys are sanitised, deduplicated, sorted, and capped. `isAuditRecord` requires a string `hash`, integer `seq`, `prev` as null or string, and `graph_id` as null, undefined, or string.

`ChainWalker` keeps only the first failure, continues counting after a failure, and checks record shape, hash, expected `prev`, and contiguous `seq`; with genesis required it also requires the first record to have `seq` 1 and `prev` null. `StatsAccumulator` counts all pushed records while collapsing breakdown keys beyond its cap into an overflow bucket.

In `packages/audit/src/log.ts`, `AuditLog.append` advances `chainSeq` and `chainTip` only through `commit` after a successful write or in memory-only mode. For file-backed logs, a failed `fail-closed` append throws `AuditUnavailableError`; a failed `fail-open` append returns `written: false` with an error. If `open` sets `refuseWrites`, `fail-closed` appends throw and `fail-open` appends return `written: false`. When the checkpoint is ahead of the recovered record, or the record at the checkpoint `seq` has a different hash, `open` records `lostHistory` as `missing` or `rewritten`, resumes from the checkpoint position, and `judgeVerdict` returns `ok: false` with `brokenAt: NO_POSITION` for that state. `verify` also fails when unparseable lines exist and the walker otherwise passes. `rollover` runs before an append that would exceed the limit, never rolls a file with no committed record, and never overwrites an existing segment path.

In `packages/audit/src/policy.ts`, `auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS` and `"fail-closed"` otherwise. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when recording is required but absent, and `granted` otherwise.

## Connections

`packages/audit/src/log.ts` depends on `node:fs`, `node:path`, `Bun.file`, and imports from `packages/audit/src/record.ts`. `packages/audit/src/record.ts` depends on `Bun.CryptoHasher`. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`. `packages/audit/src/test-support.ts` has no imports shown.

## Review notes

Check that any change to record fields preserves the hash input in `recordHash`, the genesis and continuity checks in `ChainWalker`, and the shape accepted by `isAuditRecord`. Check that field caps, `MAX_RECORD_BYTES`, and `AuditLog` tail-window sizing stay consistent. Check that segment-name parsing, ordering, rollover timing, and `walkAuditFiles` retry behaviour still cover closed segments before the active file. Check that checkpoint reads and writes preserve the `missing` versus `rewritten` distinction. Check that additions to tool names are placed in `FAIL_CLOSED_TOOLS` or `FAIL_OPEN_TOOLS` deliberately, because unlisted names default to fail-closed via `auditMode`.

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
