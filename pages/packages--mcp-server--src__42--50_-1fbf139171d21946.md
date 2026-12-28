<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/50)","sourcesHash":"0354b918ba9b1fb32f40fcbe75d2754b3932b680643c7e07c8c3165d9affdf86","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (42/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds brief recall snapshots and telemetry, reconciles the ledger, index and cache, redacts stored and skill text, and declares Redpanda topics.

## Interface

- `packages/mcp-server/src/recall-snapshot.ts` exports `loadRecallConfig`, `briefRecallConfigWarnings`, `parseRecallSnapshot`, `snapshotState`, `recallBriefResult`, `recallSection`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`, `fanoutFresh`, `WantedRegistry` and `RecallPrefetcher`. External callers are not shown in the given sources; inside the file, `RecallPrefetcher.refresh` calls `buildRecallQuery` and `buildRecallLines`, and `fanoutSnapshot` calls `buildFanoutLines`.
- `packages/mcp-server/src/recall-telemetry.ts` exports `RECALL_TELEMETRY_TOPIC`, `RECALL_EVENTS_TABLE`, `RECALL_EVENTS_DDL`, `buildRecallEvent`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, `recallAttribution`, `recallSeries` and `anomalySeriesReader`.
- `packages/mcp-server/src/reconcile.ts` exports the pure `compareLeases`, `compareMemory`, `compareGenerations` and `buildReport`; `packages/mcp-server/src/reconcile-read.ts` exports `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds` and `readIndexGraphIds`; `packages/mcp-server/src/reconcile-run.ts` exports `runReport`; `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport` and `executePlan`; `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients` and `reconcileMain`, which calls `runReport`, `planFromReport` and `executePlan`.
- `packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `applyRule`, `redactSkillContent` and `scanSkillFiles`, plus `REDACTION_RULES`, `SKILL_RULE_NAMES` and `SKILL_EXCLUSIONS`.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics` and `parseOffsetMetrics`.

## Contracts

- Recall lines kept by `buildFanoutLines` must come from a listed bank, carry `scope` exactly `repo:<​repo>`, and survive folding, `redact`, clipping to 240 code points and the seen-set; at most 3 survive in input order. `scopeRecall` filters on exact `graph_id`, uses its own cap of 3, and excludes lines already in the own-bank set. `snapshotState` returns `cold` for null, empty, future-stamped beyond 60s, or older than twice the TTL; `fresh` at or below the TTL; otherwise `stale`. `fanoutFresh` accepts age from -60s to the TTL even with no lines.
- `loadRecallConfig` falls back on empty or non-whole-number values, clamps out-of-range numbers into range and records warnings; an unknown mode becomes `off`. `briefRecallBudgetMs` returns the minimum of the budget and cap minus 250ms.
- `WantedRegistry.want` refuses unknown surfaces and empty or over-200-character repos, refreshes recency by re-inserting the same object, sweeps entries older than `WANTED_EXPIRY_MS`, and evicts oldest-first above its cap. `RecallPrefetcher` returns immediately when mode is `off`; `tick` and `flush` share one `running` slot, so a second call either does nothing or re-arms; `refresh` returns before `put` when the bank is null, cache is unavailable, the breaker is open, the outcome is not `ok`, or no lines survive, and it stores with `ttlS * RECALL_STALE_FACTOR` only after non-empty lines.
- `buildRecallEvent` hashes the query, derives `eventId` from surface, query hash and `atMs`, and clamps `entries`/`derived` to 0..65535 and `latencyMs` to 0..4294967295. `publishRecallEvent` catches and returns `failed`. The telemetry sink handler throws when `inserter.buffered > 0` after `flush`, and `runOnce` counts `handler-failed`, `commit-failed` and `poll-failed` in `failedRounds`.
- `compareLeases` produces a finding for held-versus-free in either direction and for differing surface, session or epoch; both-free produces none. `buildReport` sorts findings by key, comparison rank and detail, and sets `clean` only when there are no findings and no truncated flag is true. `readLedgerLeases` and the other readers set `truncated` when a kind reaches its limit, when lookups exceed `maxLookups`, or when rows fill `LOOKUP_LIMIT` without a transition.
- `executePlan` refuses on digest mismatch, on no live generation orphans, on any item that is not `flush-derived-cache` with match `substrate:v1:*` and live orphans, on `execute` without `serverStopped`, and on a truncated scan; without `execute` it returns a dry-run result and writes nothing through the cache. With `execute`, it unlinks answer and snapshot classes first, then `gen` counters excluding the forget-mark key, then the forget-mark key itself, counting batch callbacks into `repaired` and returning partial `repaired` with `error` on failure. `reconcileMain` returns 2 for usage or missing configuration, 1 for a non-clean report, a refused or unreadable plan, or a failed repair, and writes the plan file with flag `wx`.
- `redact` runs the structural private/PEM pass on the original text first, then the remaining rules in order; `redactValue` replaces whole values under sensitive keys except counter keys holding a finite number or a digit string; `redactKnown` ignores empty needles and leaves only the exact emitted markers unsplit. In `redactSkillContent`, high-confidence rules produce findings unless the rule is `pem` or `jwt` and is in `allowDocExamples`, and non-high-confidence matches whose captured value `isPlaceholder` accepts are kept.

## Connections

- `packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `zod`, `@​substrate/observability`, `./brief-profile.ts` (`foldLine`), `./redact.ts` (`redact`) and `./types.ts` (`SURFACES`); the prefetcher receives `bankFor`, `breakerOpen`, `cacheAvailable`, `recall`, `peek` and `put` as injected dependencies.
- `packages/mcp-server/src/recall-telemetry.ts` depends on `node:crypto`, `./planes/clickhouse.ts`, `./planes/redpanda.ts` and `./cdc-relay.ts` (`dedupingConsumer`).
- The reconcile files depend on `./cache.ts`, `./config.ts`, `./greptime.ts`, `./index-store.ts`, `./redact.ts` and each other: `reconcile-run.ts` composes the readers and the pure comparisons, `reconcile-repair.ts` re-runs `runReport` before flushing, and `reconcile-main.ts` constructs `IndexStore`, `GreptimeClient` and `createReadThroughCache` in `openReconcileClients`.
- `packages/mcp-server/src/redpanda-topics.ts` depends on `./cdc-relay.ts`, `./recall-telemetry.ts`, `./recall-replay-producer.ts` and `./planes/redpanda.ts` for topic and group names.

## Review notes

- Check any change to cache-key helpers (`recallKey`, `recallScopeKey`, `recallSnapshotArgs`, `fanoutSnapshotArgs`, `RECALL_CACHE_VERSION`) for unintended key collisions or missed invalidation dimensions, since `off` deliberately returns empty objects.
- Check changes to TTL, stale factor, interval, `recallCapacity`, `recallTickMax` and `recallPerTick` together: registry capacity, tick eligibility and the boot warning in `briefRecallConfigWarnings` derive from the same numbers.
- Check timer changes for `unref` calls and for `stop()` still clearing interval and debounce and waiting, bounded by `STOP_WAIT_MS`, on the in-flight promise.
- Check reconcile changes for truncation flags reaching `buildReport`, since a dropped flag can turn a partial read into `clean: true`; check repair changes for digest recomputation against the fresh report and for the three-pass unlink order.
- Check `packages/mcp-server/src/redact.ts` changes in both `RULES` and `SKILL_RULES`: several rules exist twice with different flags and capture groups, and the placeholder guards differ between the event pass and the skill pass.
- Check telemetry changes for the dedupe key (`eventId`), the `ReplacingMergeTree` ordering in `RECALL_EVENTS_DDL`, and the sink's throw-on-buffered behaviour, which is what withholds the consumer commit.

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
