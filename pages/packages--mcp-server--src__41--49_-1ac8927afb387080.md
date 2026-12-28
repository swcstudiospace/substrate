<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/49)","sourcesHash":"ad4a3dcfe606f0713534269333fca5e75bcebc475e2c9e2e0babcc6e13015a5b","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts","packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts"]} -->
# packages/mcp-server/src (41/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase records and replays recall rankings, builds and prefetches brief recall snapshots, emits and sinks recall telemetry, and reconciles lease, memory, and generation state across the ledger, index, and cache layers.

## Interface

- `packages/mcp-server/src/recall-replay-producer.ts` exports `RECALL_REPLAY_TOPIC`, `RecallRecordOutcome`, `recordedRecallOf`, and `publishRecordedRecall`. `recordedRecallOf` builds a `RecordedRecall` from served and derived entry ids; `publishRecordedRecall` publishes it via a `Pick<​RedpandaPlane, "publish">`.
- `packages/mcp-server/src/recall-replay.ts` exports `RecordedHit`, `RecordedRecall`, `Weights`, `parseRecallRecord`, `RecallVerdictRow`, `joinVerdicts`, `rankUnder`, `ReplayReport`, and `replayRecalls`. No caller of these is shown in the given sources except internal use of `parseRecallRecord` and `rankUnder` by `joinVerdicts` and `replayRecalls`.
- `packages/mcp-server/src/recall-snapshot.ts` exports recall configuration loading (`loadRecallConfig`, `briefRecallConfigWarnings`, related constants), snapshot parsing and freshness (`parseRecallSnapshot`, `snapshotState`, `fanoutFresh`), rendering and building (`recallSection`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`), cache-key helpers (`recallSnapshotArgs`, `recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallQueryHash`), `WantedRegistry`, `TimerSeam`/`SYSTEM_TIMERS`/`withDeadline`, and `RecallPrefetcher`.
- `packages/mcp-server/src/recall-telemetry.ts` exports topic/table/group constants, `RECALL_EVENTS_DDL`, `RecallTelemetryEvent`, `scopeKindOf`, `buildRecallEvent`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, attribution and series SQL constants, `recallAttribution`, `anomalySeriesReader`, and `recallSeries`.
- `packages/mcp-server/src/reconcile.ts` exports `Layer`, `LeaseHold`, `Finding`, `Report`, `ReportInput`, `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`.
- `packages/mcp-server/src/reconcile-read.ts` exports `LedgerReader`, `IndexReader`, `leaseKey`, `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`.
- `packages/mcp-server/src/reconcile-run.ts` exports `ReconcileCaps`, `DEFAULT_RECONCILE_CAPS`, `ReconcileDeps`, and `runReport`, which calls the readers above and the comparison functions in `packages/mcp-server/src/reconcile.ts`.
- `packages/mcp-server/src/reconcile-repair.ts` exports `PlanItem`, `Plan`, `RepairResult`, `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `executePlan` calls `runReport`.
- `packages/mcp-server/src/reconcile-main.ts` exports `ReconcileClients`, `ReconcileIo`, `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`, which dispatches to `runReport`, `planFromReport`, and `executePlan`.

## Contracts

- In `packages/mcp-server/src/recall-replay-producer.ts`, `recordedRecallOf` returns `null` for empty `entries`; otherwise hits use supplied per-source ranks or `{ index: i + 1 }`. The recall id is computed by `recallIdFor` over query, caller, time, and entry plus derived ids. `publishRecordedRecall` catches exceptions and maps publish results to `"published"`, `"skipped"`, or `"failed"`.
- `parseRecallRecord` in `packages/mcp-server/src/recall-replay.ts` returns `null` unless `recallId` is a non-empty string, `hits` is an array, every `key` is non-empty, and every `ranks` value is an integer `>= 1` with at least one source. `outcome` is kept only when `0` or `1`. `replayRecalls` counts unparsable records as `skipped`.
- `rankUnder` sums `(weights[source] ?? 1) / (k + rank)` per source and breaks score ties by ascending key. `replayRecalls` increments `topChanged` when baseline and candidate first keys differ, and averages top-`k` outcome shares only for recalls where both weightings have at least one judged hit in the top `k`.
- `joinVerdicts` maps only `used`/`helpful` to `1` and `ignored`/`contradicted` to `0`; other outcome strings are ignored, and records that fail `parseRecallRecord` are returned unchanged.
- In `packages/mcp-server/src/recall-snapshot.ts`, `loadRecallConfig` falls back or clamps invalid numeric environment values and records warnings; an unrecognized mode leaves mode as `"off"`. `parseRecallSnapshot` validates with Zod schemas limiting bank names, hits, and graph hits. `snapshotState` returns `"cold"` for null, empty, future-stamped beyond 60 seconds, or older than twice the TTL; `"fresh"` at or below the TTL; otherwise `"stale"`.
- `buildFanoutLines` keeps only hits whose bank is in `banks` and whose scope equals `repo:<​repo>`, folds, redacts and clips text, deduplicates by normalized-text hash, and caps at three lines. `scopeRecall` filters by exact `graph_id`, applies its own cap, and excludes supplied texts. `fanoutSnapshot` sorts answered banks and stamps `at` from `nowMs`.
- `WantedRegistry.want` rejects surfaces outside `SURFACES` and repos that are empty or over 200 characters, maintains insertion-order recency, sweeps entries older than the expiry, and evicts oldest entries above its maximum. `RecallPrefetcher` is single-flight through `exclusive`; in `"off"` mode its public entry points return without scheduling or refreshing. `refresh` only calls `put` when recall succeeds and produces at least one line.
- In `packages/mcp-server/src/recall-telemetry.ts`, `buildRecallEvent` hashes the query, clamps `entries` and `derived` to `0..65535`, and clamps `latencyMs` to `0..4294967295`. `publishRecallEvent` catches exceptions and returns `"failed"`. `parseEvent` returns `null` for malformed JSON or invalid fields. The sink in `createTelemetrySink` throws inside its consume handler when `inserter.buffered > 0` after `flush`, and increments `failedRounds` for `handler-failed`, `commit-failed`, or `poll-failed` statuses. `recallAttribution`, `anomalySeriesReader`, and `recallSeries` return an unavailable result when the ClickHouse query result is not `ok`.
- In `packages/mcp-server/src/reconcile-main.ts`, `parseReconcileArgs` throws `UsageError` for unknown tokens, missing flag values, missing `--out`/`--plan`, and `--execute` without `--server-stopped`. `missingConfig` returns a message when Postgres URL, Greptime config, or cache enablement is absent. `reconcileMain` returns `2` for usage or config failures, `1` for non-clean reports, refused or unreadable plans, and repair failures, and `0` otherwise. Plan output uses `writeFile` with flag `"wx"`; an executed repair writes `<​plan>.result.json` after execution is attempted.
- In `packages/mcp-server/src/reconcile-repair.ts`, `executePlan` refuses when the fresh findings digest differs from `plan.report_digest`, when no generation orphans remain, when a plan item is not the `flush-derived-cache` action with match `substrate:v1:*` and live orphans, when executing without `serverStopped`, or when the scan is truncated. It unlinks answer and snapshot classes first, then `gen` counters other than the forget-mark key, then the forget-mark key; keys in no group are not passed to `unlinkKeys`. On exception it returns the count accumulated so far in `error` form.
- `buildReport` in `packages/mcp-server/src/reconcile.ts` sorts findings by key, comparison rank, then detail, and sets `clean` only when there are no findings and no truncation flag is true. `compareLeases` treats both-free as no finding; `compareGenerations` emits one finding per generation graph id absent from the index graph set.

## Connections

- `packages/mcp-server/src/recall-replay-producer.ts` depends on `RedpandaPlane` from `packages/mcp-server/src/planes/redpanda.ts`, `recallIdFor` from `packages/mcp-server/src/recall-feedback.ts`, and types from `packages/mcp-server/src/recall-replay.ts`.
- `packages/mcp-server/src/recall-replay.ts` depends only on `RRF_K` from `packages/mcp-server/src/recall-enhance.ts` in the given sources.
- `packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `zod`, observability types from `@​substrate/observability`, `foldLine` and brief types from `packages/mcp-server/src/brief-profile.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. Its recall, cache peek, and cache put operations are injected through `RecallPrefetcherDeps`.
- `packages/mcp-server/src/recall-telemetry.ts` depends on `node:crypto`, ClickHouse and Redpanda plane types, and `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`.
- The reconcile files depend on each other and on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/index-store.ts`, and `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/reconcile-main.ts` also uses `node:fs/promises`.

## Review notes

- Check that any change to recall id inputs in `packages/mcp-server/src/recall-replay-producer.ts` stays consistent with the id produced by `recallIdFor`, since verdict joining in `packages/mcp-server/src/recall-replay.ts` keys on `recallId` and hit `key`.
- Check rank validation, the default weight `1` in `rankUnder`, and tie-breaking when replay logic changes; small changes alter `topChanged` and `hitRate.judged`.
- Check cache-key helpers and `RECALL_CACHE_VERSION` together when snapshot shape or recall mode/scope handling changes, and check TTL, stale factor, and future-skew boundaries when freshness logic changes.
- Check `RecallPrefetcher` gating order, single-flight behaviour, debounce re-arm limit, and `stop` clearing both timers when prefetch logic changes.
- Check telemetry field clamps, `parseEvent` strictness, sink flush failure handling, and SQL string construction when telemetry changes.
- Check reconcile truncation propagation, digest computation over sorted `comparison|key` lines, plan refusal conditions, and the three-pass unlink ordering when repair logic changes; a truncated read or scan must still lead to a non-clean report or a refusal in the code paths shown.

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
