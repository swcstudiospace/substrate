<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/50)","sourcesHash":"ad4a3dcfe606f0713534269333fca5e75bcebc475e2c9e2e0babcc6e13015a5b","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts","packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts"]} -->
# packages/mcp-server/src (42/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part records and replays recall behaviour and reconciles lease, memory, and generation state across the ledger, index, and cache.

## Interface

- `packages/mcp-server/src/recall-replay-producer.ts` exports `RECALL_REPLAY_TOPIC`, `RecallRecordOutcome`, `recordedRecallOf`, and `publishRecordedRecall`; `recordedRecallOf` builds a `RecordedRecall` from served entries and optional per-source ranks, and `publishRecordedRecall` publishes it keyed by `recallId`.
- `packages/mcp-server/src/recall-replay.ts` exports `RecordedHit`, `RecordedRecall`, `Weights`, `parseRecallRecord`, `RecallVerdictRow`, `joinVerdicts`, `rankUnder`, `ReplayReport`, and `replayRecalls`; `joinVerdicts` attaches stored verdicts, `rankUnder` orders hits, and `replayRecalls` aggregates a `ReplayReport`.
- `packages/mcp-server/src/recall-snapshot.ts` exports configuration loaders (`loadRecallConfig`, `briefRecallConfigWarnings`, `briefRecallBudgetMs`), snapshot construction and validation (`parseRecallSnapshot`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `fanoutSnapshot`, `recallSection`), freshness helpers (`snapshotState`, `fanoutFresh`, `recallBriefResult`), graph-scope helpers (`parseRecallScope`, `scopeRecall`, `withGraphScope`), cache-key helpers (`recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallQueryHash`, `recallSnapshotArgs`), `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, and numerous limit and interval constants.
- `packages/mcp-server/src/recall-telemetry.ts` exports `RECALL_TELEMETRY_TOPIC`, `RECALL_EVENTS_TABLE`, `ICEBERG_RECALL_EVENTS_TABLE`, `RECALL_TELEMETRY_GROUP`, `RECALL_EVENTS_DDL`, `RecallTelemetryEvent`, `scopeKindOf`, `buildRecallEvent`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, `recallAttribution`, `recallSeries`, `anomalySeriesReader`, and the `ATTRIBUTION_SQL`, `ICEBERG_ATTRIBUTION_SQL`, `SERIES_SQL`, and `ANOMALY_READER_SQL` constants.
- `packages/mcp-server/src/reconcile.ts` exports `Layer`, `LeaseHold`, `Finding`, `Report`, `ReportInput`, `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`.
- `packages/mcp-server/src/reconcile-read.ts` exports `LedgerReader`, `IndexReader`, `LeaseNode`, `LedgerRead`, `LedgerLeaseRead`, `IndexRead`, `IndexLeaseRead`, `leaseKey`, `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`.
- `packages/mcp-server/src/reconcile-run.ts` exports `ReconcileCaps`, `DEFAULT_RECONCILE_CAPS`, `ReconcileDeps`, and `runReport`; `runReport` calls the readers in `packages/mcp-server/src/reconcile-read.ts` and the comparisons in `packages/mcp-server/src/reconcile.ts`.
- `packages/mcp-server/src/reconcile-repair.ts` exports `PlanItem`, `Plan`, `RepairResult`, `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `executePlan` calls `runReport`.
- `packages/mcp-server/src/reconcile-main.ts` exports `ReconcileClients`, `ReconcileIo`, `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`; `reconcileMain` calls `runReport`, `planFromReport`, and `executePlan`.

## Contracts

- `recordedRecallOf` returns `null` when `entries` is empty; otherwise each entry gets `ranks?.get(entry.id)` or `{index: i + 1}`. `publishRecordedRecall` returns `"published"`, `"skipped"`, or `"failed"` and catches publish errors as `"failed"`.
- `parseRecallRecord` returns `null` for a non-object value, an empty or non-string `recallId`, non-array `hits`, an empty or non-string hit `key`, missing `ranks`, any rank that is not an integer `>= 1`, or empty parsed `ranks`; `outcome` is kept only when it is `0` or `1`. `parseEvent` returns `null` for invalid JSON or missing or invalid required fields.
- `joinVerdicts` maps only `used`/`helpful` to `1` and `ignored`/`contradicted` to `0`; records that fail `parseRecallRecord` are returned unchanged. `rankUnder` sums `(weights[source] ?? 1) / (k + rank)` over sources and sorts by descending score, then ascending key. `replayRecalls` increments `skipped` for unparseable records and computes mean top-`k` helpful shares only for recalls with a verdict in the top `k` under both weightings.
- `loadRecallConfig` falls back or clamps on invalid numeric environment values and appends messages to `warnings`; an unrecognised mode becomes `"off"`. `parseRecallSnapshot` returns `null` when the Zod schema rejects the value, including bank-name, hit-count, hit-length, digest, type, and timestamp constraints. `snapshotState` returns `"cold"` for `null`, empty, future-stamped beyond `FUTURE_SKEW_MS`, or older than `ttlS * RECALL_STALE_FACTOR`; `"fresh"` at or below `ttlS`; otherwise `"stale"`. `fanoutFresh` accepts ages from `-FUTURE_SKEW_MS` to `ttlS`.
- `buildFanoutLines` keeps hits only from listed banks with `scope === repoScope(repo)`, clips text, drops empty or duplicate lines, and stops at `MAX_RECALL_HITS`. `scopeRecall` returns `[]` for a blank graph id or zero budget and caps graph hits at `GRAPH_RECALL_MAX_HITS`. `WantedRegistry.want` returns `false` for an unknown surface, empty repo, or repo longer than 200 characters, and evicts oldest entries beyond its capacity. `RecallPrefetcher` methods return without action when mode is `"off"`; `start` returns `false` when off or already running; refresh runs through a single-flight slot, and a snapshot is stored only when the recall produced lines.
- `compareLeases` emits a finding when one side is held and the other is free or when surface, session, or epoch differ, and none when both are free. `compareMemory` emits a finding for an id present on exactly one side. `compareGenerations` emits one finding per generation graph id absent from the index set. `buildReport` sets `clean` only when `findings` is empty and no `truncated` value is true.
- `executePlan` refuses when the fresh findings digest differs from `plan.report_digest`, when no generation orphans remain, when a plan item is not the `flush-derived-cache` action with match `substrate:v1:*` and live orphans, when `execute` is set without `serverStopped`, or when the cache scan is truncated; without `execute` it returns a dry-run result. On execute it unlinks answer and snapshot classes first, then `gen` counters excluding the forget-mark key, then the forget-mark key.
- `parseReconcileArgs` throws `UsageError` for unknown arguments, missing flag values, `plan` without `--out`, `repair` without `--plan`, and `--execute` without `--server-stopped`. `reconcileMain` returns `2` for usage or configuration failures, `1` for a non-clean report, refused or unreadable plan, failed repair, or caught failure, and `0` otherwise; `plan` writes with flag `"wx"` and an executed repair writes `<​plan>.result.json` after the flush attempt.

## Connections

- `packages/mcp-server/src/recall-replay-producer.ts` depends on `RedpandaPlane` from `packages/mcp-server/src/planes/redpanda.ts`, `recallIdFor` from `packages/mcp-server/src/recall-feedback.ts`, and types from `packages/mcp-server/src/recall-replay.ts`.
- `packages/mcp-server/src/recall-replay.ts` depends on `RRF_K` from `packages/mcp-server/src/recall-enhance.ts`.
- `packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `zod`, types from `@​substrate/observability`, `foldLine` and types from `packages/mcp-server/src/brief-profile.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`; recall, cache peek/put, bank lookup, breaker state, and timers are injected via `RecallPrefetcherDeps`.
- `packages/mcp-server/src/recall-telemetry.ts` depends on `node:crypto`, `ClickHousePlane` and `BatchInserter` from `packages/mcp-server/src/planes/clickhouse.ts`, `RedpandaPlane` and `RedpandaRecord` from `packages/mcp-server/src/planes/redpanda.ts`, and `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`.
- `packages/mcp-server/src/reconcile-read.ts` depends on `epochMsAnyUnit`, `MAX_QUERY_LIMIT`, and `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `IndexStore` and `ReconcileNodeHold` from `packages/mcp-server/src/index-store.ts`, and `LeaseHold` from `packages/mcp-server/src/reconcile.ts`.
- `packages/mcp-server/src/reconcile-run.ts` depends on cache constants and types from `packages/mcp-server/src/cache.ts`, readers from `packages/mcp-server/src/reconcile-read.ts`, and comparisons from `packages/mcp-server/src/reconcile.ts`.
- `packages/mcp-server/src/reconcile-repair.ts` depends on `node:crypto`, cache helpers from `packages/mcp-server/src/cache.ts`, `runReport` from `packages/mcp-server/src/reconcile-run.ts`, types from `packages/mcp-server/src/reconcile.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/reconcile-main.ts` depends on `node:fs/promises`, `createReadThroughCache` from `packages/mcp-server/src/cache.ts`, `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, reader types from `packages/mcp-server/src/reconcile-read.ts`, `runReport` from `packages/mcp-server/src/reconcile-run.ts`, and repair helpers from `packages/mcp-server/src/reconcile-repair.ts`.

## Review notes

- Check that any change to rank, verdict, or record-shape handling keeps `recordedRecallOf`, `parseRecallRecord`, `joinVerdicts`, and `replayRecalls` aligned on `recallId`, `key`, `ranks`, and `outcome` values.
- Check changes to limits and TTL arithmetic in `packages/mcp-server/src/recall-snapshot.ts` against `snapshotState`, `fanoutFresh`, `recallCapacity`, `recallTickMax`, `recallPerTick`, and the `WantedRegistry` eviction and expiry paths.
- Check changes to `compareLeases`, `compareMemory`, `compareGenerations`, reader caps, and truncation flags against `buildReport`'s `clean` computation and `runReport`'s counts.
- Check changes to `executePlan` pass ordering, scan truncation handling, and digest comparison, and to `reconcileMain` exit-code and file-write ordering for `plan` and executed `repair`.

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

- `packages/mcp-server/src/recall-replay-producer.ts`
- `packages/mcp-server/src/recall-replay.ts`
- `packages/mcp-server/src/recall-snapshot.ts`
- `packages/mcp-server/src/recall-telemetry.ts`
- `packages/mcp-server/src/reconcile-main.ts`
- `packages/mcp-server/src/reconcile-read.ts`
- `packages/mcp-server/src/reconcile-repair.ts`
- `packages/mcp-server/src/reconcile-run.ts`
- `packages/mcp-server/src/reconcile.ts`
