<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"0fc6a7c92b20fda575e50ac4103cba68298cd70987f8d018d3e80e28da29c3b3","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides a hash-chained audit chain for recording what was requested through the substrate MCP surface and whether each request was allowed or denied.

## Interface

`packages/audit/src/index.ts` re-exports three modules; `packages/audit/src/test-support.ts` is not exported from it.

- `packages/audit/src/record.ts` exports record types `AuditRecord`, `AuditRecordInput`, `AuditDecision`, `AuditMode`, `AuditTransport`, `ChainVerdict`, and `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_IDENTIFIER` (512), `MAX_TOOL_NAME` (200), `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_RECORD_BYTES`, and `NO_POSITION` (-1); and functions `canonicalJson`, `sha256Hex`, `sanitizeField`, `argDigest`, `recordHash`, `sealRecord`, `buildRecord`, `isAuditRecord`, `verifyAuditChain`, plus classes `ChainWalker` and `StatsAccumulator` and function `auditStats`.
- `packages/audit/src/log.ts` exports `AuditLog`, `AuditUnavailableError`, types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, and `MissingHistory`, and functions `segmentPath`, `parseSegmentName`, `orderSegments`, `listAuditSegments`, `rolloverBytesFromEnv`, `walkAuditFiles`, `verifyAuditSegments`, and constant `MAX_WALK_ATTEMPTS` (3). Within the given sources, `AuditLog` itself calls `buildRecord`, `ChainWalker`, `StatsAccumulator`, `isAuditRecord`, and `sanitizeField` from `record.ts`.
- `packages/audit/src/policy.ts` exports `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision` and `ClaimVerdict`. No call sites outside these files are shown in the given sources.

## Contracts

- `recordHash` is `sha256Hex(canonicalJson(record))` over every field except `hash`, including `prev`. `canonicalJson` sorts object keys recursively, drops `undefined` values, and preserves array order.
- `buildRecord` redacts then length-caps `surface`, `tool`, `reason`, `graph_id`, `node_id`, `session_id`, and `actor` via `sanitizeField`, defaulting empty `surface` to `"unknown"` and empty `tool` to `"unnamed"` and `transport` to `"mcp"`. Argument values are not stored: `argDigest` stores sorted, deduplicated, sanitized, capped key names and a digest over `canonicalJson(args)` as submitted; absent args give empty keys and a null digest.
- `isAuditRecord` requires a string `hash`, an integer `seq`, `prev` null or string, and `graph_id` null, undefined, or string. `ChainWalker.push` counts every pushed value, records only the first failure, and checks shape, then hash, then genesis (`seq` 1 with `prev` null, when required), `prev` linkage, and `seq` continuity.
- `StatsAccumulator` keeps exact totals while collapsing `byTool`/`bySurface` breakdowns into an overflow bucket once its key cap is reached.
- `AuditLog.append` builds the record at `chainSeq + 1` with `prev` set to the current tip, and advances the tip only in `commit` after a successful write. For a file-backed log with unknown position (`refuseWrites`) or a failed write, a `fail-closed` input throws `AuditUnavailableError` while a `fail-open` input returns `written: false` with an error. A memory-only log (`path: null`) always returns `written: true`.
- `AuditLog.open` recovers position from the last parseable record in a growing tail window, falling back to the newest closed segment when the active file has no readable record and the scan is exhausted. A checkpoint ahead of the file sets `lostHistory` kind `missing`; a record at the checkpoint `seq` with a different hash sets kind `rewritten`; in both cases appending resumes from the checkpoint. Bytes with no readable record and no checkpoint set `refuseWrites` and return `durable: false`. `judgeVerdict` fails verification for any `lostHistory`, and fails for unparseable lines when the chain itself is otherwise sound.
- Rollover happens before an append that would exceed `rolloverBytes`, renames the active file via `segmentPath`, never overwrites an existing segment, never rolls a file with no committed record, and leaves the record to be appended to the active file if the rename fails. `walkAuditFiles` reads closed segments in order then the active file through one walker, restarting the pass up to `MAX_WALK_ATTEMPTS` times if the segment set or active-file start changes.
- `auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS`, otherwise `"fail-closed"`. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, and `granted` otherwise.

## Connections

- `packages/audit/src/log.ts` depends on `node:fs` synchronous file operations and `node:path`, and on `record.ts`. It reads `SUBSTRATE_AUDIT_ROLLOVER_BYTES` only through `rolloverBytesFromEnv`.
- `packages/audit/src/record.ts` uses `Bun.CryptoHasher` for SHA-256; `log.ts` uses `Bun.file(path).stream()` in its line reader.
- `packages/audit/src/policy.ts` imports only the `AuditMode` type from `record.ts`. Redaction and clock are injected into `AuditLog` and `buildRecord` as function parameters rather than imported.

## Review notes

- Check that any new export is added to `packages/audit/src/index.ts` and that changes to field caps stay consistent with `MAX_RECORD_BYTES`, since `AuditLog` sizes its recovery window from it.
- Check segment naming changes against `parseSegmentName` strictness and `orderSegments`, and rollover changes against the no-committed-record guard and the existing-segment guard.
- Check checkpoint or recovery changes against both `missing` and `rewritten` detection, in `open`, in `scan`'s anchor check, and in `verifyAuditSegments`.
- Check that a failed append still does not advance the chain tip, still terminates a possible trailing fragment before the next write, and still throws only for `fail-closed` inputs.
- Check additions to the served tool set against `FAIL_OPEN_TOOLS` and `FAIL_CLOSED_TOOLS`, since `auditMode` defaults unlisted names to `fail-closed`.
- Check that `argDigest` continues to digest arguments as submitted while only key names are sanitized, and that `verifiedView` still selects on the sanitized form of the graph id.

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
