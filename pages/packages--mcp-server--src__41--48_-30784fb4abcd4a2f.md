<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/48)","sourcesHash":"0354b918ba9b1fb32f40fcbe75d2754b3932b680643c7e07c8c3165d9affdf86","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (41/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements cross-session recall snapshots and prefetching, recall telemetry, cross-layer reconciliation, secret redaction, and Redpanda topic planning.

## Interface

`packages/mcp-server/src/recall-snapshot.ts` exports `loadRecallConfig`, `briefRecallConfigWarnings`, `parseRecallSnapshot`, `snapshotState`, `recallBriefResult`, `recallSection`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`, `fanoutFresh`, `recallKey`, `recallScopeKey`, `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, and supporting constants and types. `RecallPrefetcher` receives its recall, cache, bank, breaker, timer, and observation functions through `RecallPrefetcherDeps`.

`packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `publishRecallEvent`, `parseEvent`, `toRow`, `createTelemetrySink`, `recallAttribution`, `recallSeries`, `anomalySeriesReader`, and topic, table, DDL, and SQL constants.

`packages/mcp-server/src/reconcile.ts` exports the pure comparisons `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`. `packages/mcp-server/src/reconcile-read.ts` exports `leaseKey`, `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`. `packages/mcp-server/src/reconcile-run.ts` exports `runReport` and `DEFAULT_RECONCILE_CAPS`; `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`.

`packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `applyRule`, `redactSkillContent`, `scanSkillFiles`, `REDACTION_RULES`, and rule-name types. `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

## Contracts

`loadRecallConfig` in `packages/mcp-server/src/recall-snapshot.ts` returns defaults for missing or non-whole-number values, clamps numeric values to their declared ranges, maps unknown modes to `off`, and accumulates warnings instead of throwing. `parseRecallSnapshot` returns `null` unless the value satisfies its Zod schema. `snapshotState` returns `cold` for absent, empty, excessively future-dated, or older-than-twice-TTL snapshots; `fresh` within the TTL; otherwise `stale`. `buildFanoutLines` and `scopeRecall` filter by bank, scope or graph id, fold and redact text, clip hits, deduplicate through a seen set, and enforce their respective hit limits.

`WantedRegistry` rejects unknown surfaces and empty or overlong repos, refreshes recency on `want`, expires entries after `WANTED_EXPIRY_MS`, and evicts oldest entries beyond capacity. `RecallPrefetcher` returns immediately when mode is `off`, uses one shared running slot for ticks and flushes, unrefs its timers, and `stop` clears timers and waits for the in-flight refresh through `withDeadline`. Its refresh stores a snapshot only when the recall succeeds and produces lines.

`publishRecallEvent` in `packages/mcp-server/src/recall-telemetry.ts` catches publish errors and returns `published`, `skipped`, or `failed`. `parseEvent` returns `null` for malformed records. The sink increments malformed and failed-round tallies and throws inside its consume handler when rows remain buffered after `flush`.

In `packages/mcp-server/src/reconcile.ts`, `buildReport` sorts findings and sets `clean` only when there are no findings and no truncation flag is true. `executePlan` in `packages/mcp-server/src/reconcile-repair.ts` refuses on digest mismatch, absent generation orphans, invalid plan items, missing `serverStopped` for execution, or a truncated cache scan; on execution it unlinks answer classes, then generation counters, then the forget-mark key, and reports partial progress with `error` if a pass throws. `reconcileMain` returns exit code `2` for usage or missing configuration, `1` for unclean reports, refused or unreadable plans, and failures, and `0` otherwise; plan creation uses the `wx` write flag.

`redact` in `packages/mcp-server/src/redact.ts` applies structural private-block and PEM handling before the ordered rule list, using each rule's `apply` function when present. `redactValue` replaces values under sensitive keys wholesale, except counter keys whose values satisfy `isCount`. `redactKnown` ignores empty needles and replaces the union of all occurrences, skipping only this module's exact emitted markers. `redactSkillContent` separates redactions, high-confidence findings, and kept placeholders, with `pem` and `jwt` downgradeable through `allowDocExamples`.

## Connections

`packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `zod`, `@​substrate/observability`, `./brief-profile.ts`, `./redact.ts`, and `./types.ts`; it takes recall as an injected function rather than importing a plane client. `packages/mcp-server/src/recall-telemetry.ts` depends on `./planes/clickhouse.ts`, `./planes/redpanda.ts`, and `./cdc-relay.ts`. The reconcile files depend on `./cache.ts`, `./greptime.ts`, `./index-store.ts`, `./config.ts`, and each other: `reconcile-run.ts` calls the readers and pure comparisons, `reconcile-repair.ts` re-runs `runReport`, and `reconcile-main.ts` wires configuration, clients, and exit codes. `packages/mcp-server/src/redpanda-topics.ts` depends on `./cdc-relay.ts`, `./recall-telemetry.ts`, `./recall-replay-producer.ts`, and `./planes/redpanda.ts`.

## Review notes

Check any change to recall cache-key inputs (`recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `RECALL_CACHE_VERSION`), hit and character limits, TTL and stale thresholds, and the bank and scope post-filters in `buildFanoutLines` and `scopeRecall`. For the prefetcher, check single-flight behaviour, timer cleanup in `stop`, retry stamps, and that empty or failed recalls do not call `put`. For telemetry, check event-id and query-hash derivation, numeric clamping in `buildRecallEvent`, malformed-record handling, and the sink's flush-and-throw path. For reconciliation, check that capped reads set truncation, that truncation defeats `clean`, that plan digests and orphan checks still gate `executePlan`, and that the three unlink passes keep their order. For `packages/mcp-server/src/redact.ts`, check every new rule in both `RULES` and `SKILL_RULES`, placeholder and counter-key exemptions, and parity between a rule's `pattern` and its `apply`. For topic planning, check `lagRows` handling of missing offsets and uncommitted partitions.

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
