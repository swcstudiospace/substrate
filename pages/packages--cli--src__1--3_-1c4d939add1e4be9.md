<!-- openwiki:v1 {"module":"packages/cli/src (1/3)","sourcesHash":"813b1656148eba0f8721973382cd4db466d0ed924c0da2176f671f1feb141c8a","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This is the `substrate` command-line frontend, which parses operator arguments and delegates work to HTTP endpoints or spawned server-package runners.

## Interface

- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`; `parseArgs` is used by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, and `packages/cli/src/insights.ts`.
- `packages/cli/src/index.ts` has no exports shown; at import time it reads `process.argv`, calls `parseArgs`, and dispatches to handlers including `runDocs`, `runDocsFeedback`, `runDocsIngestAll`, `runDocsDocRefresh`, `runMemory`, `runConsistency`, `runLedger`, `runIndexArchive`, `runEvents`, `runInsights`, and inline handlers for `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, and `evidence`.
- `packages/cli/src/capsule.ts` exports `parseCapsuleArgs`, `CapsuleUsageError`, `CapsuleMcpError`, `httpCapsuleMcp`, `entryFromReply`, `collectEntries`, `sampleIndexes`, `runMemory`, `nodeCapsuleFs`, limit constants, `CAPSULE_USAGE`, and dependency/port types `CapsuleMcp`, `CapsuleFs`, and `CapsuleDeps`.
- `packages/cli/src/consistency.ts` exports `CONSISTENCY_USAGE`, `consistencyRunnerArgs`, `ConsistencyDeps`, and `runConsistency`; `packages/cli/src/ledger.ts` exports `LEDGER_USAGE`, `ledgerRunnerArgs`, `LedgerDeps`, and `runLedger`; `packages/cli/src/index-archive.ts` exports `INDEX_ARCHIVE_USAGE`, `INDEX_ARCHIVE_SUBCOMMANDS`, `indexArchiveRunnerArgs`, `IndexArchiveDeps`, and `runIndexArchive`.
- `packages/cli/src/docs.ts` exports `USAGE`, `MAX_PAGE_BYTES`, `DEFAULT_TIMEOUT_MS`, `docsTimeout`, `normalizePath`, `DocsDeps`, and `runDocs`.
- `packages/cli/src/docs/feedback.ts` exports `FEEDBACK_USAGE`, `FeedbackDeps`, `FeedbackArgs`, `parseFeedbackArgs`, `feedbackBody`, and `runDocsFeedback`; `packages/cli/src/docs/ingest-all.ts` exports `INGEST_ALL_USAGE`, `IngestAllDeps`, and `runDocsIngestAll`; `packages/cli/src/docs/doc-refresh.ts` exports `DOCS_DOC_REFRESH_USAGE`, `DocsDocRefreshDeps`, and `runDocsDocRefresh`.
- `packages/cli/src/events.ts` exports `EVENTS_USAGE`, `EventsDeps`, and `runEvents`; `packages/cli/src/insights.ts` exports `INSIGHTS_USAGE`, `InsightsDeps`, and `runInsights`; `packages/cli/src/guards.ts` exports `isRecord`, `parseEmitPayload`, `driftExitCode`, `parseEvidenceBundle`, and related types.

## Contracts

- `parseArgs` in `packages/cli/src/args.ts` skips words not starting with `--`, maps a following non-`--` word as the value, otherwise maps the key to `true`, and keeps unknown keys; `str` returns only string values, and `list` splits on commas, semicolons, and newlines, returning `undefined` for empty results.
- Stricter parsers reject instead of keeping: `parseCapsuleArgs` in `packages/cli/src/capsule.ts` throws `CapsuleUsageError` for unknown, duplicated, valueless, or positional arguments, and `runMemory` converts that to exit `2`; `consistencyRunnerArgs`, `ledgerRunnerArgs`, and `indexArchiveRunnerArgs` return `null` for disallowed grammar, and their runners print usage and return `2`.
- `packages/cli/src/capsule.ts` returns `0`, `1`, `2`, or `3` from `runMemory` paths: usage errors are `2`, incomplete anchor checks are `3`, and export, verify, store, and read failures are generally `1`. `commandExport` returns `1` after writing when records were skipped, truncated output is reported on stderr, and `recordNote` returns a “NOT RECORDED” line instead of throwing when `deps.emit` does not store.
- `nodeCapsuleFs` in `packages/cli/src/capsule.ts` implements `readBytes` with `lstat`, regular-file and size checks, `exists` by `lstat` with `ENOENT` mapped to `false`, and `writeNew` with `wx` creation; `createOutput` maps `EEXIST` to a refusal message.
- `packages/cli/src/guards.ts` returns discriminated results rather than casting unchecked JSON: `parseEmitPayload` distinguishes `ok`, `invalid-json`, and `not-object`, `driftExitCode` returns `1` for unparseable or non-report bodies, and `parseEvidenceBundle` returns `invalid-json` or `malformed` with a validator detail before casting to `EvidenceBundle` or `EvidenceNode`.
- `packages/cli/src/docs.ts` returns `2` when the first word is not `ingest`, `0` for `--help`/`-h`, and `1` from its `refused`/`failed` helpers; it checks unknown flags, value flags parsed as `true`, required fields, token presence, `vmGuest`, normalized path, symlink and regular-file status, and `MAX_PAGE_BYTES` before posting.

## Connections

- `packages/cli/src/index.ts` depends on `packages/cli/src/token.ts`, `packages/cli/src/lessons.ts`, `packages/cli/src/skills.ts`, `packages/cli/src/spool.ts`, `packages/cli/src/migration-health.ts`, `packages/cli/src/warehouse.ts`, `packages/cli/src/worktree/command.ts`, `packages/cli/src/worktree/deps.ts`, `packages/cli/src/session/command.ts`, `packages/cli/src/steer/index.ts`, `packages/cli/src/corpus/index.ts`, `packages/cli/src/plugins.ts`, `@​substrate/evidence`, `../../collectors/src/git-context.ts`, `../../collectors/src/spool.ts`, and `../../collectors/src/emit.ts`.
- `packages/cli/src/capsule.ts` depends on `../../mcp-server/src/redact.ts`, `../../mcp-server/src/event.ts`, `../../mcp-server/src/memory-record.ts`, `../../mcp-server/src/capsule.ts`, `../../mcp-server/src/blob-store.ts`, `../../mcp-server/src/memory-verify.ts`, `../../mcp-server/src/types.ts`, and `../../collectors/src/emit.ts` types.
- `packages/cli/src/docs/doc-refresh.ts` and `packages/cli/src/docs/ingest-all.ts` dynamically import `../../../mcp-server/src/config.ts`, `../../../mcp-server/src/service.ts`, and other `mcp-server` modules; `packages/cli/src/docs/feedback.ts` imports `../../../mcp-server/src/redact.ts`.
- `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, and `packages/cli/src/index-archive.ts` do not import runner implementations in the shown code; `packages/cli/src/index.ts` supplies `spawn` callbacks that spawn files under `packages/mcp-server/src`.

## Review notes

- Check any change to flag grammar against both lenient `parseArgs` callers and strict parsers in `packages/cli/src/capsule.ts`, `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, and `packages/cli/src/index-archive.ts`, especially duplicate flags, `--flag=value` forms, and boolean flags followed by positionals.
- Check exit-code changes in `packages/cli/src/index.ts` dispatch and in each `run*` function, including abnormal spawned-runner statuses in `packages/cli/src/consistency.ts` and restore pre-checks in `packages/cli/src/index-archive.ts`.
- Check `packages/cli/src/capsule.ts` changes for paging termination, cursor advancement, `MAX_SCANNED_ENTRIES`, skipped-record accounting, exclusive output creation, and the scrubbing path in `httpCapsuleMcp` before error text reaches `deps.err`.
- Check `packages/cli/src/guards.ts` validator changes against every field read by renderers or exit-status logic in `packages/cli/src/index.ts`, and check `packages/cli/src/docs.ts` path, size, token, and `vmGuest` checks remain before file reads and fetches.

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
- `packages/collectors/src/plane.ts`
- `packages/mcp-server/src/dataplane/features/operations/testkit.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane/client.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-operations.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`
- `scripts/monthly-backup-drill.ts`
- `scripts/offbox-backup.ts`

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
