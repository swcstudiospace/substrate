<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/50)","sourcesHash":"2ff22e4f8888b2bce688aef9c1491c3adb2c2b12c83617c5329fbdc77ecaf61a","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (42/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides cross-session recall snapshots and telemetry, cross-layer reconciliation, secret redaction, and Redpanda topic declarations.

## Interface

- `packages/mcp-server/src/recall-snapshot.ts` exports `loadRecallConfig`, `briefRecallConfigWarnings`, `parseRecallSnapshot`, `snapshotState`, `recallBriefResult`, `recallSection`, `buildRecallQuery`, `repoScope`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`, `fanoutFresh`, `recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallCapacity`, `recallTickMax`, `recallPerTick`, `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, and bounded constants. `RecallPrefetcher` internally calls `buildRecallQuery`, `buildRecallLines`, and `withDeadline`.
- `packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `scopeKindOf`, `publishRecallEvent`, `toRow`, `parseEvent`, `createTelemetrySink`, `recallAttribution`, `recallSeries`, `anomalySeriesReader`, topic/table constants, `RECALL_EVENTS_DDL`, `ATTRIBUTION_SQL`, `ICEBERG_ATTRIBUTION_SQL`, `SERIES_SQL`, and `ANOMALY_READER_SQL`.
- `packages/mcp-server/src/reconcile.ts` exports `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`; `packages/mcp-server/src/reconcile-read.ts` exports `readLedgerLeases`, `readLedgerLatestLeases`, `readLedgerMemoryIds`, `readIndexLeases`, `readIndexMemoryIds`, and `readIndexGraphIds`; `packages/mcp-server/src/reconcile-run.ts` exports `runReport` and `DEFAULT_RECONCILE_CAPS`, calling those readers and comparisons.
- `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`, which calls `runReport`, `planFromReport`, and `executePlan`.
- `packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `redactPattern`, `applyRule`, `redactSkillContent`, `scanSkillFiles`, `REDACTION_RULES`, `SKILL_HIGH_CONFIDENCE_RULES`, `SKILL_EXCLUSIONS`, and `SKILL_RULE_NAMES`.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

## Contracts

- Recall configuration parsing in `loadRecallConfig` falls back or clamps invalid numeric values and treats an unknown mode as `off`. `parseRecallSnapshot` returns `null` for values failing its Zod schema, including bank-name, timestamp, hit-count, and hit-length checks.
- `snapshotState` returns `cold` for null, empty, future-skewed beyond 60 seconds, or older than twice the TTL; `fresh` at or below the TTL; otherwise `stale` up to twice the TTL. `buildFanoutLines` and `scopeRecall` filter by bank and scope or graph id, redact and clip text, deduplicate, and cap results.
- `WantedRegistry` rejects unknown surfaces, empty repos, and repos over 200 characters, caps entries, re-inserts existing pairs to update recency, expires entries after `WANTED_EXPIRY_MS`, and reports saturation after eviction within that window.
- `RecallPrefetcher` does nothing when mode is `off`; `flush` and `tick` share a single-flight slot, refresh sequentially, and `refresh` replaces a stored snapshot only after a successful recall producing lines. Failed or empty outcomes set retry times and emit result values such as `error`, `empty`, `skipped_breaker`, `skipped_cache`, or `skipped_unconfigured`.
- `publishRecallEvent` catches publish errors and returns `failed`; `parseEvent` returns `null` for malformed JSON or missing/invalid fields. `createTelemetrySink.runOnce` counts malformed records and failed rounds, and its handler throws when buffered rows remain after `flush`.
- Reconcile reports are `clean` only when `buildReport` has no findings and no truncation flags. `executePlan` refuses on digest mismatch, no remaining generation orphans, invalid plan items, execution without `serverStopped`, or a truncated cache scan; without `execute` it returns a dry-run result.
- `reconcileMain` returns exit code 2 for usage or missing configuration, 1 for non-clean reports, refused or unreadable plans, failed repairs, or layer-read failures, and 0 otherwise. `plan` writes with flag `wx`; executed repair writes `<​plan>.result.json` after attempting the flush.
- `redact` applies structural private/PEM handling before the ordered rule table, while `redactValue` replaces values under sensitive keys except counter keys whose values pass `isCount`. `redactKnown` ignores empty values and preserves spans exactly matching its emitted markers. `redactSkillContent` returns redactions and findings with 1-based line numbers and leaves `kept` placeholder claims unreplaced.

## Connections

- `packages/mcp-server/src/recall-snapshot.ts` depends on `node:crypto`, `zod`, `@​substrate/observability`, `./brief-profile.ts`, `./redact.ts`, and `./types.ts`.
- `packages/mcp-server/src/recall-telemetry.ts` depends on `node:crypto`, `./planes/clickhouse.ts`, `./planes/redpanda.ts`, and `./cdc-relay.ts`.
- `packages/mcp-server/src/reconcile-main.ts` depends on `node:fs/promises`, `./cache.ts`, `./config.ts`, `./greptime.ts`, `./index-store.ts`, `./reconcile-read.ts`, `./reconcile-run.ts`, and `./reconcile-repair.ts`; `packages/mcp-server/src/reconcile-read.ts` depends on `./greptime.ts`, `./index-store.ts`, and `./reconcile.ts`; `packages/mcp-server/src/reconcile-run.ts` depends on `./cache.ts`, `./reconcile-read.ts`, and `./reconcile.ts`; `packages/mcp-server/src/reconcile-repair.ts` depends on `node:crypto`, `./cache.ts`, `./reconcile-run.ts`, `./reconcile.ts`, and `./redact.ts`.
- `packages/mcp-server/src/redpanda-topics.ts` depends on `./cdc-relay.ts`, `./recall-telemetry.ts`, `./recall-replay-producer.ts`, and `./planes/redpanda.ts`.

## Review notes

- Check any change to recall caps, cache-key helpers, TTL/stale factors, or `RECALL_CACHE_VERSION` against snapshot parsing, fan-out arguments, and prefetcher retry timing.
- Check `WantedRegistry` and `RecallPrefetcher` changes for recency mutation, single-flight behaviour, timer clearing in `stop`, and the rule that empty or failed refreshes do not call `put`.
- Check telemetry changes for hashing inputs, numeric clamping, `parseEvent` validation, sink tally updates, and handling of plane results with `ok: false`.
- Check reconcile changes for truncation propagation, finding sort order, digest inputs, refusal paths before cache mutation, and the three flush groups in `executePlan`.
- Check redaction changes for rule ordering, placeholder handling, sensitive-key and counter-key logic, overlapping-span handling in `redactKnown`, and skill-rule claim overlap handling.
- Check topic changes for partition/retention values, lag calculation when offsets or committed entries are absent, and filtering of undeclared topics by prefix in `planTopics`.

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
