<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/52)","sourcesHash":"60d54ddf505be06731ad95eb742fb4817472b9b3eccbe4be604d5b141b1a9ac3","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (44/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements brief recall snapshots and telemetry, cross-layer reconciliation, secret redaction, and Redpanda topic planning for the MCP server.

## Interface

- `packages/mcp-server/src/recall-snapshot.ts` exports recall configuration (`loadRecallConfig`, `briefRecallConfigWarnings`, `briefRecallBudgetMs`), snapshot construction and validation (`parseRecallSnapshot`, `buildRecallQuery`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`, `recallSection`, `snapshotState`, `fanoutFresh`), cache-key helpers (`recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallQueryHash`), `WantedRegistry`, and `RecallPrefetcher` with `withDeadline` and `SYSTEM_TIMERS`.
- `packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `publishRecallEvent`, `parseEvent`, `toRow`, `createTelemetrySink`, `recallAttribution`, `recallSeries`, and `anomalySeriesReader`, plus topic, table, DDL, and SQL constants.
- Reconciliation is split across `packages/mcp-server/src/reconcile.ts` (pure `compareLeases`, `compareMemory`, `compareGenerations`, `buildReport`), `packages/mcp-server/src/reconcile-read.ts` (ledger and index readers), `packages/mcp-server/src/reconcile-run.ts` (`runReport`), `packages/mcp-server/src/reconcile-repair.ts` (`planFromReport`, `findingsDigest`, `executePlan`), and `packages/mcp-server/src/reconcile-main.ts` (`parseReconcileArgs`, `missingConfig`, `reconcileMain`).
- `packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `redactPattern`, `applyRule`, `setExtraRedaction`, skill scanning via `redactSkillContent` and `scanSkillFiles`, and rule tables `REDACTION_RULES`, `SKILL_RULE_NAMES`, and `SKILL_EXCLUSIONS`.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

## Contracts

- `loadRecallConfig` falls back or clamps non-whole or out-of-range numeric settings and records warnings; an unknown recall mode becomes `off`. `parseRecallSnapshot` returns `null` unless the Zod schema accepts bank names, timestamps, hit limits, and optional graph hits.
- `snapshotState` returns `cold` for missing, empty, future-skewed beyond 60 seconds, or older than twice the TTL; `fresh` at or below the TTL; otherwise `stale`. `buildFanoutLines` and `scopeRecall` keep only matching bank/scope or graph hits, fold and redact text, clip to 240 characters, deduplicate, and enforce their separate hit budgets.
- `WantedRegistry` holds at most its configured capacity, expires pairs after `WANTED_EXPIRY_MS`, rejects unknown surfaces and empty or overlong repos, and evicts least-recently-used entries. `RecallPrefetcher` is single-flight, does nothing in `off` mode, bounds tick work by count and elapsed interval share, and only stores a snapshot after a successful non-empty recall.
- Reconcile readers mark reads truncated at their caps, and `buildReport` sets `clean` only when there are no findings and no truncated flags. `executePlan` refuses on digest mismatch, no remaining generation orphans, an unexpected action or match, or orphans absent from the fresh report; an executed flush scans first, refuses a truncated scan, then unlinks answer classes, generation counters, and the forget mark in that order.
- `reconcileMain` returns `2` for usage or missing configuration, `1` for an unclean report, refused or unreadable plan, or failure, and `0` otherwise; plan creation uses exclusive file write, and executed repairs always attempt to write `<​plan>.result.json`.
- `publishRecallEvent` and the telemetry sink's `runOnce` convert failures into returned outcomes or tallies rather than throwing to callers; the sink handler throws internally when rows remain buffered after flush so the consumer does not commit that batch.
- `redact` applies structural private/PEM handling before the ordered rule table and then any registered extra pass. `redactValue` replaces whole values under sensitive keys except numeric counter keys; `redactSkillContent` reports high-confidence hits as findings unless `pem` or `jwt` is allowed as a documentation example.

## Connections

`packages/mcp-server/src/recall-snapshot.ts` depends on `@​substrate/observability`, `zod`, `node:crypto`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`; its prefetcher receives recall, cache, bank, breaker, timer, and observation functions through `RecallPrefetcherDeps`.

`packages/mcp-server/src/recall-telemetry.ts` depends on ClickHouse and Redpanda plane types and on `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`. The reconcile files depend on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/index-store.ts`. `packages/mcp-server/src/redpanda-topics.ts` aggregates topic constants from the CDC relay, recall telemetry, recall replay, Redpanda plane, and tool telemetry modules.

## Review notes

- Check cache-key changes together: `recallKey`, `recallScopeKey`, `recallSnapshotArgs`, `fanoutSnapshotArgs`, and `RECALL_CACHE_VERSION` affect which brief text and fan-out answers can be reused.
- Check prefetcher changes for timer cleanup, `stop()` behaviour, single-flight rearms, retry timestamps, and the rule that empty or failed refreshes do not replace stored hits.
- Check reconcile changes for truncated propagation, lookup caps, digest inputs, plan refusal order, flush grouping order, and result-file writing on executed failures.
- Check redaction changes against both event and skill rule tables, placeholder handling, counter-key exemptions, and the custom `apply` implementations for delimited blocks, URL passwords, and `pk-`/`rk-` keys.
- Check telemetry changes for event-id and query-hash derivation, malformed-record counting, sink commit behaviour, and the exclusion of the current five-minute bucket in `anomalySeriesReader`.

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
