<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/51)","sourcesHash":"60d54ddf505be06731ad95eb742fb4817472b9b3eccbe4be604d5b141b1a9ac3","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (43/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides brief recall snapshots and prefetching, recall telemetry, cross-layer reconciliation and repair, secret redaction, and Redpanda topic planning.

## Interface

`packages/mcp-server/src/recall-snapshot.ts` exports config loading (`loadRecallConfig`, `briefRecallConfigWarnings`, `briefRecallBudgetMs`), snapshot construction and validation (`parseRecallSnapshot`, `buildRecallLines`, `buildFanoutLines`, `fanoutSnapshot`, `scopeRecall`, `withGraphScope`), freshness and rendering (`snapshotState`, `fanoutFresh`, `recallBriefResult`, `recallSection`, `formatAge`), cache-key helpers (`recallSnapshotArgs`, `recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallQueryHash`), capacity helpers (`recallCapacity`, `recallTickMax`, `recallPerTick`), `WantedRegistry`, `withDeadline`, `SYSTEM_TIMERS`, and `RecallPrefetcher`. `WantedRegistry` is used internally by `RecallPrefetcher`; `RecallPrefetcher.refresh` calls `buildRecallQuery` and `buildRecallLines`.

`packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `scopeKindOf`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, `recallAttribution`, `anomalySeriesReader`, and `recallSeries`, plus topic, table, DDL, and SQL constants. Its sink is constructed around injected Redpanda and ClickHouse inserter interfaces.

`packages/mcp-server/src/reconcile.ts` exports the pure comparisons `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`. `packages/mcp-server/src/reconcile-read.ts` exports ledger and index readers including `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`. `packages/mcp-server/src/reconcile-run.ts` exports `runReport` and `DEFAULT_RECONCILE_CAPS`, calling those readers and comparisons. `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `executePlan` re-runs `runReport`. `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`, which dispatches report, plan, and repair commands.

`packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `redactPattern`, `setExtraRedaction`, `applyRule`, `redactSkillContent`, and `scanSkillFiles`, plus rule tables. `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

## Contracts

Recall configuration parsing falls back or clamps invalid numeric values and treats an unknown mode as `off`. Snapshot parsing rejects values failing its Zod schemas, including bank-name, timestamp, hit-count, and optional graph constraints. Line building keeps only hits from listed banks with scope exactly `repo:<​repo>`, folds, redacts and clips text to 240 characters, and keeps at most three own-bank hits; graph lines use a separate maximum of three and must match the requested `graph_id` exactly. `snapshotState` returns `cold` for null, empty, excessively future-dated, or older than twice the TTL, `fresh` within the TTL, and otherwise `stale`. `fanoutFresh` permits an empty fan-out snapshot within the TTL.

`RecallPrefetcher` is a no-op when mode is `off`. Its tick and flush paths share one running slot. Refresh stores a snapshot only when recall succeeds and produces lines, and stores it with twice the configured TTL. `stop` clears timers and bounds waiting for in-flight work with `withDeadline`.

Telemetry events hash the query, clamp numeric fields, and `publishRecallEvent` converts exceptions and unsuccessful plane results to `failed` or `skipped`. `parseEvent` returns null for malformed records. The sink increments malformed counts for unmapped or unparsable records, flushes through the inserter, and throws inside the consume handler when rows remain buffered.

Reconciliation comparisons cover keys present on either side. `buildReport` sorts findings and sets `clean` only when there are no findings and no truncation flag is true. Readers propagate truncation from capped ledger, index, lookup, and cache reads. `executePlan` refuses on digest mismatch, no remaining generation orphans, unsupported plan items, execution without `serverStopped`, or a truncated scan. In dry-run mode it returns without flushing. On execution it unlinks answer and snapshot classes first, then generation counters, then the forget-mark key; keys classified otherwise are not selected. `reconcileMain` returns 2 for usage or missing configuration, 1 for unclean reports or failures, and 0 otherwise; plan creation uses exclusive file creation.

`redact` applies structural private-block and PEM handling before the ordered rule table, then an optional extra pass. `redactValue` replaces whole values under sensitive keys except exact counter keys holding numeric counts. Skill redaction treats high-confidence rules as findings unless the rule is an allowed `pem` or `jwt` documentation example.

## Connections

`packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `@​substrate/observability`, `zod`, `./brief-profile.ts`, `./redact.ts`, and `./types.ts`; recall, cache access, bank lookup, breaker state, timing, and observation are injected through `RecallPrefetcherDeps`. `packages/mcp-server/src/recall-telemetry.ts` depends on `node:crypto`, ClickHouse and Redpanda plane types, and `./cdc-relay.ts`. The reconcile files depend on `./cache.ts`, `./config.ts`, `./greptime.ts`, `./index-store.ts`, and each other. `packages/mcp-server/src/redpanda-topics.ts` depends on `./cdc-relay.ts`, `./recall-telemetry.ts`, `./recall-replay-producer.ts`, `./planes/redpanda.ts`, and `./tool-telemetry.ts`.

## Review notes

Check any change to recall cache-key composition, mode and scope separation, bank filtering, scope filtering, hit limits, deduplication, TTL and stale boundaries, prefetcher single-flight behaviour, and retry timestamps. Check telemetry changes against event hashing, field clamping, malformed-record handling, dedupe behaviour, SQL table names, and unavailable-plane results. Check reconcile changes for truncation propagation, latest-transition selection, digest inputs, plan refusal cases, flush ordering, and keys excluded from flushing. Check redaction changes for rule ordering, placeholder handling, sensitive-key exemptions, overlapping-span handling, and parity between event and skill rule tables. Check topic-plan changes for declared topics, consumer groups, lag calculation with missing offsets, and metric-label parsing.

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

- `packages/mcp-server/src/recall-snapshot.ts`
- `packages/mcp-server/src/recall-telemetry.ts`
- `packages/mcp-server/src/reconcile-main.ts`
- `packages/mcp-server/src/reconcile-read.ts`
- `packages/mcp-server/src/reconcile-repair.ts`
- `packages/mcp-server/src/reconcile-run.ts`
- `packages/mcp-server/src/reconcile.ts`
- `packages/mcp-server/src/redact.ts`
- `packages/mcp-server/src/redpanda-topics.ts`
