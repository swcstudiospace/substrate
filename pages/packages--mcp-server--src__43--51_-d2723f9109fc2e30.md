<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/51)","sourcesHash":"f31fbe769310f4732f4a50e74b8b8cb23e852832a8774068e8347119f579b57d","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts"]} -->
# packages/mcp-server/src (43/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides brief recall snapshots and prefetching, recall telemetry, cross-layer reconciliation, secret redaction, and Redpanda topic declarations.

## Interface

- `packages/mcp-server/src/recall-snapshot.ts` exports `loadRecallConfig`, `briefRecallConfigWarnings`, `parseRecallSnapshot`, `snapshotState`, `recallBriefResult`, `recallSection`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `fanoutSnapshot`, `fanoutFresh`, `scopeRecall`, `withGraphScope`, `fanoutSnapshotArgs`, `recallKey`, `recallScopeKey`, `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, and bounded constants such as `MAX_RECALL_HITS`, `BRIEF_RECALL_CAP_MS`, and `RECALL_CACHE_VERSION`.
- `packages/mcp-server/src/recall-telemetry.ts` exports `buildRecallEvent`, `publishRecallEvent`, `parseEvent`, `toRow`, `createTelemetrySink`, `recallAttribution`, `recallSeries`, `anomalySeriesReader`, topic/table names, DDL, and SQL constants.
- `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`; `packages/mcp-server/src/reconcile-run.ts` exports `runReport`; `packages/mcp-server/src/reconcile-read.ts` exports ledger/index readers; `packages/mcp-server/src/reconcile.ts` exports `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`; `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `planFromReport`, `executePlan`, and `failureReason`.
- `packages/mcp-server/src/redact.ts` exports `redact`, `redactValue`, `redactKnown`, `redactPattern`, `applyRule`, `setExtraRedaction`, `redactSkillContent`, `scanSkillFiles`, rule tables, and markers.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.

## Contracts

- Recall config parsing never throws in `loadRecallConfig`: invalid integers fall back, out-of-range integers clamp, unknown modes become `off`, and each case appends a warning.
- Snapshots are schema-checked by `parseRecallSnapshot`; `snapshotState` returns `cold` for null, empty, future-dated beyond 60s, or older than twice TTL, `fresh` within TTL, otherwise `stale`.
- `buildFanoutLines` and `scopeRecall` keep only hits from allowed banks with exact `repo:<​repo>` scope or exact `graph_id`, fold/redact/clip text to 240 code points, deduplicate by normalized-text hash, and cap own-bank and graph hits at three each.
- `RecallPrefetcher` is inert when mode is `off`; refresh is single-flight, debounced after retains, skips unconfigured bank/cache-unavailable/breaker-open cases, and only stores a snapshot when recall produced lines.
- Telemetry events store a 16-hex query hash, clamp counts and latency, and derive `eventId` from surface, query hash, and time. `publishRecallEvent` returns `published|skipped|failed` without throwing.
- Reconcile `buildReport` sets `clean` only when findings are empty and no truncation flag is set. `executePlan` refuses on digest mismatch, no live generation orphans, non-flush items, wrong match, stale orphans, missing `serverStopped` for execute, or truncated cache scan.
- Redaction applies structural `<​private>`/PEM handling before ordered rules, preserves specified placeholder/env-reference forms in contextual rules, and exempts counter keys in `redactValue` only when the value is a finite number or numeric string.

## Connections

- `packages/mcp-server/src/recall-snapshot.ts` depends on `@​substrate/observability`, `zod`, `node:crypto`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`; recall, cache peek/put, bank lookup, and breaker state are injected.
- `packages/mcp-server/src/recall-telemetry.ts` depends on ClickHouse/Redpanda plane types and `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`.
- Reconcile files depend on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/index-store.ts`.
- `packages/mcp-server/src/redpanda-topics.ts` depends on constants from `packages/mcp-server/src/cdc-relay.ts`, `packages/mcp-server/src/recall-telemetry.ts`, `packages/mcp-server/src/recall-replay-producer.ts`, and `packages/mcp-server/src/planes/redpanda.ts`.

## Review notes

- Check cache-key changes together: `recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, and `RECALL_CACHE_VERSION` affect which brief text can be served.
- Check any limit change against both enforcement and reporting: interval/TTL/budget affect `recallCapacity`, `recallTickMax`, `recallPerTick`, prefetch retry times, and boot warnings.
- For redaction changes, verify each rule's `pattern` and optional `apply` remain equivalent, especially placeholder guards, overlapping `redactKnown` spans, and PEM/private-block union handling.
- For reconcile changes, verify truncated reads cannot produce `clean`, plan digests cover all findings, flush grouping preserves answers-before-counters-before-forget-mark order, and non-answer classes remain untouched.
- For telemetry/topic changes, verify malformed records are counted not inserted, `handler-failed|commit-failed|poll-failed` increments `failedRounds`, unavailable planes return `unavailable` rather than empty success, and unknown lag remains `unknown`.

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
