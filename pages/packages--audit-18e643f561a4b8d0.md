<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"b42b435f64d6f5ee47594422667a271afc59731f4b855593f1bbb9a176044ee7","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/audit` provides a hash-chained, optionally file-backed record of tool calls, their allow/deny decisions, and whether claims based on those calls stand.

## Interface

`packages/audit/src/index.ts` re-exports the public surface from three modules and adds no logic of its own.

From `packages/audit/src/record.ts`: types `AuditDecision`, `AuditMode`, `AuditRecord`, `AuditRecordInput`, `AuditStats`, `AuditTransport`, `ChainVerdict`, `VerifyChainOptions`; constants `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_ARG_KEY`, `MAX_ARG_KEYS`, `MAX_IDENTIFIER`, `MAX_RECORD_BYTES`, `MAX_TOOL_NAME`, `NO_POSITION`; and functions/classes `ChainWalker`, `StatsAccumulator`, `argDigest`, `auditStats`, `buildRecord`, `canonicalJson`, `isAuditRecord`, `recordHash`, `sanitizeField`, `sealRecord`, `sha256Hex`, `verifyAuditChain`.

From `packages/audit/src/log.ts`: `AuditLog`, `AuditUnavailableError`, `listAuditSegments`, `orderSegments`, `parseSegmentName`, `segmentPath`, `verifyAuditSegments`, `walkAuditFiles`, `rolloverBytesFromEnv`, `MAX_WALK_ATTEMPTS`, plus types `AuditAppend`, `AuditLogOptions`, `AuditReport`, `AuditSegment`, `MissingHistory`. `AuditLog` is called internally through `append`, `open`, `scan`, `readAll`, `recent`, `verify`, `report`, and `verifiedView`; `scan` drives `ChainWalker` and `StatsAccumulator`, and `walkAuditFiles` is shared by `AuditLog.scan` and `verifyAuditSegments`.

From `packages/audit/src/policy.ts`: `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, `decideClaim`, and types `ClaimDecision`, `ClaimVerdict`.

`packages/audit/src/test-support.ts` exports only `defined`, which throws when a value is `null` or `undefined`, and is not re-exported by the index.

## Contracts

In `packages/audit/src/record.ts`, `buildRecord` redacts then length-caps `surface`, `tool`, `reason`, `graph_id`, `node_id`, `session_id`, and `actor` via `sanitizeField`, defaulting empty `surface`/`tool` to `"unknown"`/`"unnamed"` and `transport` to `"mcp"`. `argDigest` stores sorted, sanitised top-level argument names but only a `sha256Hex(canonicalJson(args))` digest of values. `recordHash` hashes every field except `hash`, with `prev` included; `sealRecord` attaches it. `canonicalJson` sorts object keys recursively, drops `undefined`, and preserves array order.

`ChainWalker.push` enforces, in order: shape via `isAuditRecord`, content hash, then genesis/`prev`/`seq` continuity. It keeps only the first failure, continues counting records after a break, and an `accept` callback is consulted only for genesis, `prev`, or `seq` faults, never for shape or hash failures. `verifyAuditChain` defaults to requiring `seq: 1` with `prev: null`. `StatsAccumulator` keeps exact totals while collapsing `byTool`/`bySurface` breakdowns into `TALLY_OVERFLOW` past its key cap.

In `packages/audit/src/log.ts`, `AuditLog.append` advances `chainSeq`/`chainTip` only in `commit`, after a successful write or for a memory-only chain. For a file chain it throws `AuditUnavailableError` when `mode` is `"fail-closed"` and writing is refused or fails; otherwise it returns `{ written: false, error }`. It terminates a trailing fragment before appending, rolls over before writing a record that would exceed `rolloverBytes`, and rewrites the checkpoint via a temporary file plus rename, swallowing checkpoint-write failures. `open` recovers from the last parseable tail record, compares it with the checkpoint, and records `lostHistory` as `missing` or `rewritten`; `judgeVerdict` then forces `ok: false` with `brokenAt: NO_POSITION`, and also fails the verdict when `unparseable > 0` even if the walker passed. A second live writer, a lost lock, or an unreadable non-empty file sets `refuseWrites` and disables writing. `verifiedView` sanitises `graphId` with `sanitizeField` before selecting on `record.graph_id`.

In `packages/audit/src/policy.ts`, `auditMode` returns `"fail-open"` only for names in `FAIL_OPEN_TOOLS` and `"fail-closed"` otherwise. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, and `granted` otherwise.

## Connections

`packages/audit/src/log.ts` imports `node:fs` and `node:path` synchronously, plus record builders and verifiers from `packages/audit/src/record.ts`. `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`. `packages/audit/src/record.ts` uses `Bun.CryptoHasher`; `packages/audit/src/log.ts` uses `Bun.file(path).stream()` in `readLines`, reads `/proc/<​pid>/stat` for writer-lock identity, and reads `SUBSTRATE_AUDIT_ROLLOVER_BYTES` via `rolloverBytesFromEnv`. Redaction and time are injected through `AuditLogOptions` and `buildRecord` parameters rather than imported.

## Review notes

Check that any change to field caps keeps `MAX_RECORD_BYTES`, `tailBytes`, and `maxScanBytes` mutually consistent, since `AuditLog` floors `tailBytes` at `MAX_RECORD_BYTES + 1024`. Check segment naming, `parseSegmentName`, `listAuditSegments`, and `walkAuditFiles` together so closed segments, the active file, and rollover retries still form one ordered chain, and that `MAX_WALK_ATTEMPTS` re-walks do not double-count records, stats, or matches. Check checkpoint and anchor handling in `open`, `scan`, and `verifyAuditSegments` for both `missing` and `rewritten` cases, including duplicate `seq` records. Check that `accept`/break hooks cannot excuse hash or shape failures. Check additions to `FAIL_CLOSED_TOOLS` or `FAIL_OPEN_TOOLS` against `auditMode`'s default, and any change to `sanitizeField` usage against both stored records and `verifiedView` selection.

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
