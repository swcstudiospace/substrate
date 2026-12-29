<!-- openwiki:v1 {"module":"packages/cli/src (1/3)","sourcesHash":"bf50ec6ffa2671d34a4df167eb5a970f0cda5a01bb91a3eb3f06c2fb0c652512","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the `substrate` command-line entry point and its per-command argument parsing, validation, and dispatch logic in `packages/cli/src`.

## Interface (exported names and what calls them)

- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`; it is imported by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, `packages/cli/src/insights.ts`, `packages/cli/src/index-archive.ts`, and `packages/cli/src/ledger.ts`.
- `packages/cli/src/index.ts` exports nothing shown; at import time it reads `process.argv`, calls `parseArgs`, and dispatches to internal `cmdBrief`, `cmdEmit`, `cmdRun`, `cmdVerify`, `cmdDrift`, `cmdHandoff`, `cmdEvidence`, `cmdIndex`, `cmdLedger`, `cmdConsistency`, and `cmdReconcile`, or to imported runners such as `runDocs`, `runDocsFeedback`, `runDocsIngestAll`, `runDocsDocRefresh`, `runLessons`, `runSkills`, `runMemory`, `runConsistency`, `runEvents`, `runInsights`, `runWorktree`, `runSpool`, `runSession`, `runSteer`, `runCorpus`, `runPlugins`, and `runWarehouse`.
- `packages/cli/src/capsule.ts` exports `DEFAULT_LIMIT`, `MAX_LIMIT`, `PAGE_SIZE`, `MAX_SCANNED_ENTRIES`, `MAX_ANCHOR_SAMPLE`, `MAX_REDACT_IDS`, `CAPSULE_PRODUCER`, `CAPSULE_USAGE`, `CapsuleUsageError`, `parseCapsuleArgs`, `CapsuleMcpError`, `httpCapsuleMcp`, `entryFromReply`, `collectEntries`, `sampleIndexes`, `runMemory`, and `nodeCapsuleFs`, plus `CapsuleMcp`, `CapsuleFs`, and `CapsuleDeps` types; `packages/cli/src/index.ts` calls `runMemory`, `httpCapsuleMcp`, and `nodeCapsuleFs`.
- `packages/cli/src/consistency.ts` exports `CONSISTENCY_USAGE`, `consistencyRunnerArgs`, and `runConsistency`; `packages/cli/src/ledger.ts` exports `LEDGER_USAGE`, `ledgerRunnerArgs`, and `runLedger`; `packages/cli/src/index-archive.ts` exports `INDEX_ARCHIVE_USAGE`, `INDEX_ARCHIVE_SUBCOMMANDS`, `indexArchiveRunnerArgs`, and `runIndexArchive`; all three are called from `packages/cli/src/index.ts`.
- `packages/cli/src/docs.ts` exports `USAGE`, `MAX_PAGE_BYTES`, `DEFAULT_TIMEOUT_MS`, `docsTimeout`, `normalizePath`, and `runDocs`; `packages/cli/src/docs/feedback.ts` exports `FEEDBACK_USAGE`, `parseFeedbackArgs`, `feedbackBody`, and `runDocsFeedback`; `packages/cli/src/docs/ingest-all.ts` exports `INGEST_ALL_USAGE` and `runDocsIngestAll`; `packages/cli/src/docs/doc-refresh.ts` exports `DOCS_DOC_REFRESH_USAGE` and `runDocsDocRefresh`; `packages/cli/src/events.ts` exports `EVENTS_USAGE` and `runEvents`; `packages/cli/src/insights.ts` exports `INSIGHTS_USAGE` and `runInsights`; each is called from `packages/cli/src/index.ts`.
- `packages/cli/src/guards.ts` exports `isRecord`, `parseEmitPayload`, `driftExitCode`, and `parseEvidenceBundle`, plus `JsonObject`, `PayloadParse`, `EvidenceNode`, and `EvidenceParse` types; `packages/cli/src/index.ts` calls the three functions.

## Contracts (invariants and failure behaviour the code enforces)

- `parseArgs` in `packages/cli/src/args.ts` keeps unknown keys, maps `--key value` to a string and a bare `--key` or trailing `--key` to `true`, and skips words not starting with `--`; `str` returns only strings and `list` splits on commas, semicolons, and newlines, returning `undefined` for empty results.
- `parseCapsuleArgs` in `packages/cli/src/capsule.ts` throws `CapsuleUsageError` for an unknown subcommand, unknown, duplicate, or value-less flags, `--flag=value` forms, extra positionals, unknown `--surface`, oversized or control-character values, bad `--limit`, and non-ISO `--since`; `runMemory` maps that to exit `2`, `CapsuleMcpError` and `CapsuleError` paths to `1`, and incomplete anchor checks to `3`.
- `packages/cli/src/capsule.ts` refuses an existing export or redact output, requires redact input and output to differ, creates output via `writeNew`, and `nodeCapsuleFs` opens with `wx` and the passed mode, rejects non-regular or oversize files on read, and unlinks a partial file after a failed write; `collectEntries` deduplicates by entry `id`, stops at `limit`, `MAX_SCANNED_ENTRIES`, or a non-advancing or malformed cursor, and throws `CapsuleMcpError` with kind `unreachable`, `refused`, or `invalid` from `httpCapsuleMcp`.
- `consistencyRunnerArgs`, `ledgerRunnerArgs`, and `indexArchiveRunnerArgs` return `null` for unknown subcommands, flags, missing or duplicate positionals, and, for consistency, `--repair-orphans` or `--server-stopped` without `--repair`; their `run*` wrappers print usage and return `2` on `null`, and `runConsistency` maps any spawn status outside `0..3` to `3`.
- `packages/cli/src/docs.ts` returns `2` for a non-`ingest` subcommand and `0` for `--help`, and its ingest path returns `1` for unknown flags, value-less value flags, missing required fields, missing token, `vmGuest`, a path escaping via `normalizePath`, a symlink, a non-regular file, a file over `MAX_PAGE_BYTES`, `401`/`403`, other non-ok responses, network errors, and malformed replies.
- `parseFeedbackArgs` in `packages/cli/src/docs/feedback.ts` returns a usage result for missing or extra positionals, unknown flags, and a value-less `--session`, and `runDocsFeedback` returns `2` for that, `1` for missing token, timeout, network error, and non-ok responses, and `0` only on an ok response.
- `runDocsIngestAll` in `packages/cli/src/docs/ingest-all.ts` and `runDocsDocRefresh` in `packages/cli/src/docs/doc-refresh.ts` return `2` when `invokedFromCli` is false; ingest-all also returns `2` for unknown or value-less flags, `--apply` with `--dry-run`, missing `--state-dir`, and an unknown `--group`.
- `runEvents` in `packages/cli/src/events.ts` returns `2` unless the subcommand is `replay` and `--from` and `--to` are present once each as positive safe integers with `from <​= to`, with only `--dry-run` and `--json` otherwise allowed.
- `packages/cli/src/guards.ts` returns `invalid-json` or `not-object` from `parseEmitPayload`, returns `1` from `driftExitCode` for non-JSON, non-object, and non-clean reports, and returns `invalid-json` or `malformed` with a field path from `parseEvidenceBundle` when the bundle or its `node` member fails the hand-written validators, including finite-number and `http(s)` URL checks.
- In `packages/cli/src/index.ts`, `brief`, `emit`, and `handoff` are followed by `process.exit(0)`, while `verify`, `drift`, `evidence`, and the dispatched runners return their computed codes to `process.exit`; `cmdEvidence` returns `1` for broken or unverifiable chains, ambiguous audit attribution, unverified anchors, breached SLOs, and a missing or errored requested node artifact.

## Connections (what it depends on)

- `packages/cli/src/index.ts` depends on `@​substrate/evidence`, `packages/collectors/src/git-context.ts`, `packages/collectors/src/spool.ts`, `packages/collectors/src/emit.ts`, `packages/mcp-server/src/blob-store.ts`, Node `fs`, `os`, `path`, and `child_process`, and sibling CLI modules for tokens, lessons, skills, ledger, worktree, spool, migration health, warehouse, events, session, steer, corpus, consistency, capsule, plugins, and insights.
- `packages/cli/src/capsule.ts` depends on Node `fs/promises` and `path`, `packages/collectors/src/emit.ts` types, and `packages/mcp-server/src/redact.ts`, `event.ts`, `memory-record.ts`, `capsule.ts`, `blob-store.ts`, `memory-verify.ts`, and `types.ts`; it performs no direct store access in the shown code and calls injected `CapsuleDeps.mcpFor`, `fs`, `openStore`, and `emit`.
- `packages/cli/src/docs/ingest-all.ts` and `packages/cli/src/docs/doc-refresh.ts` dynamically import `packages/mcp-server/src/config.ts` and other server modules; `doc-refresh.ts` also imports `@​substrate/corpus` and sibling corpus modules under `packages/cli/src/corpus/`.
- `packages/cli/src/docs.ts` uses synchronous Node `fs` and `path`; `packages/cli/src/docs/feedback.ts` imports `redact` and `redactKnown` from `packages/mcp-server/src/redact.ts`; `packages/cli/src/guards.ts` imports only the `EvidenceBundle` type from `@​substrate/evidence`.
- `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, and `packages/cli/src/index-archive.ts` spawn no process themselves; `packages/cli/src/index.ts` supplies `spawn` callbacks that run runner files under `packages/mcp-server/src/` with `process.env`, and `runEvents` in `packages/cli/src/events.ts` spawns `scripts/fabric-replay.ts` by default.

## Review notes (what to check when it changes)

- Check every new or renamed flag against all three layers that touch it: the permissive `parseArgs` in `packages/cli/src/args.ts`, the per-command allowlists and value checks, and the runner-argv builders that reorder or drop flags.
- Check exit-code changes per command, especially the `0`/`1`/`2`/`3` distinctions in `packages/cli/src/capsule.ts`, `packages/cli/src/consistency.ts`, `packages/cli/src/index.ts`, and any hook-adjacent path that currently forces `process.exit(0)`.
- Check secret and URL handling in `httpCapsuleMcp` in `packages/cli/src/capsule.ts` and the scrub-then-slice order in `packages/cli/src/docs/feedback.ts` whenever diagnostics, headers, or error text change.
- Check path handling together: `normalizePath` in `packages/cli/src/docs.ts`, exclusive creation in `nodeCapsuleFs`, input/output identity and size limits in `packages/cli/src/capsule.ts`, and symlink and real-path handling in `packages/cli/src/docs.ts`.
- Check validators in `packages/cli/src/guards.ts` against the fields actually read by renderers and exit-status logic in `packages/cli/src/index.ts`, and check pagination, filtering, and cursor handling in `collectEntries` when `memory_search` reply shapes change.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/hook.ts`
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
- `packages/mcp-server/src/delta-resident.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane/client.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-operations.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`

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
