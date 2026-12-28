<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/50)","sourcesHash":"98f3c33d5b4a77f1ef01aa87fca7ac3124fcac8542cb6b62b4cbc0de7a5e52a4","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides precedent lookup for human decisions, local git reads, report-only recall evaluation, governed forgetting, and the GreptimeDB ledger client with its mode and recall helpers.

## Interface

- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, `findPrecedents`, and the `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, and `PrecedentResult` types. No external call site is shown.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and the `GoldenPlane`, `GoldenRecallFixture`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, and `GoldenEvalReport` types.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `FORGET_PAYLOAD_ENTRY_IDS`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, and the `ForgetSelector`, `EntryState`, `PlanEntry`, and `Receipt` types.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError`, which carries a readonly `missingTable` flag.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts` re-exports the `greptime-mode.ts` names and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- In the supplied part of `packages/mcp-server/src/greptime.ts`, `GreptimeClient` exposes `sql`, `docRefreshQuery`, `probeDialect`, `migrate`, `alterTtl`, `ensureAppendMode`, `appendModeEnabled`, `ensureIngestAppendMode`, `insertEvent`, `eventStored`, `insertEvents`, `eventKindCensus`, `eventsAfterSummary`, `tipSeq`, `readEvent`, `eventRowByHash`, and `recordIngest`, alongside constants and row/query types including `EVENT_COLUMNS`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, `EventQuery`, `AnchorRow`, and `ExportWindowQuery`.

## Contracts

- `findPrecedents` groups rows by fingerprint, treats fingerprint equality as `exact` with score 1, otherwise keeps groups whose Jaccard score over stemmed content words reaches `minScore` (default 0.6). A match is `binding` only when it is exact, has at least two rulings, has agreement 1, its latest ruling is within `maxAgeDays` (default 180), and its top answer is among the offered options or no options are offered. `recommendation` is `answer-from-precedent` only when a kept match is binding; otherwise `ask`. Output is capped at five matches and five rulings per match.
- `git.ts` rejects non-string, non-absolute, NUL-containing, missing, or non-repository paths in `isReadableCheckout`. Its `git` helper returns `null` on non-zero exit or empty output. `readGitTip` returns null fields plus `unavailable` when the checkout or `git log` fails. `checkoutKnowsCommit` returns `null` for unreadable checkouts or SHAs not matching 7–40 hex characters, `true` on exit 0, `false` on exit 1 or 128, and `null` otherwise. `checkoutHead` returns a full 40- or 64-hex hash or `null`.
- `evaluateGoldenRecall` never throws for a regression or a failing plane in the shown code: a rejecting, timed-out, or non-array plane leg is added to `skippedPlanes` and produces no finding. A regression finding is emitted only for a non-skipped plane with a defined baseline, at least one query, at least one expected id, and hits below baseline. `GOLDEN_RECALL_FIXTURES` is empty. An effective top-K of 0 returns zeroed tallies with all planes skipped; infinite top-K is treated as unbounded.
- `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`; ids must be 1 to `MAX_FORGET_ENTRIES` non-empty strings and are deduplicated and sorted. `planDigest` hashes sorted `[id, state, scope, kind]` rows via `canonicalJson` and `sha256Hex`. `buildReceipt` sets `complete` only when `plane_pending` is 0 and the ledger emitted, and always includes `FORGET_NOT_REACHED`.
- `parseGreptimeRecallMode` maps only `enforce` and `on` to those modes; everything else is `off`. `assertGreptimeEnforceAllowed` throws for `enforce` unless the evidence value matches the `MF7-SOAK-<​date>-<​64 hex>` shape, with hex lowercased, and appears in `recordedRows`; `RECORDED_GREPTIME_SOAK_ROWS` is empty.
- `greptimeEventsFor` returns no events for no terms or `max <​= 0`, skips reduced events with empty id or different surface, and matches terms against the lowercased summary. `greptimeAdditions` dedupes by id and normalised text against served entries and derived hits, and caps additions at `GREPTIME_RECALL_MAX_HITS`.
- In the shown part of `greptime.ts`, `sql` calls `assertAppendOnly` before `send`; `alterTtl` bypasses that path only after checking the table is in `TTL_TABLES` and the value passes `isGreptimeDuration`. `send` maps breaker-open errors to `GreptimeBreakerOpen`, other transport/5xx failures to `GreptimeUnavailable`, and non-2xx, non-JSON, unexpected-body, or `body.error` responses to `GreptimeError` with `missingTable` derived from the response text. `insertEvent` and `insertEvents` throw `DialectRefusal` when the dialect is unprobed and any event carries a backslash. `recordIngest` throws `IngestNotRecorded` when its budget is exhausted or `event_ingest` is known not to be in append mode.

## Connections

- `gate-precedent.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `git.ts` depends on `node:fs` and `node:path`, and invokes `git` through `Bun.spawnSync`.
- `golden-recall-eval.ts` depends only on types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`, plus an injected `GoldenPlanePort`.
- `governed-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, forget constants and `ForgetReport` from `packages/mcp-server/src/memory-forget.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, and `MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `greptime-errors.ts` has no imports in the shown source. `greptime-mode.ts` has no imports.
- `greptime-recall.ts` depends on `reduceEvent` from `packages/mcp-server/src/memory-graph.ts`, types from `packages/mcp-server/src/memory-recall.ts` and `packages/mcp-server/src/memory-search.ts`, and `normalizeRecallText` from `packages/mcp-server/src/anda/wiring.ts`.
- The shown part of `greptime.ts` depends on `@​substrate/observability`, `@​substrate/ledger`, and local modules including `config.ts`, `greptime-errors.ts`, `ledger-settings.ts`, `sql-literal.ts`, `redact.ts`, `event-seq.ts`, `event.ts`, `ledger-period-archive.ts`, `types.ts`, and `metrics-history.ts`.

## Review notes

- Check any change to fingerprinting, stemming, stop words, score rounding, or sort order in `gate-precedent.ts` against the binding conditions, because small changes can move a match between `advisory` and `binding`.
- Check `git.ts` changes for argv construction, absolute-path and NUL rejection, timeout use, and the distinct `null` versus `false` outcomes in `checkoutKnowsCommit`.
- Check `golden-recall-eval.ts` changes for skipped-plane handling, timeout chunking, denominator counting after mid-run failures, and the rule that unqueried or unbaselined planes produce no finding.
- Check `governed-forget.ts` changes for selector exclusivity, digest inputs, note truncation, and receipt completeness.
- Check `greptime-mode.ts` changes for the recorded-row comparison, not shape alone, gating `enforce`.
- Check the shown `greptime.ts` paths for credential scrubbing before diagnostics are clipped, append-only enforcement, dialect refusal, chain-tip cache invalidation on failed inserts, and ingest budget behaviour.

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

- `packages/mcp-server/src/gate-precedent.ts`
- `packages/mcp-server/src/git.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/governed-forget.ts`
- `packages/mcp-server/src/greptime-errors.ts`
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
