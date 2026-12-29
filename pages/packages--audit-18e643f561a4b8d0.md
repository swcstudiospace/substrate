<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"008008ef2bca49abd9538e7f4057f013c45aae5cb3c29b015f8a0c50ebb48f11","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides a hash-chained, append-only record of tool calls requested through the substrate MCP surface and whether each was allowed or denied.

## Interface

`packages/audit/src/index.ts` re-exports three groups. From `packages/audit/src/record.ts`: types `AuditDecision`, `AuditMode`, `AuditRecord`, `AuditRecordInput`, `AuditStats`, `AuditTransport`, `ChainVerdict`, `KnownBreak`, `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_IDENTIFIER`, `MAX_RECORD_BYTES`, `MAX_TOOL_NAME`, `NO_POSITION`; and `ChainWalker`, `StatsAccumulator`, `argDigest`, `auditStats`, `buildRecord`, `canonicalJson`, `isAuditRecord`, `recordHash`, `sanitizeField`, `sealRecord`, `sha256Hex`, `verifyAuditChain`.

From `packages/audit/src/log.ts`: types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`; and `AuditLog`, `AuditUnavailableError`, `KNOWN_BREAKS_PATH`, `MAX_WALK_ATTEMPTS`, `knownBreakPass`, `listAuditSegments`, `loadKnownBreaks`, `orderSegments`, `parseSegmentName`, `readCheckpointFile`, `rolloverBytesFromEnv`, `segmentPath`, `verifyAuditSegments`, `walkAuditFiles`.

From `packages/audit/src/policy.ts`: `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`. `packages/audit/src/test-support.ts` exports `defined` for tests. The source shows internal use by `AuditLog.scan`, `AuditLog.verifiedView`, `AuditLog.report`, and `verifyAuditSegments`; `verifyAuditSegments` is described in code as what a verifier script prints, and `AuditLog.recent` and `verifiedView` are described as serving `/evidence`.

## Contracts

`canonicalJson` sorts object keys recursively, drops `undefined`, and preserves array order; `recordHash` is `sha256Hex` over that form of every field except `hash`, with `prev` included. `buildRecord` seals records via `sealRecord`, sanitises caller-supplied fields through the injected `redact` function and length caps, defaults empty `surface` to `"unknown"` and empty `tool` to `"unnamed"`, defaults `transport` to `"mcp"`, and stores argument key names plus `arg_digest` rather than argument values. `argDigest` returns empty keys and a null digest for nullish args, and returns key names only for plain objects.

`isAuditRecord` requires a string `hash`, an integer `seq`, `prev` as null or string, and `graph_id` as null, undefined, or string. `ChainWalker.push` counts every pushed value, records only the first failure, continues counting after failure, fails non-records at `NO_POSITION`, fails content-hash mismatches, and by default requires the first record to have `seq === 1` and `prev === null`; an `accept` callback is consulted only for genesis, `prev`, or `seq` faults after the hash check.

`AuditLog.append` advances `chainSeq` and `chainTip` only through `commit` after a successful write or for a memory-only chain. With a file path, it throws `AuditUnavailableError` for `fail-closed` input when writes are refused or the write throws; for `fail-open` input it returns `written: false` with an error. `open` sets `refuseWrites` when the file has bytes but no readable record and no usable recovery, when another live writer holds the lock, or when opening throws. `AuditLog.verify` delegates to `scan` and `judgeVerdict`: missing or rewritten checkpoint history returns `ok: false` at `NO_POSITION`, a walker failure is returned as-is, and an otherwise sound chain with unparseable lines returns `ok: false` at `NO_POSITION`.

`auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS`; every other name, listed in `FAIL_CLOSED_TOOLS` or not, returns `"fail-closed"`. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, and `granted` otherwise. `loadKnownBreaks` returns an empty list when the file is absent and throws when the parsed value is not an array of entries matching its shape check. `knownBreakPass` consumes each matching known-break entry at most once; its hooks match torn lines by line digest and link faults by record hash.

## Connections

`packages/audit/src/log.ts` depends on `node:fs` and `node:path` for the log file, checkpoint, writer lock, and segment files, and on `packages/audit/src/record.ts` for record construction, sanitising, chain walking, and statistics. `packages/audit/src/record.ts` uses `Bun.CryptoHasher` for SHA-256. `packages/audit/src/log.ts` also uses `Bun.file(path).stream()` in `readLines`, reads `/proc/<​pid>/stat` for lock-holder start times, reads `SUBSTRATE_AUDIT_ROLLOVER_BYTES` through `rolloverBytesFromEnv`, and defines `KNOWN_BREAKS_PATH` from `import.meta.dir` pointing at `infra/vps/audit-known-breaks.json`. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`. Redaction and time are injected into `AuditLog` and `buildRecord` as function parameters rather than imported.

## Review notes

Check any new tool name against `FAIL_OPEN_TOOLS` and `FAIL_CLOSED_TOOLS`, because `auditMode` defaults unlisted names to `"fail-closed"`. Check field-cap or record-shape changes against `MAX_RECORD_BYTES`, `AuditLog` tail-window sizing (`tailBytes` is at least `MAX_RECORD_BYTES + 1024`), and `readLastRecord` scanning up to `maxScanBytes`. Check segment changes against `segmentPath`, the strict `parseSegmentName` pattern, `orderSegments`, rollover naming from `activeFirstSeq` and `chainSeq`, and `walkAuditFiles` retrying up to `MAX_WALK_ATTEMPTS` when the segment set or active-file start changes. Check checkpoint changes against `writeCheckpoint` using a temporary file plus rename, `readCheckpointFile` rejecting non-object, oversized, empty, or badly shaped checkpoints as absent, and the boot anchor checks in `open` and `scan`. Check known-break changes against the rule in `ChainWalker.push` that content-hash failures are never passed to `accept`.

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
