<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/49)","sourcesHash":"26cfbdc45e40b3879e5a82b7e8c80cde0888f9301328f1bd8cc8c3a3e740d575","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides precedent lookup, local Git reads, golden-recall evaluation, governed-forget helpers, and the GreptimeDB ledger client and recall leg.

## Interface

- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, `findPrecedents`, and types `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, `PrecedentResult`.
- `packages/mcp-server/src/git.ts`: exports `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, `checkoutHead`, and type `GitTip`.
- `packages/mcp-server/src/golden-recall-eval.ts`: exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and types `GoldenPlane`, `GoldenRecallFixture`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`.
- `packages/mcp-server/src/governed-forget.ts`: exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, re-exports `FORGET_PAYLOAD_ENTRY_IDS`, and types `ForgetSelector`, `EntryState`, `PlanEntry`, `Receipt`.
- `packages/mcp-server/src/greptime-mode.ts`: exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts`: re-exports the `greptime-mode.ts` names and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts`: in the portion shown, exports `GreptimeClient`, error classes, `sqlOp`, `assertAppendOnly`, `quote`, `queryLimit`, `chainTip`, `ttlOf`, `epochMsAnyUnit`, column and limit constants, and row/query/result types. No external call sites are shown except re-exports and internal calls within these files.

## Contracts

- `findPrecedents` groups rows by fingerprint, treats fingerprint equality as exact with score `1`, otherwise uses Jaccard similarity over stemmed content words and drops scores below `minScore`. A match is `binding` only when exact, with at least two rulings, `agreement === 1`, latest ruling within `maxAgeDays`, and top answer applicable to offered options. Results are capped at `PRECEDENT_MAX_MATCHES` matches and `PRECEDENT_MAX_RULINGS` rulings per match; `recommendation` is `answer-from-precedent` only if a kept binding match exists, otherwise `ask`.
- `isReadableCheckout` requires a string starting with `/`, containing no NUL, existing on disk, and having `.git`. Git helpers use `Bun.spawnSync` with argument arrays and a 3000 ms timeout. `readGitTip` returns null fields plus `unavailable` instead of throwing; `checkoutKnowsCommit` returns `null` for unreadable checkout, malformed SHA, or exit codes other than `0`, `1`, or `128`; `checkoutHead` accepts only 40- or 64-hex hashes.
- `evaluateGoldenRecall` returns all planes skipped with zero tallies when effective `topK` is `0`. A plane whose `topIds` rejects, times out, or returns a non-array is added to `skippedPlanes` and produces no regression finding. A regression finding requires a defined baseline, at least one query and expected id, and `hits <​ baselineHits`.
- `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`; ids must number 1 to `MAX_FORGET_ENTRIES`, be non-empty strings, and are deduplicated and sorted. `planDigest` hashes sorted `[id, state, scope, kind]` rows via `canonicalJson` and `sha256Hex`. `buildReceipt.complete` is true only when `report.plane_pending === 0` and `report.ledger.emitted` is true; `not_reached` is always `FORGET_NOT_REACHED`.
- `parseGreptimeRecallMode` maps only `enforce` and `on`, case-insensitively after trimming, and maps everything else to `off`. `assertGreptimeEnforceAllowed` throws for `enforce` unless the normalised evidence row is present in `recordedRows`; `RECORDED_GREPTIME_SOAK_ROWS` is empty in the shown source.
- `queryTerms` returns distinct lowercased terms of at least three characters, at most eight. `greptimeEventsFor` skips rows reducing to empty id or wrong `surface`, requires a term substring in the summary, and stops at `max`. `greptimeAdditions` deduplicates by event id and normalised text and caps additions at `GREPTIME_RECALL_MAX_HITS`.
- In the shown portion of `greptime.ts`, `sql` calls `assertAppendOnly` before `send`; `assertAppendOnly` checks both backslash-escape readings, rejects batched statements, and allows only `select`, `insert`, `create`, `show`, `describe`, `explain`, and `with`. Transport failures and 5xx responses become `GreptimeUnavailable`; breaker-open becomes `GreptimeBreakerOpen`. `insertEvent` throws `DialectRefusal` when dialect is unprobed and the event carries a backslash. `migrate` collects many DDL and probe failures as warnings.

## Connections

- `gate-precedent.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `git.ts` depends on `node:fs`, `node:path`, and the `Bun.spawnSync` runtime global.
- `golden-recall-eval.ts` depends on types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `governed-forget.ts` depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.
- `greptime-recall.ts` depends on `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`.
- `greptime.ts` depends on `@​substrate/observability`, `@​substrate/ledger`, and `packages/mcp-server/src/config.ts`, `redact.ts`, `event-seq.ts`, `event.ts`, `ledger-period-archive.ts`, `types.ts`, and `metrics-history.ts`. `greptime-mode.ts` has no imports in the shown source.

## Review notes

- Check changes to fingerprint inputs, normalisation, stop words, stemming, `minScore`, recency, applicability, ordering, and caps in `gate-precedent.ts`, since each changes whether `binding` can occur.
- Check path validation, SHA patterns, exit-code mapping, and timeout handling in `git.ts`; preserve the distinction between unreadable, missing, and negative answers.
- Check timeout chunking, settled-promise handling, per-plane skipping, denominator counting, and baseline gating in `golden-recall-eval.ts`.
- Check selector exclusivity, digest inputs, state classification via `isMarker`, and receipt completeness conditions in `governed-forget.ts`.
- Check evidence-row normalisation and registry membership in `greptime-mode.ts`; format alone does not satisfy the code.
- In `greptime.ts`, check both dialect readings in `assertAppendOnly`, credential scrubbing before clipping, `quote` behaviour, chain-tip cache invalidation on insert errors, and any bypass of `sql` via `send`.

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
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
