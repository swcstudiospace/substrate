<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/48)","sourcesHash":"dc2eeb094b193f4ab192055b888a007b355fb8521c9fd6a910ff36c93a384b45","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/recall-replay-producer.ts","packages/mcp-server/src/recall-replay.ts","packages/mcp-server/src/recall-snapshot.ts","packages/mcp-server/src/recall-telemetry.ts","packages/mcp-server/src/reconcile-main.ts","packages/mcp-server/src/reconcile-read.ts","packages/mcp-server/src/reconcile-repair.ts","packages/mcp-server/src/reconcile-run.ts","packages/mcp-server/src/reconcile.ts","packages/mcp-server/src/redact.ts"]} -->
# packages/mcp-server/src (41/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` records and replays recalls, supplies brief recall snapshots and telemetry, reconciles ledger/index/cache state, and redacts secrets before storage or display.

## Interface

- `packages/mcp-server/src/recall-replay-producer.ts`: `RECALL_REPLAY_TOPIC`, `recordedRecallOf`, `publishRecordedRecall`, `RecallRecordOutcome`. It builds `RecordedRecall` values and publishes them through an injected `RedpandaPlane.publish`.
- `packages/mcp-server/src/recall-replay.ts`: `RecordedHit`, `RecordedRecall`, `Weights`, `parseRecallRecord`, `rankUnder`, `replayRecalls`, `ReplayReport`. `replayRecalls` compares baseline and candidate weights over untrusted records.
- `packages/mcp-server/src/recall-snapshot.ts`: config loaders (`loadRecallConfig`, `briefRecallConfigWarnings`, `briefRecallBudgetMs`), snapshot parsing/state (`parseRecallSnapshot`, `snapshotState`, `fanoutFresh`), section/query/line builders (`recallSection`, `buildRecallQuery`, `buildRecallLines`, `buildFanoutLines`, `scopeRecall`, `withGraphScope`, `fanoutSnapshot`), cache-key helpers (`recallKey`, `recallScopeKey`, `fanoutSnapshotArgs`, `recallQueryHash`), `WantedRegistry`, `RecallPrefetcher`, `withDeadline`, and numerous limit constants.
- `packages/mcp-server/src/recall-telemetry.ts`: `RECALL_TELEMETRY_TOPIC`, `RECALL_EVENTS_TABLE`, DDL/SQL constants, `buildRecallEvent`, `publishRecallEvent`, `parseEvent`, `toRow`, `createTelemetrySink`, `recallAttribution`, `anomalySeriesReader`, and `recallSeries`.
- `packages/mcp-server/src/reconcile.ts`: pure `compareLeases`, `compareMemory`, `compareGenerations`, and `buildReport`. `packages/mcp-server/src/reconcile-read.ts` exports ledger/index readers; `packages/mcp-server/src/reconcile-run.ts` exports `runReport` and caps; `packages/mcp-server/src/reconcile-repair.ts` exports `findingsDigest`, `failureReason`, `planFromReport`, and `executePlan`; `packages/mcp-server/src/reconcile-main.ts` exports `parseReconcileArgs`, `missingConfig`, `openReconcileClients`, and `reconcileMain`.
- `packages/mcp-server/src/redact.ts`: `REDACTED`, `REDACTED_PEM`, `REDACTION_RULES`, `redact`, `applyRule`, `redactValue`, `redactKnown`, `redactSkillContent`, `scanSkillFiles`, and skill-rule types/constants. No external callers are shown in the given sources beyond injected dependencies and intra-module calls.

## Contracts

- `recordedRecallOf` returns `null` for zero entries; otherwise hits use supplied per-source ranks or fall back to `{index: i + 1}`. `publishRecordedRecall` catches publish errors and returns `"failed"`; it maps plane results to `"published"`, `"skipped"`, or `"failed"`.
- `parseRecallRecord` returns `null` unless `recallId` is non-empty, every hit has a non-empty `key`, and `ranks` is a non-empty object whose values are integers `>= 1`. It preserves `outcome` only when `0` or `1`. `rankUnder` sums `(weights[source] ?? 1) / (k + rank)`, sorts by descending score, then key ascending. `replayRecalls` counts unparseable records as `skipped`, counts top-hit changes, and returns `null` hit rates when no judged recall exists.
- `parseRecallSnapshot` validates through Zod schemas with capped banks, hits, and line lengths. `snapshotState` returns `"cold"` for null/empty snapshots, timestamps more than 60s in the future, or age over twice TTL; `"fresh"` up to TTL; otherwise `"stale"`. `buildFanoutLines` and `scopeRecall` filter by bank, exact scope or `graph_id`, fold, redact, clip to 240 chars, dedupe, and enforce their hit budgets.
- `WantedRegistry.want` rejects unknown surfaces and empty or over-200-character repos, refreshes recency, sweeps entries older than one hour, and evicts oldest entries above capacity. `RecallPrefetcher` is a no-op in `off` mode, uses one single-flight slot, and `refresh` stores a snapshot only when the recall succeeds and produces lines.
- `buildRecallEvent` clamps entries/derived to `0..65535` and latency to `0..4294967295`. `publishRecallEvent` catches errors as `"failed"`. `parseEvent` rejects malformed JSON or missing/invalid required fields. The telemetry sink handler throws when rows remain buffered after `flush`, so the consumer path shown does not advance past that batch.
- `buildReport` sorts findings and sets `clean` only when findings are empty and no truncation flag is true. `runReport` propagates truncation from ledger, index, cache, and lookup reads. `executePlan` refuses on digest mismatch, no live generation orphans, invalid plan items, non-execute dry-run writes nothing, execute without `serverStopped`, or truncated cache scan; on execute it unlinks answer/snapshot classes, then `gen` counters, then the forget mark. `reconcileMain` returns `2` for usage/config failures, `1` for unclean/refused/failed outcomes, and `0` otherwise; `plan` writes with flag `"wx"`.
- `redact` applies structural `<​private>`/PEM handling before ordered rules. `redactValue` replaces values under sensitive keys wholesale unless the key matches the counter pattern and the value is a finite number or numeric string. `redactKnown` ignores empty needles, merges overlapping occurrences, and skips only exact emitted markers. `redactSkillContent` reports high-confidence hits as findings unless the rule is an allowed `pem`/`jwt` documentation example.

## Connections

- Recall replay depends on `packages/mcp-server/src/planes/redpanda.ts`, `packages/mcp-server/src/recall-feedback.ts` for `recallIdFor`, and `packages/mcp-server/src/recall-enhance.ts` for `RRF_K`.
- Recall snapshot depends on `node:crypto`, `zod`, `@​substrate/observability` types, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`; plane access is injected through `RecallPrefetcherDeps`.
- Recall telemetry depends on `node:crypto`, ClickHouse/Redpanda plane types, and `dedupingConsumer` from `packages/mcp-server/src/cdc-relay.ts`.
- Reconcile depends on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/index-store.ts`, and the sibling `reconcile-*` modules.

## Review notes

- Check rank semantics across producer and replay: 1-based ranks, `index` fallback, derived-entry inclusion in `recallIdFor`, and tie-breaking by key.
- Check snapshot freshness boundaries, future-skew handling, bank/scope filtering, dedupe before/after clipping, and graph-scope budgets when limits change.
- Check prefetcher single-flight, retry stamps, debounce re-arms, and that failed/empty refreshes preserve stored snapshots.
- Check reconcile truncation propagation, digest inputs, plan refusal precedence, flush grouping/order, and exit-code mapping.
- Check redaction rule ordering, placeholder guards, counter-key exemptions, `apply` versus `pattern` parity for quadratic-avoidance rules, and skill finding-versus-redaction classification.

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
- `packages/mcp-server/src/redact.ts`
