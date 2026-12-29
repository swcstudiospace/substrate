<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/50)","sourcesHash":"f31fbe769310f4732f4a50e74b8b8cb23e852832a8774068e8347119f579b57d","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (42/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` handles cross-session recall snapshots and telemetry, cross-layer reconciliation, secret redaction, and Redpanda topic declarations.

### Interface

- `packages/mcp-server/src/recall-snapshot.ts` exports `loadRecallConfig`, `briefRecallConfigWarnings`, `parseRecallSnapshot`, `snapshotState`, `recallBriefResult`, `recallSection`, `buildRecallQuery`, `repoScope`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`, `fanoutFresh`, `fanoutSnapshotArgs`, `recallKey`, `recallScopeKey`, `recallCapacity`, `recallTickMax`, `recallPerTick`, `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, `SYSTEM_TIMERS`, and size, timing, and mode constants. `RecallPrefetcher` internally drives `WantedRegistry`, `buildRecallQuery`, and `buildRecallLines`.
- `packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `scopeKindOf`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, `recallAttribution`, `anomalySeriesReader`, `recallSeries`, topic and table constants, `RECALL_EVENTS_DDL`, and attribution and series SQL.
- `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`; `packages/mcp-server/src/reconcile-read.ts` exports ledger and index readers including `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`; `packages/mcp-server/src/reconcile-run.ts` exports `runReport` and `DEFAULT_RECONCILE_CAPS`; `packages/mcp-server/src/reconcile.ts` exports `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`; `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`.
- `packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `redactPattern`, `applyRule`, `setExtraRedaction`, `REDACTION_RULES`, `redactSkillContent`, `scanSkillFiles`, and skill-rule constants.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

### Contracts

- `loadRecallConfig` in `packages/mcp-server/src/recall-snapshot.ts` returns fallback or clamped numeric values with warnings and maps an unknown mode to `off`. `parseRecallSnapshot` accepts only the Zod schema, including at most three own-bank hits, three graph hits, bounded bank names, and a parseable timestamp. `snapshotState` returns `cold` for null, empty, excessively future-dated, or older-than-twice-TTL snapshots, `fresh` within TTL, and otherwise `stale`.
- `buildFanoutLines` keeps hits only from listed banks with scope exactly `repo:<​repo>`, folds, redacts and clips text to 240 code points, deduplicates, preserves recall order, and keeps at most three. `scopeRecall` additionally requires an exact `graph_id`, applies its own three-hit cap, and returns nothing for a blank graph id or zero budget.
- `WantedRegistry` rejects unknown surfaces and empty or over-200-character repos, holds at most its configured maximum in recency order, expires entries after `WANTED_EXPIRY_MS`, and re-inserts the same pair object on `want`. `RecallPrefetcher` returns immediately when mode is `off`, shares one in-flight refresh between `tick` and `flush`, unrefs its timers, and in `refresh` writes a snapshot only after a successful recall producing at least one line; gated, failed, and empty outcomes only update retry state and observation.
- `buildRecallEvent` in `packages/mcp-server/src/recall-telemetry.ts` hashes the query, clamps entry and derived counts to `0..65535`, and clamps latency to the unsigned 32-bit range. `publishRecallEvent` catches publish errors and returns `failed`. `parseEvent` returns `null` for malformed JSON or events failing its field checks. The sink in `createTelemetrySink` throws inside its handler when rows remain buffered after `flush`.
- `compareLeases`, `compareMemory`, and `compareGenerations` in `packages/mcp-server/src/reconcile.ts` emit sorted findings for mismatches and `buildReport` sets `clean` only when there are no findings and no truncation flag is true. `parseReconcileArgs` in `packages/mcp-server/src/reconcile-main.ts` throws `UsageError` for unknown arguments and for `--execute` without `--server-stopped`; `reconcileMain` returns `2` for usage or missing configuration, `1` for a non-clean report, refused or unreadable plan, failed repair, or layer failure, and writes a plan file with flag `wx`.
- `executePlan` in `packages/mcp-server/src/reconcile-repair.ts` re-runs the report, refuses on digest mismatch, absence of generation orphans, non-flush actions, a different match, or orphans not live in the fresh report, refuses execution without `serverStopped`, and refuses a truncated scan before unlinking. Its flush unlinks answer and snapshot classes first, generation counters second, and the forget-mark key third; keys classified as neither are not unlinked.
- `redact` in `packages/mcp-server/src/redact.ts` runs structural `<​private>` and PEM replacement on the original text before the remaining ordered rules, then applies any extra pass set by `setExtraRedaction`. `redactValue` replaces whole values under keys matching its sensitive-key pattern except exact counter keys whose value is a finite number or digit string. `redactSkillContent` reports high-confidence rule hits as findings unless the rule is `pem` or `jwt` and is present in `allowDocExamples`.
- `planTopics` in `packages/mcp-server/src/redpanda-topics.ts` only computes `create`, `present`, `undeclared`, and `lag` values; `lagRows` returns `unknown` with null lag when offsets are absent or a topic has no end offsets.

### Connections

- `packages/mcp-server/src/recall-snapshot.ts` imports `node:crypto`, `@​substrate/observability`, `zod`, `foldLine` and brief types from `packages/mcp-server/src/brief-profile.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `RecallPrefetcherDeps` injects `bankFor`, `breakerOpen`, `cacheAvailable`, `recall`, `peek`, and `put`.
- `packages/mcp-server/src/recall-telemetry.ts` depends on `BatchInserter` and `ClickHousePlane` types from `packages/mcp-server/src/planes/clickhouse.ts`, `RedpandaPlane` and `RedpandaRecord` from `packages/mcp-server/src/planes/redpanda.ts`, and `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`.
- The reconcile files depend on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/index-store.ts`; `packages/mcp-server/src/reconcile-main.ts` reads and writes plan and result files through `node:fs/promises`.
- `packages/mcp-server/src/redpanda-topics.ts` imports constants from `packages/mcp-server/src/cdc-relay.ts`, `packages/mcp-server/src/recall-telemetry.ts`, `packages/mcp-server/src/recall-replay-producer.ts`, and `packages/mcp-server/src/planes/redpanda.ts`. `packages/mcp-server/src/redact.ts` has no imports in the given source.

### Review notes

- Check changes to cache-key inputs in `recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, and `RECALL_CACHE_VERSION` in `packages/mcp-server/src/recall-snapshot.ts`, and to hit, graph, query, and bank limits, against existing cached entries.
- Check `RecallPrefetcher` changes for overlapping refreshes, timer cleanup in `stop`, retry timestamp updates, and any path where a failed or empty recall could overwrite a stored snapshot.
- Check `packages/mcp-server/src/redact.ts` rule changes in both `RULES` and `SKILL_RULES`, especially rules with an `apply` function, placeholder guards, the counter-key exemption in `redactValue`, and overlapping-span handling in `redactKnown`.
- Check reconcile changes for truncation propagation into `Report.clean`, the per-node ledger lookup cap in `readLedgerLatestLeases`, plan digest coverage, and the three-pass unlink order in `executePlan`.
- Check telemetry changes for event-id and dedupe behaviour, `parseEvent` acceptance, sink flush failure handling, and whether ClickHouse query failures still return `unavailable` rather than empty rows.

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
