<!-- openwiki:v1 {"module":"packages/cli/src (1/2)","sourcesHash":"b069064b54683324c54b3abf2de241aa193bb80993c979e242c8126de173a75f","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the `substrate` CLI: argument parsing, top-level dispatch in `packages/cli/src/index.ts`, and the command implementations it dispatches to.

## Interface

- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`; `parseArgs` is used by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, and `packages/cli/src/insights.ts`.
- `packages/cli/src/index.ts` has no exports shown; at import time it parses `process.argv`, dispatches commands including `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, `evidence`, `lessons`, `skills`, `docs`, `index`, `worktree`, `ledger`, `spool`, `consistency`, `reconcile`, `memory`, `session`, `steer`, `corpus`, `plugins`, `events`, `insights`, and `warehouse`, and calls `process.exit`.
- `packages/cli/src/capsule.ts` exports limits and usage (`DEFAULT_LIMIT`, `MAX_LIMIT`, `PAGE_SIZE`, `MAX_SCANNED_ENTRIES`, `MAX_ANCHOR_SAMPLE`, `MAX_REDACT_IDS`, `CAPSULE_PRODUCER`, `CAPSULE_USAGE`), `CapsuleUsageError`, `parseCapsuleArgs`, `CapsuleMcpError`, `httpCapsuleMcp`, `entryFromReply`, `collectEntries`, `sampleIndexes`, `runMemory`, and `nodeCapsuleFs`, plus dependency and argument types; `runMemory` is called from `packages/cli/src/index.ts`.
- `packages/cli/src/consistency.ts` exports `CONSISTENCY_USAGE`, `consistencyRunnerArgs`, and `runConsistency`; `packages/cli/src/ledger.ts` exports `LEDGER_USAGE`, `ledgerRunnerArgs`, and `runLedger`; `packages/cli/src/index-archive.ts` exports `INDEX_ARCHIVE_USAGE`, `INDEX_ARCHIVE_SUBCOMMANDS`, `indexArchiveRunnerArgs`, and `runIndexArchive`. All three are wired in `packages/cli/src/index.ts`.
- `packages/cli/src/docs.ts` exports `USAGE`, `MAX_PAGE_BYTES`, `DEFAULT_TIMEOUT_MS`, `docsTimeout`, `normalizePath`, and `runDocs`; `packages/cli/src/docs/feedback.ts` exports `FEEDBACK_USAGE`, `parseFeedbackArgs`, `feedbackBody`, and `runDocsFeedback`; `packages/cli/src/docs/ingest-all.ts` exports `INGEST_ALL_USAGE` and `runDocsIngestAll`; `packages/cli/src/docs/doc-refresh.ts` exports `DOCS_DOC_REFRESH_USAGE` and `runDocsDocRefresh`.
- `packages/cli/src/events.ts` exports `EVENTS_USAGE` and `runEvents`; `packages/cli/src/guards.ts` exports `isRecord`, `parseEmitPayload`, `driftExitCode`, and `parseEvidenceBundle`; `packages/cli/src/insights.ts` exports `INSIGHTS_USAGE` and `runInsights`.

## Contracts

- `parseArgs` in `packages/cli/src/args.ts` keeps unknown keys, treats a `--flag` followed by another `--` word or by nothing as `true`, and otherwise consumes the next word as the value. `str` returns a value only when it is a string; `list` splits on commas, semicolons, and newlines, trims, drops empties, and returns `undefined` when nothing remains.
- Stricter parsers reject rather than pass through: `parseCapsuleArgs` in `packages/cli/src/capsule.ts` throws `CapsuleUsageError` for unknown, duplicated, missing-value, or positional arguments outside its grammar, and validates surface, `--limit` (1 to `MAX_LIMIT`), `--since`, text length, and `MAX_REDACT_IDS`; `consistencyRunnerArgs` and `ledgerRunnerArgs`/`indexArchiveRunnerArgs` return `null` on grammar mismatch, and their runners map that to exit 2.
- Exit codes are enforced per command in the code shown: `runConsistency` passes through 0–3 and maps any other runner status to 3; `runEvents` returns 2 for invalid `--from`/`--to` ranges; `runDocsFeedback` returns 2 for usage, 1 for missing token or non-2xx/network failure, 0 for 2xx; `runMemory` returns 2 for usage errors, 1 for failures, and 3 when `verify --anchors` has an unavailable lookup and no mismatching anchor.
- `packages/cli/src/capsule.ts` writes outputs only through `CapsuleFs.writeNew`; `nodeCapsuleFs` opens with `wx` and the passed mode, refuses non-regular or oversize files in `readBytes`, and on a failed write closes and attempts to unlink the partial file. `commandExport` pre-checks existence, refuses an existing output, and returns 1 when records were skipped, when a store digest differs, or when storing fails after the file was written.
- `collectEntries` in `packages/cli/src/capsule.ts` deduplicates by entry id, applies session/repo/since filters before `entryFromReply`, stops at `--limit`, at `MAX_SCANNED_ENTRIES`, or at an entry older than `--since`, and throws `CapsuleMcpError` with kind `invalid` for malformed pages or non-advancing cursors. `entryFromReply` requires non-empty `id`, `scope`, `kind`, `writer`, `created`, a known actor and trust, and a safe integer `version >= 1`; text is required unless the entry is a forgotten marker.
- `packages/cli/src/docs.ts` refuses unknown flags, value-less value flags, missing required flags, missing token, VM-guest invocation, escaping or symlinked or non-regular paths, and files over `MAX_PAGE_BYTES`, all before posting. `normalizePath` returns `null` for absolute paths and for `..` that would escape.
- `packages/cli/src/guards.ts` validates shapes before use: `parseEmitPayload` distinguishes invalid JSON from non-object JSON; `driftExitCode` returns 0 only for `ok: true` or an empty `findings` list; `parseEvidenceBundle` returns `malformed` with a field path when the bundle or optional `node` member fails its validators.

## Connections

- `packages/cli/src/index.ts` depends on `./args.ts`, `./guards.ts`, `./token.ts`, command modules in the same tree, `../../collectors/src/git-context.ts`, `../../collectors/src/spool.ts`, `../../collectors/src/emit.ts`, `../../mcp-server/src/blob-store.ts`, and `@​substrate/evidence`.
- `packages/cli/src/capsule.ts` depends on `../../collectors/src/emit.ts` types, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/event.ts`, `../../mcp-server/src/memory-record.ts`, `../../mcp-server/src/capsule.ts`, `../../mcp-server/src/blob-store.ts`, `../../mcp-server/src/memory-verify.ts`, and `../../mcp-server/src/types.ts`; its runtime dependencies are injected via `CapsuleDeps` (`mcpFor`, `fs`, `openStore`, `emit`, `now`, `cwd`, `out`, `err`).
- `packages/cli/src/docs/doc-refresh.ts` and `packages/cli/src/docs/ingest-all.ts` dynamically import `../../../mcp-server/src/config.ts` and, respectively, `../../../mcp-server/src/service.ts` or the docs-datasets/planning/docs-allmarkdown modules; `packages/cli/src/docs/doc-refresh.ts` also imports `@​substrate/corpus` and the CLI corpus modules.
- The runner-style commands (`consistency`, `ledger`, `index-archive`, `events`) receive a `spawn` dependency and construct runner arguments without importing the runner's store code in the files shown.

## Review notes

- When changing a flag, check the parser, the usage constant, and the dispatch in `packages/cli/src/index.ts` together: the loose `parseArgs` in `packages/cli/src/args.ts` and the strict parsers in `packages/cli/src/capsule.ts`, `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, and `packages/cli/src/index-archive.ts` treat unknown, duplicated, and value-less flags differently.
- When changing capsule limits or paging, recheck `DEFAULT_LIMIT`, `MAX_LIMIT`, `PAGE_SIZE`, `MAX_SCANNED_ENTRIES`, the cursor-advance check, and the `truncated`/`scanCapped` reporting in `commandExport`, since exit 1 and the stderr notes depend on them.
- When changing output writing, preserve the `wx` exclusive-create and partial-file unlink in `nodeCapsuleFs`, and the pre-check plus digest/refusal paths in `createOutput` and `commandRedact` (input and output must differ).
- When changing server-response handling, recheck the shape validators in `packages/cli/src/guards.ts` and `entryFromReply` in `packages/cli/src/capsule.ts` against every field the callers read, and the scrubbing/bounding of server text in `packages/cli/src/capsule.ts` (`diagnostic`) and `packages/cli/src/docs/feedback.ts` (`scrub`, `refusalText`).
- When changing exit codes, verify each branch rather than the usage text: several commands distinguish usage (2), failure (1), and incomplete verification (3), and `packages/cli/src/index.ts` forces exit 0 after `brief`, `emit`, and `handoff`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/muse.ts`
- `packages/projector/src/cursor.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`
- `scripts/parity-check.ts`
- `scripts/uat-phase0.ts`

## Files

- `packages/cli/src/args.ts`
- `packages/cli/src/capsule.ts`
- `packages/cli/src/consistency.ts`
- `packages/cli/src/docs.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/events.ts`
- `packages/cli/src/guards.ts`
- `packages/cli/src/index-archive.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/insights.ts`
- `packages/cli/src/ledger.ts`
