<!-- openwiki:v1 {"module":"packages/audit","sourcesHash":"3ce4913711bd2074cc31c69bd48a9bf3597db54e83c52a5ed7138f5d08de58f4","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/audit/src/index.ts","packages/audit/src/log.ts","packages/audit/src/policy.ts","packages/audit/src/record.ts","packages/audit/src/test-support.ts"]} -->
# packages/audit

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/audit` provides hash-chained audit records, an append-only log with verification and segmentation, and per-tool audit policy decisions.

## Interface

- `packages/audit/src/index.ts` re-exports types, constants, functions, and classes from `packages/audit/src/record.ts`, `packages/audit/src/log.ts`, and `packages/audit/src/policy.ts`; it contains no logic.
- `packages/audit/src/record.ts` exports `canonicalJson`, `sha256Hex`, `sanitizeField`, `argDigest`, `recordHash`, `sealRecord`, `buildRecord`, `isAuditRecord`, `verifyAuditChain`, `ChainWalker`, `StatsAccumulator`, `auditStats`, `knownBreakKey`, and constants including `AUDIT_DECISIONS`, `AUDIT_TRANSPORTS`, `MAX_IDENTIFIER`, `MAX_TOOL_NAME`, `MAX_RECORD_BYTES`, and `NO_POSITION`.
- `packages/audit/src/log.ts` exports `AuditLog`, `AuditUnavailableError`, `segmentPath`, `parseSegmentName`, `orderSegments`, `listAuditSegments`, `rolloverBytesFromEnv`, `loadKnownBreaks`, `knownBreakPass`, `walkAuditFiles`, `readCheckpointFile`, `verifyAuditSegments`, `KNOWN_BREAKS_PATH`, and `MAX_WALK_ATTEMPTS`. `AuditLog` provides `open`, `append`, `recent`, `readAll`, `scan`, `verify`, `report`, and `verifiedView`.
- `packages/audit/src/policy.ts` exports `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, `auditMode`, and `decideClaim`.
- `packages/audit/src/test-support.ts` exports `defined`, which returns a non-nullish value or throws.
- Within the given source, `AuditLog` calls `buildRecord`, `ChainWalker`, `StatsAccumulator`, and `walkAuditFiles`; `verifyAuditSegments` in `packages/audit/src/log.ts` also calls `walkAuditFiles`. No call sites outside this package are shown.

## Contracts

- `buildRecord` in `packages/audit/src/record.ts` redacts and length-caps caller-supplied fields, defaults `surface` to `unknown`, `tool` to `unnamed`, and `transport` to `mcp`, and stores sorted argument key names plus `arg_digest` rather than argument values. `argDigest` hashes `canonicalJson(args)` for non-nullish arguments.
- `recordHash` hashes canonical JSON of every record field except `hash`, including `prev`; `ChainWalker` checks shape via `isAuditRecord`, then content hash, then genesis/`prev`/`seq` continuity. It retains only the first break, continues counting records, and requires `seq: 1` with `prev: null` when `genesis` is enabled.
- `AuditLog.append` advances `chainSeq`/`chainTip` only after a file write or memory commit. For `mode: "fail-closed"` it throws `AuditUnavailableError` on refusal or write failure; for other modes it returns `written: false` with `error`. When `path` is `null`, appends always commit in memory.
- `AuditLog.open` in `packages/audit/src/log.ts` recovers from the last parseable tail record, expanding the scan window up to `maxScanBytes`. Checkpoint disagreement sets `lostHistory` as `missing` or `rewritten` and resumes from the checkpoint position and hash; bytes with no readable record and no checkpoint set `refuseWrites`. A live writer lock also sets `refuseWrites`.
- `scan`, `verify`, and `verifiedView` force `ok: false` when `lostHistory` is set or unparseable lines exist. `judgeVerdict` returns `brokenAt: NO_POSITION` for those cases.
- `segmentPath`, `parseSegmentName`, and `orderSegments` in `packages/audit/src/log.ts` define closed segments as `<​path>.<​firstSeq>-<​lastSeq>.jsonl` with positive, ordered sequence numbers, sorted by `firstSeq` then `lastSeq`. `walkAuditFiles` walks closed segments before the active file and retries up to `MAX_WALK_ATTEMPTS` when the segment set or continuity changes between listing and re-listing.
- `loadKnownBreaks` returns `[]` for a missing file and throws for malformed JSON content; `knownBreakPass` consumes each listed break at most once, keyed by `knownBreakKey`. `ChainWalker.push` never passes content-hash or shape failures to the `accept` callback.
- `auditMode` in `packages/audit/src/policy.ts` returns `fail-open` only for names in `FAIL_OPEN_TOOLS`; all other names return `fail-closed`. `decideClaim` returns `contended` when `claimed` is false, `revoked` with `quarantineReason: "unrecorded-claim"` when `requireRecorded` is true and `recorded` is false, and otherwise `granted`.
- `StatsAccumulator` in `packages/audit/src/record.ts` counts every pushed record in totals while collapsing tool/surface breakdown keys beyond its cap into `TALLY_OVERFLOW`.

## Connections

- `packages/audit/src/log.ts` imports `node:fs` and `node:path` functions and record helpers from `packages/audit/src/record.ts`; it uses `Bun.file(path).stream()` in `readLines`.
- `packages/audit/src/record.ts` uses `Bun.CryptoHasher` for SHA-256.
- `packages/audit/src/policy.ts` imports only the `AuditMode` type from `packages/audit/src/record.ts`.
- `AuditLog` receives `redact`, `now`, paths, retention, scan, checkpoint, and rollover settings through `AuditLogOptions`; `KNOWN_BREAKS_PATH` is built from `import.meta.dir`.

## Review notes

- Check changes to `FAIL_CLOSED_TOOLS`, `FAIL_OPEN_TOOLS`, and `auditMode` together, since an unlisted tool defaults to `fail-closed`.
- Check any change to field caps, `sanitizeField`, `argDigest`, `canonicalJson`, or `recordHash`, since record size, stored fields, and hash compatibility depend on them.
- Check `ChainWalker` ordering of shape, hash, genesis, `prev`, and `seq` checks, and that `accept` still cannot excuse hash or shape failures.
- Check `AuditLog.open`, checkpoint read/write, writer-lock handling, trailing-fragment termination, and `rollover` together; they jointly determine the recovered `seq`, `chainTip`, `activeFirstSeq`, and whether writes are refused.
- Check segment naming, `listAuditSegments`, `walkAuditFiles` retry conditions, and `verifyAuditSegments` anchor handling together, since verdicts span multiple files.
- Check `knownBreakPass` consumption and `StatsAccumulator` overflow behaviour when changing break handling or statistics.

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
