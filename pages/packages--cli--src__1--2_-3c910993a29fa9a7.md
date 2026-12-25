<!-- openwiki:v1 {"module":"packages/cli/src (1/2)","sourcesHash":"7df257703f2215b408d6684dd8c909303a4ad79c0633477fa782ab01a7034989","sourceSha":"e90eb437851a2ea3da486d3f3f1f1945342d4024","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the `substrate` CLI: argument parsing, top-level dispatch, and the client, file, and runner-spawning logic for its subcommands.

## Interface

- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`; it is imported by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, `packages/cli/src/insights.ts`, `packages/cli/src/index-archive.ts`, and `packages/cli/src/ledger.ts`.
- `packages/cli/src/index.ts` has no exports; on load it parses `process.argv` and dispatches `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, `evidence`, `lessons`, `skills`, `docs`, `index`, `worktree`, `ledger`, `spool`, `consistency`, `reconcile`, `memory`, `session`, `steer`, `corpus`, `plugins`, `events`, `insights`, and `warehouse`.
- `packages/cli/src/capsule.ts` exports limits, `CAPSULE_USAGE`, `parseCapsuleArgs`, `CapsuleUsageError`, `CapsuleMcpError`, `entryFromReply`, `collectEntries`, `httpCapsuleMcp`, `sampleIndexes`, `runMemory`, `nodeCapsuleFs`, and dependency interfaces; `packages/cli/src/index.ts` calls `runMemory` for `memory`.
- `packages/cli/src/consistency.ts` exports `consistencyRunnerArgs` and `runConsistency`; `packages/cli/src/index-archive.ts` exports `indexArchiveRunnerArgs` and `runIndexArchive`; `packages/cli/src/ledger.ts` exports `ledgerRunnerArgs` and `runLedger`; all three are called from `packages/cli/src/index.ts` with an injected `spawn`.
- `packages/cli/src/docs.ts` exports `runDocs`, `docsTimeout`, `normalizePath`, `MAX_PAGE_BYTES`, and `DEFAULT_TIMEOUT_MS`. `packages/cli/src/docs/feedback.ts` exports `parseFeedbackArgs`, `feedbackBody`, and `runDocsFeedback`. `packages/cli/src/docs/ingest-all.ts` exports `runDocsIngestAll`; `packages/cli/src/docs/doc-refresh.ts` exports `runDocsDocRefresh`; `packages/cli/src/index.ts` dispatches each under `docs`.
- `packages/cli/src/events.ts` exports `runEvents`; `packages/cli/src/insights.ts` exports `runInsights`; `packages/cli/src/guards.ts` exports `isRecord`, `parseEmitPayload`, `driftExitCode`, and `parseEvidenceBundle`, used by `packages/cli/src/index.ts` for `emit`, `drift`, and `evidence`.

## Contracts

- `parseArgs` in `packages/cli/src/args.ts` skips words not starting with `--`, assigns `true` when no value follows, otherwise consumes the next word; `str` returns only string values and `list` splits on commas, semicolons, and newlines, returning `undefined` for empty results.
- Stricter parsers reject rather than pass through: `parseCapsuleArgs` rejects unknown, duplicated, valueless, and positional arguments; `consistencyRunnerArgs`, `ledgerRunnerArgs`, and `indexArchiveRunnerArgs` return `null` for disallowed grammar, and their runners then print usage and return `2`.
- `packages/cli/src/capsule.ts` caps export at `MAX_LIMIT`, scanning at `MAX_SCANNED_ENTRIES`, anchor samples at `MAX_ANCHOR_SAMPLE`, and redact IDs at `MAX_REDACT_IDS`; `collectEntries` throws `CapsuleMcpError` on malformed pages or non-advancing cursors and de-duplicates by entry ID.
- `nodeCapsuleFs` in `packages/cli/src/capsule.ts` reads only regular files within a byte limit and creates outputs with exclusive `wx` creation; an `EEXIST` result leaves the existing path untouched and returns exit `1`.
- `packages/cli/src/guards.ts` returns `1` from `driftExitCode` for non-JSON or non-report bodies, and `parseEvidenceBundle` returns `invalid-json` or `malformed` results instead of returning an unvalidated bundle.
- `packages/cli/src/index.ts` calls `process.exit(0)` after `brief`, `emit`, and `handoff` regardless of their internal outcome reporting, while `verify`, `drift`, and `evidence` return `1` on unreachable servers, broken or unverifiable chains, ambiguous audit attribution, unverified anchors, or breached SLO summaries.

## Connections

- `packages/cli/src/index.ts` imports from `packages/mcp-server/src/blob-store.ts`, `packages/collectors/src/emit.ts`, `packages/collectors/src/git-context.ts`, `packages/collectors/src/spool.ts`, and sibling CLI modules, and uses Node `fetch`, `child_process`, `fs`, `os`, and `path` APIs.
- `packages/cli/src/capsule.ts` depends on `packages/mcp-server/src/capsule.ts`, `memory-record.ts`, `memory-verify.ts`, `redact.ts`, `event.ts`, `types.ts`, and `blob-store.ts`, and on `packages/collectors/src/emit.ts` types.
- `packages/cli/src/docs/ingest-all.ts` and `packages/cli/src/docs/doc-refresh.ts` dynamically import `packages/mcp-server/src/config.ts`, `service.ts`, and docs modules inside their run functions; `packages/cli/src/index.ts` spawns runner files under `packages/mcp-server/src/` for `index`, `ledger`, `consistency`, and `reconcile`.

## Review notes

- Check any change to `packages/cli/src/args.ts` against the stricter parsers, since shared permissive parsing and per-command strict parsing coexist.
- Check exit-code changes in every dispatcher and runner wrapper, especially abnormal spawn statuses in `packages/cli/src/consistency.ts` and `packages/cli/src/index.ts`.
- Check that new server fields consumed by `packages/cli/src/index.ts` are validated in `packages/cli/src/guards.ts` or locally before rendering or status decisions.
- Check redaction and truncation order in `packages/cli/src/capsule.ts` and `packages/cli/src/docs/feedback.ts`, and exclusive-create behaviour in `packages/cli/src/capsule.ts` before changing output handling.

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
