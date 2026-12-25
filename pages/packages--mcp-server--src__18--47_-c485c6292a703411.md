<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/47)","sourcesHash":"abe22e69c392acbba120556ac1efb5d0e1fc41a4001dc9a342145e8b6d4ba2e7","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (18/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides a GreptimeDB ledger client, a greptime recall leg with its promotion gate, a golden-question recall evaluator, and pure helpers for governed memory forgetting.

## Interface

- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES` (an empty array), `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and the `GoldenPlane`, `GoldenRecallFixture`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, and `GoldenEvalReport` types. `evaluateGoldenRecall` calls the injected `GoldenPlanePort.topIds` once per plane/fixture pair.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, related types, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS` (an empty array), `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`; it has no imports.
- `packages/mcp-server/src/greptime-recall.ts` re-exports the mode/gate names above and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` (part 1 of 2 only was provided) exports `GreptimeClient`, `GreptimeClientOptions`, error classes `GreptimeError`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `AppendOnlyViolation`, `DialectRefusal`, `IngestNotRecorded`, helpers `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, `assertAppendOnly`, `quote`, `epochMsAnyUnit`, `isPayloadValue`, column/limit/table constants, and ledger row, query, coverage, and export types. Visible `GreptimeClient` methods include `sql`, `docRefreshQuery`, `probeDialect`, `migrate`, `alterTtl`, `ensureAppendMode`, `appendModeEnabled`, `ensureIngestAppendMode`, `insertEvent`, `insertEvents`, `eventStored`, `eventKindCensus`, `eventsAfterSummary`, `tipSeq`, `readEvent`, and `eventRowByHash`.

## Contracts

- `evaluateGoldenRecall` normalizes `topK` by flooring positives, treats `+Infinity` as unbounded, and for `topK <​= 0` or NaN returns zero tallies with every plane in `skippedPlanes` and no findings. A per-call timeout (`<​= 0`/NaN already expired, finite values scheduled in chunks capped at `2_147_483_647` ms) or any `topIds` rejection/non-array result adds the plane to `skippedPlanes` and preserves hits already counted; only answered fixtures increment `queries`/`expected`. A `regression` finding is emitted only when the plane was not skipped, a baseline exists, `queries` and `expected` are non-zero, and `hits <​ baselineHits`.
- `remoteGoldenPlanes` returns a plane only when its resolved environment URL is non-empty and `classes[plane] !== "loopback"`.
- `parseSelector` rejects having both or neither of `entry_ids` and `scope`/`subject`; ids must be 1 to `MAX_FORGET_ENTRIES` non-empty strings and are deduplicated and sorted; scope/subject are trimmed and must be non-empty. `entryState` maps null to `missing`, empty `superseded_by` to `in-force`, and otherwise uses the supplied `isMarker` predicate. `planDigest` hashes canonical JSON `{v: 1, rows}` over entries sorted by id, with only id, state, scope, and kind per row. `parseNote` trims and truncates to `FORGET_NOTE_MAX`. `buildReceipt` sets `complete` only when `report.plane_pending === 0 && report.ledger.emitted` and always includes `FORGET_NOT_REACHED`.
- `parseGreptimeRecallMode` maps trimmed/lowercased `enforce` and `on` exactly and everything else to `off`. `greptimeEvidenceRow` accepts only `MF7-SOAK-<​YYYY-MM-DD>-<​64 hex>` and lowercases the hex suffix. `assertGreptimeEnforceAllowed` returns for non-`enforce` modes and throws for `enforce` unless the normalized evidence row exactly matches a normalized entry in `recordedRows`.
- `queryTerms` lowercases Unicode letter/digit runs, keeps terms of at least 3 characters, deduplicates, and caps at 8. `greptimeEventsFor` returns reduced events matching the surface whose lowercased summary contains a term, stopping at `max`, and returns `[]` for no terms or `max <​= 0`. `greptimeAdditions` deduplicates by id and normalized text against served entries/derived hits and caps additions at `GREPTIME_RECALL_MAX_HITS`, tagging them `bank: "greptime"`.
- In `packages/mcp-server/src/greptime.ts`, `sql` runs `assertAppendOnly` before `send`; `assertAppendOnly` checks SQL structure under both backslash-escape readings, rejects a second statement, and allows only `select`, `insert`, `create`, `show`, `describe`, `explain`, `with`. `send` maps transport errors, timeouts, and 5xx to `GreptimeUnavailable` (breaker-open to `GreptimeBreakerOpen`), scrubs configured credentials from diagnostics, and constructs `GreptimeError.missingTable` from the raw response text. `alterTtl` validates the table against `TTL_TABLES` and the value with `isGreptimeDuration`, then calls `send` directly. `insertEvent`/`insertEvents` throw `DialectRefusal` when the dialect is unprobed and any value carries a backslash, and delete cached chain tips on insert failure.

## Connections

- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/governed-forget.ts` imports `canonicalJson`/`sha256Hex` from `packages/mcp-server/src/event.ts`, constants and `ForgetReport` from `packages/mcp-server/src/memory-forget.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, and `MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` imports `reduceEvent` from `packages/mcp-server/src/memory-graph.ts`, `normalizeRecallText` from `packages/mcp-server/src/anda/wiring.ts`, and types from `packages/mcp-server/src/memory-recall.ts` and `packages/mcp-server/src/memory-search.ts`.
- `packages/mcp-server/src/greptime.ts` imports `@​substrate/observability` (`callPlane`, `BreakerOpenError`, `PlaneGate`), `@​substrate/ledger` time helpers, and local `config.ts`, `redact.ts`, `event.ts`, `event-seq.ts`, `ledger-period-archive.ts`, `metrics-history.ts`, and `types.ts`.

## Review notes

- Golden eval: check timeout, `topK`, and non-array handling together; a skipped plane must neither lose earlier hits asymmetrically nor produce a regression.
- Governed forget: verify `planDigest` field changes, selector exclusivity bounds, and that `buildReceipt.complete` still requires both ledger emission and zero pending plane deletions.
- Greptime gate/recall: check evidence normalization against `recordedRows`, term extraction limits, surface filtering, and id/text deduplication caps.
- Ledger client: preserve both-dialect `assertAppendOnly` checks, credential scrubbing before clipping bodies, `missingTable` detection on raw text, chain-tip cache invalidation on ambiguous writes, and the guarded `alterTtl` bypass of `sql`.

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

- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/governed-forget.ts`
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
