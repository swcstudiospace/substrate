<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/52)","sourcesHash":"40fe0404767eda7b8b9ff02c5c60011a7cbf52c0d27d773fe2d3f4b5fcd850e7","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/hindsight-fake.ts","packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (22/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides Hindsight test doubles and inventory, HTIL and huddle operation, shared HTTP helpers, operator lakehouse access, and index-archive schemas and freshness checks.

## Interface

- `packages/mcp-server/src/hindsight-fake.ts` exports `RecordedRequest`, `FakeBank`, and `HindsightFake`, whose injected `fetch`, `seed`, `recalls()`, and `retainBodies()` serve bank, config, stats, document, retain, and recall routes while recording method, path, body, and whether an `authorization` header was present.
- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, report and gauge types, gauge names, bounds, and `HindsightInventory` with `refresh`, `start`, `stop`, `last`, `health`, and `gauges`.
- `packages/mcp-server/src/htil-bus-run.ts` is an executable with `ask --file`, `sweep`, and `queue [--project]` commands; it exports nothing. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`.
- `packages/mcp-server/src/http-io.ts` exports body limits, `BodyTooLargeError`, `stderrCause`, `rememberClaim`, `isProxied`, `isLoopbackRemote`, `readBody`, `send`, `sendJson`, `sendBudgetRefusal`, and `auditRest`.
- `packages/mcp-server/src/huddle.ts` exports huddle actions, limits, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, and `huddleCount`. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open`, `say`, `close`, and `status`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `loadPolarisSettings`, `createPolarisS3Client`, and `PolarisTokenSource`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, and `restoreDrill`; `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch`, `evaluateIndexArchiveSlo`, and their status types.

## Contracts

`HindsightFake` returns 500 for unrouted paths, 404 for unknown banks or documents, 400 for retain bodies without a non-empty `items` array or an item without a non-empty string `document_id`, and 400 for recall bodies without a non-empty string `query`. While `failRecallWith`, `failRetainWith`, or `failListWith` is set, the corresponding operation returns that status. Retain replaces an existing memory with the same `document_id`; recall returns copies of stored memories.

`HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, and reuses a probe younger than `memoMs` unless `force` is set. A probe uses one `AbortSignal.timeout(budgetMs)`, marks a configured bank absent only from an untruncated listing or a `not-found` stats result, halts further per-bank calls after `network`, `timeout`, `server`, or `rate-limit` errors, and bounds each drift list through `dedupeBounded`.

`readBody` throws `BodyTooLargeError` once accumulated bytes exceed the supplied cap. `auditRest` returns the denial for key `null`; on an unexpected audit exception it records `denied` and returns a denial when `auditMode(tool)` is `fail-closed`, otherwise records `allowed` and returns `null`.

`HuddleRunner` serialises work per `graphId` through `lane`. `open`, `say`, and `close` return 503 when notes cannot be read or a required note is not stored; `mine` returns 404 for a mismatched huddle, 403 for a non-participant, and 409 for a closed huddle except a repeat close by its closer. `say` stores its turn note before posting. `foldHuddle` ignores malformed opened notes, deduplicates turns and wake receipts by turn number, and excludes the opener and guest surfaces from `turned_by`.

`openLakehouse` returns `null` when Iceberg is off or has no catalog URL, and a string naming a missing setting when the archive bucket or R2 settings are absent. `loadPolarisSettings` returns `null` without a client ID and throws `PlaneConfigError` when a required companion is empty. `writePeriod` appends only after `verifyPeriod` succeeds and writes events before the period row. `exportRecallDay` throws unless the UTC day has ended. `tableSpec` throws for a table outside `ARCHIVE_TABLES`; `coerceRow` rejects records whose keys differ from exported columns and values that do not match column types. `IndexArchiveWatch.read` never throws and counts only snapshots whose manifest parses and whose listed data files exist with matching sizes.

## Connections

`packages/mcp-server/src/hindsight-inventory.ts` calls `bankConfig`, `bankStats`, and `listBanks` from `packages/mcp-server/src/planes/hindsight.ts` and deadline helpers from `packages/mcp-server/src/recall-snapshot.ts`. `packages/mcp-server/src/huddle-run.ts` depends on `packages/mcp-server/src/huddle.ts`, `packages/mcp-server/src/room-wake.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/htil-bus-run.ts` builds on `loadConfig`, `GreptimeClient`, and `Substrate`. The lakehouse files depend on `packages/mcp-server/src/planes/iceberg.ts`, ledger archive modules, S3 blob storage, config loaders, and Polaris or R2 clients. `packages/mcp-server/src/index-archive-watch.ts` depends on `ARCHIVE_TABLE_NAMES` from `packages/mcp-server/src/index-archive-spec.ts`.

## Review notes

Check route parity and recorded shapes when `HindsightFake` changes, especially bank-prefix parsing, pagination, document replacement, and abort handling for delayed and deaf recalls. Check that inventory bank labels still come only from configured names, that `present: null` is never treated as missing, and that breaker or deadline halting still bounds calls. Check huddle guest filtering, lane ordering, note-before-post ordering, and repeat-close behaviour together in `packages/mcp-server/src/huddle.ts` and `packages/mcp-server/src/huddle-run.ts`. Check lakehouse credential selection, token refresh, verification-before-append, and drill write refusal. Check any archive column change against `ARCHIVE_TABLES`, `schemaHash`, placeholders for withheld columns, and manifest validation in `packages/mcp-server/src/index-archive-watch.ts`.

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

- `packages/mcp-server/src/hindsight-fake.ts`
- `packages/mcp-server/src/hindsight-inventory.ts`
- `packages/mcp-server/src/htil-bus-run.ts`
- `packages/mcp-server/src/htil-settings.ts`
- `packages/mcp-server/src/http-io.ts`
- `packages/mcp-server/src/huddle-run.ts`
- `packages/mcp-server/src/huddle.ts`
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`
- `packages/mcp-server/src/iceberg-lakehouse-polaris.ts`
- `packages/mcp-server/src/iceberg-lakehouse-support.ts`
- `packages/mcp-server/src/iceberg-lakehouse.ts`
- `packages/mcp-server/src/index-archive-spec.ts`
- `packages/mcp-server/src/index-archive-watch.ts`
