<!-- openwiki:v1 {"module":"packages/cli/src (1/2)","sourcesHash":"889b00a5d4d74dd3e0c7be282966b4f646e678200d69747c5683bdd43f12f440","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/cli/src/args.ts","packages/cli/src/capsule.ts","packages/cli/src/consistency.ts","packages/cli/src/docs.ts","packages/cli/src/docs/doc-refresh.ts","packages/cli/src/docs/feedback.ts","packages/cli/src/docs/ingest-all.ts","packages/cli/src/events.ts","packages/cli/src/guards.ts","packages/cli/src/index-archive.ts","packages/cli/src/index.ts","packages/cli/src/insights.ts","packages/cli/src/ledger.ts"]} -->
# packages/cli/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/cli/src` implements the `substrate` command-line entry point, its per-command argument parsers, and the adapters that call HTTP endpoints or spawn server-package runners.

## Interface

- `packages/cli/src/args.ts` exports `Args`, `parseArgs`, `str`, and `list`; `parseArgs` is used by `packages/cli/src/index.ts`, `packages/cli/src/docs.ts`, `packages/cli/src/docs/doc-refresh.ts`, `packages/cli/src/docs/ingest-all.ts`, and `packages/cli/src/insights.ts`, while several stricter commands hand-roll parsing instead.
- `packages/cli/src/index.ts` has no exports shown; its top-level switch dispatches `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, `evidence`, `lessons`, `skills`, `docs`, `index`, `worktree`, `ledger`, `spool`, `consistency`, `reconcile`, `memory`, `session`, `steer`, `corpus`, `plugins`, `events`, `insights`, and `warehouse`, inlining handlers for `brief`, `emit`, `run`, `verify`, `drift`, `handoff`, `evidence`, `index`, and `reconcile`.
- `packages/cli/src/capsule.ts` exports `parseCapsuleArgs`, `runMemory`, `httpCapsuleMcp`, `nodeCapsuleFs`, `collectEntries`, `entryFromReply`, `sampleIndexes`, limit constants, `CAPSULE_USAGE`, and the `CapsuleMcp`/`CapsuleFs`/`CapsuleDeps` ports; `runMemory` is called only from the `memory` case in `packages/cli/src/index.ts`.
- `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, and `packages/cli/src/index-archive.ts` export `consistencyRunnerArgs`/`runConsistency`, `ledgerRunnerArgs`/`runLedger`, and `indexArchiveRunnerArgs`/`runIndexArchive`, each converting CLI words to runner argv via an injected `spawn`.
- `packages/cli/src/docs.ts` exports `runDocs`, `normalizePath`, `docsTimeout`, `MAX_PAGE_BYTES`, `DEFAULT_TIMEOUT_MS`, and `USAGE`; `packages/cli/src/docs/feedback.ts` exports `runDocsFeedback`, `parseFeedbackArgs`, and `feedbackBody`; `packages/cli/src/docs/ingest-all.ts` exports `runDocsIngestAll`; `packages/cli/src/docs/doc-refresh.ts` exports `runDocsDocRefresh`.
- `packages/cli/src/events.ts` exports `runEvents`; `packages/cli/src/insights.ts` exports `runInsights`; `packages/cli/src/guards.ts` exports `isRecord`, `parseEmitPayload`, `driftExitCode`, `parseEvidenceBundle`, and the `PayloadParse`/`EvidenceParse`/`EvidenceNode` types, used by `packages/cli/src/index.ts` for `emit`, `drift`, and `evidence`.

## Contracts

- `parseArgs` in `packages/cli/src/args.ts` keeps unknown keys, treats a `--flag` followed by another `--` word or by nothing as `true`, and otherwise consumes the next word as the value; `str` returns `undefined` for `true`/`undefined`, and `list` splits on commas, semicolons, and newlines, returning `undefined` for an empty result.
- `parseCapsuleArgs` in `packages/cli/src/capsule.ts` rejects unknown subcommands, unknown or duplicated flags, `--flag=value` forms, missing values, and stray positionals with `CapsuleUsageError`; `runMemory` maps that to exit 2. It validates `--surface` against `SURFACES`, `--limit` to 1..`MAX_LIMIT`, `--since` against an ISO-instant pattern plus `Date.parse`, `--ids` to at most `MAX_REDACT_IDS` deduplicated ids, and text fields for length and control characters.
- `packages/cli/src/capsule.ts` creates outputs through `CapsuleFs.writeNew`; `nodeCapsuleFs` opens with `wx` and mode `0600`, refuses non-regular or oversized reads in `readBytes`, and unlinks a partially written file after a write error. Export returns 1 when entries were skipped, when the store digest differs from the capsule digest, or when storing fails after the file was written; truncated and scan-capped exports only print warnings. Verify returns 1 on an invalid capsule or an anchor status of `hash-mismatch`, `anchor-mismatch`, or `capsule-differs`, and 3 when any anchor lookup is `unavailable`. Redact returns 2 when `--out` resolves to the input path and 0 with no file written when every named record is already a tombstone. `recordNote` returns a “NOT RECORDED” line instead of throwing when `emit` does not store.
- `consistencyRunnerArgs`, `ledgerRunnerArgs`, and `indexArchiveRunnerArgs` return `null` for unknown subcommands, flags, duplicated flags, or misplaced positionals, and their runners print usage and return 2; `runConsistency` passes through statuses 0..3 and converts any other status to 3. `runIndexArchive` also returns 2 for `restore` with neither `--scratch` nor a non-empty `SUBSTRATE_INDEX_SCRATCH_URL`.
- `runDocs` in `packages/cli/src/docs.ts` returns 2 for a non-`ingest` subcommand, 1 for unknown or valueless flags, missing dataset/path/source-url, missing token, `vmGuest`, a path escaping via `normalizePath`, a symlink, a non-regular file, or a file over `MAX_PAGE_BYTES` checked from `lstat` before reading. `runDocsFeedback` returns 2 from `parseFeedbackArgs` errors, 1 with nothing posted when no token is set, and 1 on non-2xx, timeout, or network failure. `runDocsIngestAll` and `runDocsDocRefresh` return 2 when `invokedFromCli` is false.
- `runEvents` in `packages/cli/src/events.ts` returns 2 unless `--from` and `--to` are each given once as positive safe integers with `from <​= to`, and only `--dry-run`/`--json` appear otherwise. In `packages/cli/src/guards.ts`, `driftExitCode` returns 1 for unparseable or non-report bodies, and `parseEvidenceBundle` returns `invalid-json` or `malformed` with the first validator failure path.

## Connections

- `packages/cli/src/index.ts` imports from `../../collectors/src/emit.ts`, `../../collectors/src/git-context.ts`, `../../collectors/src/spool.ts`, `../../mcp-server/src/blob-store.ts`, `@​substrate/evidence`, and sibling CLI modules including `token.ts`, `lessons.ts`, `skills.ts`, `spool.ts`, `warehouse.ts`, `migration-health.ts`, `plugins.ts`, `session/*`, `steer/index.ts`, `corpus/index.ts`, and `worktree/*`, whose contents are not shown here.
- `packages/cli/src/capsule.ts` depends on `../../mcp-server/src/capsule.ts`, `memory-record.ts`, `memory-verify.ts`, `redact.ts`, `event.ts`, `types.ts`, and `blob-store.ts`, plus `../../collectors/src/emit.ts` types; all network, filesystem, store, emit, clock, and output access arrives through `CapsuleDeps`.
- `packages/cli/src/docs/doc-refresh.ts` and `packages/cli/src/docs/ingest-all.ts` dynamically import `../../../mcp-server/src/config.ts`, `service.ts`, `docs-datasets.ts`, `docs-allmarkdown.ts`, and planning modules, and use `@​substrate/corpus` and `../corpus/*`; `packages/cli/src/docs/feedback.ts` imports `redact`/`redactKnown` from `../../../mcp-server/src/redact.ts`.

## Review notes

- Check that any new flag is handled consistently across the loose `parseArgs` path and the strict parsers in `packages/cli/src/capsule.ts`, `packages/cli/src/consistency.ts`, `packages/cli/src/ledger.ts`, `packages/cli/src/index-archive.ts`, `packages/cli/src/events.ts`, and `packages/cli/src/docs/feedback.ts`, especially duplicated flags, `--flag=value`, and values beginning with `--`.
- Check exit-code changes against each command's existing mapping, since the same numeric code carries different meanings per command and `packages/cli/src/index.ts` forces 0 for `brief`, `emit`, and `handoff`.
- Check secret handling in `packages/cli/src/capsule.ts` (`diagnostic`, the `secrets` list in `httpCapsuleMcp`) and `packages/cli/src/docs/feedback.ts` (`scrub` applied before bounding) whenever error text, URLs, or tokens change.
- Check that limit, page-size, sampling, and file-mode constants in `packages/cli/src/capsule.ts` and the validators in `packages/cli/src/guards.ts` still match the shapes the code actually reads and renders.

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
