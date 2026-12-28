<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/50)","sourcesHash":"5d9f6244c9983f436980088d9a39decbc34413c95b2b62f00aeec33cb8c81509","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (21/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Hindsight inventory probing, HTIL and huddle operations, shared HTTP helpers, Iceberg lakehouse tooling, and index-archive specifications and freshness checks.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name and bound constants, related types, and `HindsightInventory` with `enabled`, `last()`, `refresh()`, `start()`, `stop()`, `health()`, and `gauges()`.
- `packages/mcp-server/src/htil-settings.ts` exports `htilFromEnv` and `HtilSettings`. `packages/mcp-server/src/htil-bus-run.ts` exports nothing; it executes `ask`, `sweep`, or `queue` from process arguments.
- `packages/mcp-server/src/http-io.ts` exports `MAX_BODY_BYTES`, `DOCS_MAX_BODY_BYTES`, `BodyTooLargeError`, `stderrCause`, `rememberClaim`, `PUBLIC_EDGE_HEADER`, `isProxied`, `isLoopbackRemote`, `readBody`, `send`, `sendJson`, `sendBudgetRefusal`, and `auditRest`.
- `packages/mcp-server/src/huddle.ts` exports huddle actions, limits, `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, and types. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open`, `say`, `close`, and `status`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill`, `DATABEND_LEDGER_EVENTS`, and result types.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, `coerceRow`, and archive types. `packages/mcp-server/src/index-archive-watch.ts` exports `INDEX_ARCHIVE_MEMO_MS`, `IndexArchiveWatch`, `evaluateIndexArchiveSlo`, and status types.

## Contracts

`loadInventoryConfig` treats only `on` as enabled, defaults the interval to 60 seconds, clamps whole-number values to 30–3600, and records warnings for invalid values. `HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, and reuses a report younger than its memo period unless forced. Its probe deduplicates configured banks, caps them at 16, uses one `AbortSignal.timeout` for listing, stats, and config calls, and marks later banks `skipped` after breaker opening, abort, or a network, timeout, server, or rate-limit error. A bank absent from a truncated listing remains `present: null` unless stats settles it; drift lists are deduplicated, sanitized by `safeBankName`, capped at 20 names each, and aggregate omitted names in `more`. Gauges omit banks not known present, failed reports, and null measurements.

`htil-bus-run.ts` exits 2 for malformed usage or missing required configuration, runs migrations before dispatch, and exits 1 when any event emission fails. `readBody` throws `BodyTooLargeError` once accumulated bytes exceed its cap. `auditRest` returns the denial for key `"null"`; an unexpected audit exception is logged through `stderrCause`, counted as denied or allowed according to `auditMode(tool)`, and converted to a denial only for fail-closed tools.

`HuddleRunner` serializes work per graph through promise lanes. `say` records its turn before posting; `close` records closure before delivery unless closure already exists. `foldHuddle` selects the newest valid opened note, deduplicates turns and wake receipts by turn number, derives `woken` only from non-opener, non-guest participant turn notes, and removes guest surfaces from wake lines. `huddleDue` returns `deadline` once the deadline is reached, otherwise `turn-limit` when turns reach `max_turns`.

`writePeriod` appends events only after `verifyPeriod` succeeds and appends the period row afterward. `exportRecallDay` throws for a day not yet ended or a failed page and appends only after all pages are collected. `chainParity` rejects an invalid database identifier or day and returns `null` if any queried count is not a safe integer. `tableSpec` throws for a non-whitelisted table; `coerceRow` requires exactly the exported keys in order and validates each column type; `rowKey` throws when a key is neither string nor number. `IndexArchiveWatch.read` memoizes successful and failed reads, shares one in-flight refresh, tries at most five snapshot manifests, and requires every listed archive table file to exist with its manifest-recorded size.

## Connections

`packages/mcp-server/src/hindsight-inventory.ts` depends on `./planes/hindsight.ts` and timer and deadline helpers from `./recall-snapshot.ts`. `packages/mcp-server/src/htil-bus-run.ts` depends on `./config.ts`, `./greptime.ts`, `./loop-htil-bus.ts`, and `./service.ts`; `packages/mcp-server/src/htil-settings.ts` and `packages/mcp-server/src/huddle.ts` use `./env-flag.ts`. `packages/mcp-server/src/http-io.ts` depends on `@​substrate/audit`, `./admission.ts`, `./observe.ts`, `./redact.ts`, and `./types.ts`. Huddle code depends on `./room-wake.ts`, `./types.ts`, and `@​continuum/kernel`. Iceberg code depends on S3/R2 stores, configuration, Greptime, ledger-period archive code, and modules under `./planes/`. `packages/mcp-server/src/index-archive-watch.ts` depends on Node filesystem APIs, `zod`, and `./index-archive-spec.ts`.

## Review notes

Check changes to inventory caps, memo and deadline handling, halting error kinds, and truncated-listing presence logic together. Check guest filtering in `HuddleRunner.receipt`, `foldHuddle`, replies, and `status`, since those paths separately suppress guest identities and counts. Preserve `auditRest` denial propagation and its fail-open/fail-closed exception branch. For archive changes, review `ARCHIVE_TABLES` column order, keys, withheld columns, placeholders, and `schemaHash` as one contract, and confirm `IndexArchiveWatch` still derives file names only from `ARCHIVE_TABLE_NAMES`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/hindsight-inventory.ts`
- `packages/mcp-server/src/htil-bus-run.ts`
- `packages/mcp-server/src/htil-settings.ts`
- `packages/mcp-server/src/http-io.ts`
- `packages/mcp-server/src/huddle-run.ts`
- `packages/mcp-server/src/huddle.ts`
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`
- `packages/mcp-server/src/iceberg-lakehouse-support.ts`
- `packages/mcp-server/src/iceberg-lakehouse.ts`
- `packages/mcp-server/src/index-archive-spec.ts`
- `packages/mcp-server/src/index-archive-watch.ts`
