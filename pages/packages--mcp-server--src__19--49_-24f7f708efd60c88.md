<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/49)","sourcesHash":"47c77eaf35608ac00aaf712ba0df3641ac0471abc88797251abdc231c26e2290","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This subset of `packages/mcp-server/src` provides gate-precedent lookup, local git reads, golden recall evaluation, governed forgetting, Greptime recall/mode gating, and the GreptimeDB ledger client.

## Interface

- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, types `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, plus `gatePrecedentFromEnv(raw)`, `contentWords(text)`, `jaccard(a, b)`, and `findPrecedents(query, rows, nowMs, policy)`.
- `packages/mcp-server/src/git.ts`: exports `GitTip`, `isReadableCheckout(path)`, `readGitTip(path)`, `checkoutKnowsCommit(path, sha)`, and `checkoutHead(path)`.
- `packages/mcp-server/src/golden-recall-eval.ts`: exports `GoldenPlane`, `GOLDEN_PLANES`, `remoteGoldenPlanes(env, classes)`, `GoldenRecallFixture`, `GOLDEN_RECALL_FIXTURES`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, and `evaluateGoldenRecall(port, baseline, fixtures, topK, timeoutMs)`.
- `packages/mcp-server/src/governed-forget.ts`: exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `ForgetSelector`, `parseSelector(input)`, `EntryState`, `entryState(entry, isMarker)`, `PlanEntry`, `planEntry(id, entry, isMarker)`, `planDigest(entries)`, `parseNote(note)`, `Receipt`, `buildReceipt(report, digest)`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-mode.ts`: exports `GreptimeRecallMode`, `parseGreptimeRecallMode(raw)`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow(raw)`, `resolveGreptimeRecallMode(raw, evidenceRaw, recordedRows)`, and `assertGreptimeEnforceAllowed(mode, evidenceRaw, recordedRows)`.
- `packages/mcp-server/src/greptime-recall.ts`: re-exports the mode names from `packages/mcp-server/src/greptime-mode.ts` and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms(query)`, `greptimeEventsFor(rows, query, surface, max)`, and `greptimeAdditions(served, events)`.
- `packages/mcp-server/src/greptime.ts` (part 1 of 2 only): exports error classes, constants including `DEFAULT_TIMEOUT_MS`, `EVENT_COLUMNS`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, and `TTL_TABLES`, helpers `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, `assertAppendOnly`, `quote`, `epochMsAnyUnit`, many row/query types, and `GreptimeClient` with methods including `sql`, `probeDialect`, `migrate`, `alterTtl`, `ensureAppendMode`, `appendModeEnabled`, `ensureIngestAppendMode`, `insertEvent`, `eventStored`, `insertEvents`, `eventKindCensus`, `eventsAfterSummary`, `tipSeq`, `readEvent`, and `eventRowByHash` in the seen portion.

## Contracts

- `findPrecedents` groups rows by fingerprint, treats fingerprint equality as `exact` with score 1, otherwise keeps groups only at or above the Jaccard threshold, caps matches and rulings, and marks confidence `binding` only for exact matches with at least two rulings, full agreement, a recent latest ruling, and applicability to offered options; `recommendation` is `answer-from-precedent` only when a binding match remains.
- `packages/mcp-server/src/git.ts` accepts only absolute, NUL-free paths with an existing `.git`, runs `Bun.spawnSync` with array arguments and a 3000 ms timeout, returns `null` or `unavailable` instead of throwing from its helpers, distinguishes unreadable/invalid input (`null`) from a missing commit (`false`) in `checkoutKnowsCommit`, and validates full 40- or 64-hex HEAD hashes in `checkoutHead`.
- `evaluateGoldenRecall` returns all planes skipped with zero tallies for invalid `topK`, skips a plane after a rejection, timeout, or non-array result while preserving earlier hits, and emits `regression` findings only for non-skipped planes with a defined baseline and at least one queried expectation.
- `parseSelector` requires exactly one selector form, validates 1 to `MAX_FORGET_ENTRIES` non-empty string ids, deduplicates and sorts ids, and requires trimmed non-empty `scope` and `subject`; `planDigest` hashes sorted id/state/scope/kind rows; `buildReceipt` sets `complete` only when `plane_pending === 0` and the ledger emitted.
- `packages/mcp-server/src/greptime-mode.ts` maps only `enforce` and `on` to non-`off` modes, normalizes valid evidence rows, and throws for `enforce` unless the normalized row is present in `recordedRows`; the seen registry is empty.
- `packages/mcp-server/src/greptime-recall.ts` derives at most eight distinct terms of at least three characters, skips reduced events with empty id or wrong surface, caps additions at `GREPTIME_RECALL_MAX_HITS`, and deduplicates by id and normalized text.
- In the seen part of `packages/mcp-server/src/greptime.ts`, `sql` calls `assertAppendOnly` before sending, `assertAppendOnly` rejects batched statements and verbs outside its allowlist under both backslash readings, `alterTtl` bypasses that check only for validated retention tables/durations, and `insertEvent`/`insertEvents` throw `DialectRefusal` for backslash-bearing events before the dialect is probed.

## Connections

- `packages/mcp-server/src/gate-precedent.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/governed-forget.ts` imports from `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` imports from `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`; `packages/mcp-server/src/greptime-mode.ts` has no imports in the seen source.
- `packages/mcp-server/src/greptime.ts` imports from `@​substrate/observability`, `@​substrate/ledger`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/event-seq.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/types.ts`, and `packages/mcp-server/src/metrics-history.ts`.

## Review notes

- Check any change to fingerprinting, `contentWords`, stop words, stemming, scoring, sorting, or caps against the binding criteria in `findPrecedents`; weakening any one changes when `answer-from-precedent` can appear.
- Check git changes for absolute-path, NUL, timeout, argv-array, and null-versus-false behaviour, especially around commit existence.
- Check golden-eval changes for skipped-plane accounting, timeout chunking, late rejection handling, baseline absence, and zero-query planes.
- Check forget changes for selector exclusivity, digest inputs, note truncation, and the exact `complete` condition.
- Check Greptime changes for credential scrubbing before clipping, breaker/error classification, append-only verb handling under both backslash readings, dialect refusal, chain-tip cache invalidation, and TTL/archive gating; the unseen second part of `packages/mcp-server/src/greptime.ts` is not described here.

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
