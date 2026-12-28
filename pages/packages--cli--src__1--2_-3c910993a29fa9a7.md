<!-- openwiki:v1 {"module":"packages/cli/src (1/2)","sourcesHash":"bcc8a245edf9c7edfcd8b5485eb06ba17aaeb2dec026b250cda0395f817ffd8f","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the `substrate` command-line interface, dispatching operator and hook invocations to command implementations and server-backed runners.

## Interface

- `packages/cli/src/index.ts` exports nothing shown; it reads `process.argv`, applies `parseArgs`, and dispatches `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, `evidence`, `lessons`, `skills`, `docs`, `index`, `worktree`, `ledger`, `spool`, `consistency`, `reconcile`, `memory`, `session`, `steer`, `corpus`, `plugins`, `events`, `insights`, and `warehouse` to imported functions or inline handlers.
- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`, used by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, and `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, and `packages/cli/src/insights.ts`.
- `packages/cli/src/capsule.ts` exports `DEFAULT_LIMIT`, `MAX_LIMIT`, `PAGE_SIZE`, `MAX_SCANNED_ENTRIES`, `MAX_ANCHOR_SAMPLE`, `MAX_REDACT_IDS`, `CAPSULE_PRODUCER`, `CAPSULE_USAGE`, `CapsuleUsageError`, `ExportArgs`, `VerifyArgs`, `RedactArgs`, `CapsuleArgs`, `parseCapsuleArgs`, `CapsuleMcp`, `CapsuleMcpError`, `CapsuleFs`, `CapsuleDeps`, `httpCapsuleMcp`, `entryFromReply`, `collectEntries`, `sampleIndexes`, `runMemory`, and `nodeCapsuleFs`; `packages/cli/src/index.ts` calls `runMemory`, `httpCapsuleMcp`, and `nodeCapsuleFs`.
- `packages/cli/src/consistency.ts` exports `CONSISTENCY_USAGE`, `consistencyRunnerArgs`, `ConsistencyDeps`, and `runConsistency`; `packages/cli/src/ledger.ts` exports `LEDGER_USAGE`, `ledgerRunnerArgs`, `LedgerDeps`, and `runLedger`; `packages/cli/src/index-archive.ts` exports `INDEX_ARCHIVE_USAGE`, `INDEX_ARCHIVE_SUBCOMMANDS`, `indexArchiveRunnerArgs`, `IndexArchiveDeps`, and `runIndexArchive`. All three are called from `packages/cli/src/index.ts`.
- `packages/cli/src/docs.ts` exports `USAGE`, `MAX_PAGE_BYTES`, `DEFAULT_TIMEOUT_MS`, `docsTimeout`, `normalizePath`, `DocsDeps`, and `runDocs`. `packages/cli/src/docs/feedback.ts` exports `FEEDBACK_USAGE`, `FeedbackDeps`, `FeedbackArgs`, `parseFeedbackArgs`, `feedbackBody`, and `runDocsFeedback`. `packages/cli/src/docs/ingest-all.ts` exports `INGEST_ALL_USAGE`, `IngestAllDeps`, and `runDocsIngestAll`. `packages/cli/src/docs/doc-refresh.ts` exports `DOCS_DOC_REFRESH_USAGE`, `DocsDocRefreshDeps`, and `runDocsDocRefresh`.
- `packages/cli/src/events.ts` exports `EVENTS_USAGE`, `EventsDeps`, and `runEvents`; `packages/cli/src/insights.ts` exports `INSIGHTS_USAGE`, `InsightsDeps`, and `runInsights`; `packages/cli/src/guards.ts` exports `JsonObject`, `isRecord`, `PayloadParse`, `parseEmitPayload`, `driftExitCode`, `EvidenceNode`, `EvidenceParse`, and `parseEvidenceBundle`.

## Contracts

- `parseArgs` in `packages/cli/src/args.ts` keeps unknown keys, maps a following non-`--` word as the value, otherwise maps `true`; `str` returns only strings, and `list` splits on `,;\n`, trims, drops empties, and returns `undefined` for no items.
- `parseCapsuleArgs` in `packages/cli/src/capsule.ts` throws `CapsuleUsageError` for unknown subcommands or flags, duplicates, missing values, extra positionals, invalid surfaces, malformed `--since`, or out-of-range `--limit`; `runMemory` converts that to exit 2. `collectEntries` deduplicates by id, applies session/repo/since filters locally, and sets `truncated` or `scanCapped` at `limit` or `MAX_SCANNED_ENTRIES`.
- `nodeCapsuleFs` in `packages/cli/src/capsule.ts` reads only regular files within a byte limit and creates outputs with `wx` and the caller-supplied mode; `commandExport` and `commandRedact` pre-check existence or input/output identity and return 1 or 2 on refusal.
- `consistencyRunnerArgs`, `ledgerRunnerArgs`, and `indexArchiveRunnerArgs` return `null` for unknown subcommands, disallowed flags, or wrong positional counts; their `run*` wrappers print usage and return 2 without spawning. `runConsistency` maps non-0..3 runner statuses to 3.
- `packages/cli/src/docs.ts` returns 1 before posting when required values are missing or flag-valued, no token exists, `vmGuest` is true, the normalized path escapes, the file is a symlink or non-file, or size exceeds `MAX_PAGE_BYTES`. `packages/cli/src/docs/feedback.ts` returns 2 from `parseFeedbackArgs` for missing positionals or bad `--session`, and 1 when no token exists or the response is not ok.
- `packages/cli/src/guards.ts` returns `invalid-json`, `not-object`, or `malformed` results rather than casting unchecked JSON; `driftExitCode` returns 0 only for `ok:true` or an empty `findings` array.
- In `packages/cli/src/index.ts`, `brief`, `emit`, and `handoff` cases call `process.exit(0)` after the handler, while `verify`, `drift`, `evidence`, and delegated commands exit with the returned code.

## Connections

- `packages/cli/src/index.ts` depends on sibling command modules, `packages/collectors/src/git-context.ts`, `packages/collectors/src/spool.ts`, `packages/collectors/src/emit.ts`, `packages/mcp-server/src/blob-store.ts`, and `@​substrate/evidence`.
- `packages/cli/src/capsule.ts` depends on `packages/mcp-server/src/capsule.ts`, `memory-record.ts`, `memory-verify.ts`, `blob-store.ts`, `redact.ts`, `event.ts`, `types.ts`, and `packages/collectors/src/emit.ts` types.
- `packages/cli/src/docs/doc-refresh.ts` and `packages/cli/src/docs/ingest-all.ts` dynamically import `packages/mcp-server/src/config.ts` and other server modules; `packages/cli/src/guards.ts` imports only the `EvidenceBundle` type from `@​substrate/evidence`.

## Review notes

- Check duplicated validators separately: ISO-instant regexes in `packages/cli/src/capsule.ts` and `packages/cli/src/consistency.ts`, and `normalizePath` in `packages/cli/src/docs.ts` against the server function it names.
- Check exit-code changes in both the command module and the `process.exit` call site in `packages/cli/src/index.ts`, especially 2 for usage and 3 for incomplete verification.
- Check redaction paths in `packages/cli/src/capsule.ts` (`diagnostic`, `safe`) and `packages/cli/src/docs/feedback.ts` (`scrub`, `refusalText`) whenever server text, URLs, or tokens are printed.
- Check injected seams (`CapsuleDeps`, `DocsDeps`, `FeedbackDeps`, `ConsistencyDeps`, `LedgerDeps`, `IndexArchiveDeps`, `EventsDeps`) remain the only network, filesystem, spawn, and clock access in their modules.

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
- `packages/projector/src/dataplane/client.ts`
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
