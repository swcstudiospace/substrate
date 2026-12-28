<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/50)","sourcesHash":"46c2e74e9fcd0357781ed84ea58cdd74d4c496d0ccefe28ecf23abc7348de8d3","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts"]} -->
# packages/mcp-server/src (10/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the cross-repo operation store, operator consistency checks, dataplane and bank routing, tool-receipt capture, endpoint classification, shared deadlines, Delta rooms, and desktop actions.

## Interface

- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore` implementing `CrossRepoStore` with `create`, `load`, `moveStep`, and `setStatus`; no external caller is shown in the given source.
- `packages/mcp-server/src/cross-resource-run.ts` exports `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, `BackfillRequest`, `ConsistencyArgs`, `ConsistencyStores`, `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, and `openStores`; its `main` runs only under `import.meta.main`, and `runConsistency` calls the injected `ConsistencyStores`.
- `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `CLOUD_STORES`, `TODAY`, `PLACEMENT`, `RECALL_STORES`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, `placeRoute`, and related types; no caller is shown.
- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_GENERATION`, `BANK_TREE`, `SURFACE_EDGE_TARGETS`, `bankLineage`, `treeBankName`, `hierarchyEdges`, `surfaceEdges`, and `treeProblems`; `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory`, and `routeEvent`; `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankSink`, `BankTreeMode`, `BankSinkOptions`, and `BankSinkCounts`, calling `routeEvent`, `routeMemory`, and `bankLineage`; `packages/mcp-server/src/dataplane/bank-provision.ts` exports `planBankTree` and `applyBankTree`, calling `linkBanks` on apply.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `CAPTURE_LIMITS`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `argsKeys`, and `parseToolCallCapture`; `packages/mcp-server/src/dataplane/receipts.ts` exports `captureOf` and `buildToolCallReceipt`, calling them; `packages/mcp-server/src/dataplane/receipts-store.ts` exports `PostgresToolReceiptStore`, `ReceiptWriter`, `ToolReceiptStore`, and `ReceiptCounts`; `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`; `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports `event`, `receiptEvent`, and `memoryEntry` test factories.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`; `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`; `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts` exports `DeltaRooms`, `DeltaError`, `createDeltaRunner`, `trustedExecutable`, `defuseMarkup`, `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, constants including `DELTA_ROOM_MESSAGE_MAX` and `DELTA_ROOM_NOTICE`, and types; `DeltaRooms` provides `admit`, `open`, `post`, `read`, `typedInRoom`, and `watch`; `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread`.
- `packages/mcp-server/src/desktop/actions.ts` exports `EXEC`, `DesktopAction`, `DesktopRunInput`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`; no caller is shown.

## Contracts

- In `packages/mcp-server/src/cross-repo-store.ts`, row values are validated by `textOf`, `memberOf`, and `isoOf`, which throw on non-text, unknown closed-set, or non-timestamp values. `create` inserts operation and steps in one `sql.begin` transaction and returns the existing operation when the insert conflicts; `moveStep` updates only rows whose state is in `from` and returns `moved.length === 1`; `setStatus` throws unless exactly one row updates.
- In `packages/mcp-server/src/cross-resource-run.ts`, `parseConsistencyArgs` returns `{command: "refused"}` for unknown commands, stray options, unfinished periods, out-of-range samples or batch sizes, invalid forget ids, missing backfill planes or ranges, and `--apply` without `--cursor`. `cursorFilePorts.loadCursor` throws when the file's scope differs or parsing fails, and `saveCursor` writes via a temporary file then `renameSync`. `execute` maps reports to `EXIT.clean`, `EXIT.failed`, `EXIT.mismatch`, or `EXIT.usage`; `openStores.backfill` returns fixed strings for unconfigured planes instead of running.
- In `packages/mcp-server/src/dataplane-router.ts`, `routeDataClass` returns `TODAY` unchanged when disabled, authoritative, without a candidate, or when the candidate state is not `"ok"`, otherwise it prepends the candidate and deduplicates it from the tail. `routeRecall` skips stores whose state is not `"ok"` or `"degraded"` when enabled. `placeRoute` filters incoming stores to non-cloud stores named in the class ceiling, falls back to `TODAY` locals when empty, narrows a caller policy to the ceiling residency and stores, and prepends only cloud stores with state `"ok"`; `placementProblem` returns a string for authoritative non-local or local-only naming a cloud store, else `null`.
- In `packages/mcp-server/src/dataplane/bank-provision.ts`, `planBankTree` throws on `treeProblems` output or a failed bank list, records truncated lists, unreadable configs, non-`chunks` modes, missing `"*"` readers, differing missions, and weight mismatches as `drift`, and returns no links when `store` is `null`. `applyBankTree` only ensures missing banks, patches `reflect_mission` for newly created banks, and links missing edges, collecting failures in `failed`.
- In `packages/mcp-server/src/dataplane/bank-sink.ts`, `BankSink.event` and `memory` drop guest-surface items without counting, count restricted or `agent:`-scoped items as `refused`, and withhold items where `redact(text) !== text` for content or metadata. `route` increments `routed` in both modes, counts `dropped` when not `enforce` has no config or the pending map is at capacity, replaces a pending job with the same bank/document key, and `send` increments `retained` or `failed` and calls `forgetEnsuredBank` on a 404.
- In `packages/mcp-server/src/dataplane/contracts.ts`, `parseToolCallCapture` returns `{ok: false, problem}` for unbounded ids or tools, unknown outcomes, unparseable `started_at`, non-finite or out-of-range `duration_ms`, non-sha256 digests, or oversized `args_keys` or summary; `memberForTool` lowercases and prefix-matches; `receiptId` is a truncated sha256 of surface, session, and call id. In `packages/mcp-server/src/dataplane/receipts.ts`, `captureOf` caches per event in a `WeakMap` and returns `null` for non-`tool.call` kinds, wrong actions, or invalid captures; `buildToolCallReceipt` returns `null` without a session.
- In `packages/mcp-server/src/dataplane/receipts-store.ts`, `PostgresToolReceiptStore.insert` runs the hypertable statement through a cached promise with a 60-second retry timestamp after failure, then inserts inside a read-committed transaction holding `pg_advisory_xact_lock` on the receipt id, guarded by `where not exists` and `on conflict do nothing`. `ReceiptWriter.record` drops and counts beyond capacity and counts written or failed completions.
- In `packages/mcp-server/src/db-endpoints.ts`, `parseProxyAllow` and `parseCloudSuffixes` throw naming the variable and entry position for malformed entries. `classifyEndpoint` throws for `hindsight` or `lightrag` when the URL is `null` or yields no host/port target, returns `"direct"` for unset targets, returns `"loopback"` only when not Postgres-redirected and the host is loopback, returns `"cloud-tls"` or `"direct"` for cloud-suffix hosts before consulting the allow list, and returns `"direct"` for redirected URLs not otherwise matched.
- In `packages/mcp-server/src/deadline.ts`, `sharedDeadline` returns the read unchanged when `budgetMs <​= 0`; otherwise each `race` races against one timer that rejects with `DeadlineError`, and `clear` clears that timer.
- In `packages/mcp-server/src/delta-rooms.ts`, `trustedExecutable` rejects non-absolute paths, missing files, directories, files owned by neither root nor the given uid, and group/other-writable non-sticky ancestors. `createDeltaRunner` checks the executable before each spawn, runs it with `--json`, a minimal environment, and stdin bytes, and returns code 124 when output exceeds the cap or a timeout fires, 126 when the executable is distrusted, and 0 for a caller-stopped stream. `DeltaRooms.read` throws `DeltaError` with code `"delta-history-gap"` when `follows` detects a missing predecessor and `"delta-protocol"` when no `live` line arrives; `typedMessage` returns `null` for items with a `sender` key, missing user id, or invalid time, and sets `instruction` only when the author is in `operators` and the content holds exactly one key.
- In `packages/mcp-server/src/desktop/actions.ts`, the zod schemas restrict clicks to non-negative integer coordinates and buttons 1–3, typed text to 1–2000 characters matching `TYPEABLE`, key strings to the `KEYS` grammar, and runs to 1–50 actions; `parseKeys` throws outside that grammar and `boundsRefusal` returns a string for clicks at or beyond the display size.

## Connections

- `packages/mcp-server/src/cross-repo-store.ts` depends on Bun `SQL`, types and closed sets from `packages/mcp-server/src/cross-repo-ops.ts`, and `RunUnderGate` from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/fabric/backfill.ts`, `packages/mcp-server/src/fabric/consistency-events.ts`, `packages/mcp-server/src/fabric/consistency-live.ts`, `packages/mcp-server/src/fabric/manifest.ts`, `packages/mcp-server/src/fabric/presence.ts`, plane clients under `packages/mcp-server/src/planes/`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/iceberg-lakehouse-open.ts`, `packages/mcp-server/src/timescale-ledger.ts`, and `packages/mcp-server/src/extra-planes.ts`.
- `packages/mcp-server/src/dataplane/bank-provision.ts` depends on `packages/mcp-server/src/memory-banks.ts` and `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/dataplane/bank-sink.ts` depends on `packages/mcp-server/src/memory-retain.ts`, `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/dataplane/contracts.ts` depends on `node:crypto` and `packages/mcp-server/src/event.ts`.
- `packages/mcp-server/src/delta-rooms.ts` depends on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`, and spawns the configured Delta CLI through `Bun.spawn`.

## Review notes

- Check any change to closed sets or column names in `packages/mcp-server/src/cross-repo-store.ts` against the `loadWith` select lists, since mismatches throw at read time.
- Check exit-code and refusal branches in `packages/mcp-server/src/cross-resource-run.ts` together: `parseConsistencyArgs`, `execute`, and `runConsistency` each contribute to the final code.
- Check `packages/mcp-server/src/dataplane-router.ts` changes preserve the prepend-only ordering and the local last entry in `placeRoute` output.
- Check queue, redaction, and restricted-scope branches in `packages/mcp-server/src/dataplane/bank-sink.ts` together, since `routed`, `dropped`, and `refused` counts are incremented in different methods.
- Check `packages/mcp-server/src/delta-rooms.ts` parsing against the shapes produced by `packages/mcp-server/src/delta-rooms.test-support.ts`, especially `FRAME`, `follows`, and the `typedMessage` field checks.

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

- `packages/mcp-server/src/cross-repo-store.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataplane/bank-provision.ts`
- `packages/mcp-server/src/dataplane/bank-router.ts`
- `packages/mcp-server/src/dataplane/bank-sink.ts`
- `packages/mcp-server/src/dataplane/bank-tree.ts`
- `packages/mcp-server/src/dataplane/contracts.ts`
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
- `packages/mcp-server/src/dataset-identity.ts`
- `packages/mcp-server/src/db-endpoints.ts`
- `packages/mcp-server/src/deadline.ts`
- `packages/mcp-server/src/delta-rooms.test-support.ts`
- `packages/mcp-server/src/delta-rooms.ts`
- `packages/mcp-server/src/desktop/actions.ts`
