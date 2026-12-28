<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/49)","sourcesHash":"d8c95de7b06c0bb6bb42c475da0302d4e6aae652af5a997766a4a4b5d0fd4baf","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides local git inspection for drift checks, a report-only golden recall evaluator, governed-forget planning and receipt helpers, and the GreptimeDB ledger client with its recall leg.

## Interface

- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout(path)`, `readGitTip(path)`, `checkoutKnowsCommit(path, sha)`, and `checkoutHead(path)`. No caller is shown in the supplied source.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GoldenPlane`, `GOLDEN_PLANES`, `remoteGoldenPlanes(env, classes)`, `GoldenRecallFixture`, `GOLDEN_RECALL_FIXTURES`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, and `evaluateGoldenRecall(port, baseline, fixtures, topK, timeoutMs)`, which consumes the injected `GoldenPlanePort.topIds`.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `ForgetSelector`, `parseSelector(input)`, `EntryState`, `entryState(entry, isMarker)`, `PlanEntry`, `planEntry(id, entry, isMarker)`, `planDigest(entries)`, `parseNote(note)`, `Receipt`, `buildReceipt(report, digest)`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode(raw)`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow(raw)`, `resolveGreptimeRecallMode(raw, evidenceRaw, recordedRows)`, and `assertGreptimeEnforceAllowed(mode, evidenceRaw, recordedRows)`. `packages/mcp-server/src/greptime-recall.ts` re-exports these names.
- `packages/mcp-server/src/greptime-recall.ts` also exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms(query)`, `greptimeEventsFor(rows, query, surface, max)`, and `greptimeAdditions(served, events)`.
- `packages/mcp-server/src/greptime.ts` (part 1 of 2 only) exports error types, limits and column constants, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, `epochMsAnyUnit`, `assertAppendOnly`, `quote`, row/query interfaces, and `GreptimeClient` with methods including `sql`, `docRefreshQuery`, `probeDialect`, `migrate`, `alterTtl`, `insertEvent`, `insertEvents`, `eventStored`, `readEvent`, and `eventRowByHash` visible in this part.

## Contracts

- `packages/mcp-server/src/git.ts`: git runs via `Bun.spawnSync(["git", "-C", path, ...])` with a 3-second timeout and no shell argument. `isReadableCheckout` requires a string starting with `/`, no NUL, an existing path, and an existing `.git` entry. Internal `git` returns `null` on non-zero exit or empty output. `readGitTip` returns all-null fields plus `unavailable` for an unreadable checkout or failed/empty `git log`; otherwise it parses one NUL-separated `log -1` result and reads the branch separately. `checkoutKnowsCommit` returns `null` for an unreadable checkout or a SHA not matching 7–40 hex, `true` on exit 0, `false` on exit 1 or 128, and `null` for other exits. `checkoutHead` accepts only 40- or 64-hex output.
- `packages/mcp-server/src/golden-recall-eval.ts`: `GOLDEN_RECALL_FIXTURES` is empty. `evaluateGoldenRecall` floors a positive finite `topK`, treats `+Infinity` as unbounded, and returns an all-skipped zero report for effective `topK` of 0. A plane whose `topIds` rejects, times out, or returns a non-array is added to `skippedPlanes`; tallies count only answered fixtures, preserving hits before a later failure. A `regression` finding is emitted only when the plane was not skipped, a baseline exists, at least one query/expected id was counted, and hits are below baseline.
- `packages/mcp-server/src/governed-forget.ts`: `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`; ids must be 1 to `MAX_FORGET_ENTRIES` non-empty strings and are deduplicated and sorted; scope/subject are trimmed and must be non-empty. `entryState` maps `null` to `missing`, empty `superseded_by` to `in-force`, and uses `isMarker` to distinguish `already-forgotten` from `superseded`. `planDigest` hashes canonical JSON of version 1 and rows sorted by id containing id, state, scope, and kind only. `parseNote` trims strings and caps them at 300 characters. `buildReceipt.complete` is true only when `plane_pending === 0` and the ledger was emitted; `not_reached` is always `FORGET_NOT_REACHED`.
- `packages/mcp-server/src/greptime-mode.ts`: parsing maps only `enforce` to `enforce` and `on` to `on`, with everything else `off`. `greptimeEvidenceRow` accepts only `MF7-SOAK-<​YYYY-MM-DD>-<​64 hex>` and lowercases the hex part. `assertGreptimeEnforceAllowed` throws for `enforce` unless the normalised evidence row is present in `recordedRows`; the default registry is empty.
- `packages/mcp-server/src/greptime-recall.ts`: `queryTerms` lowercases Unicode alphanumeric terms of at least 3 characters, deduplicates them, and caps them at 8. `greptimeEventsFor` reduces rows via `reduceEvent`, skips empty ids and other surfaces, matches terms against the reduced summary, and caps results at `max`. `greptimeAdditions` caps at 5 and skips ids or normalised texts already present in served entries/derived hits.
- `packages/mcp-server/src/greptime.ts`: `sql` runs `assertAppendOnly` before sending; that guard rejects batched statements and any verb outside select/insert/create/show/describe/explain/with under both backslash-escape readings. `alterTtl` bypasses that guard only for `TTL_TABLES` with a valid Greptime duration. Transport or 5xx failures surface as `GreptimeUnavailable`, breaker refusal as `GreptimeBreakerOpen`, and other non-2xx or malformed responses as `GreptimeError`. `insertEvent` and `insertEvents` throw `DialectRefusal` before sending when the dialect is unprobed and any event carries a backslash; failed inserts delete remembered chain tips for affected sessions.

## Connections

- `packages/mcp-server/src/git.ts` depends only on `node:fs`, `node:path`, and the global `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/governed-forget.ts` imports `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, forget limits/report types from `packages/mcp-server/src/memory-forget.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, and `MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-mode.ts` has no imports in the supplied source.
- `packages/mcp-server/src/greptime-recall.ts` imports `reduceEvent` from `packages/mcp-server/src/memory-graph.ts`, hit/result types from `packages/mcp-server/src/memory-recall.ts` and `packages/mcp-server/src/memory-search.ts`, and `normalizeRecallText` from `packages/mcp-server/src/anda/wiring.ts`.
- `packages/mcp-server/src/greptime.ts` imports `@​substrate/observability`, `@​substrate/ledger`, and local `config.ts`, `redact.ts`, `event-seq.ts`, `event.ts`, `ledger-period-archive.ts`, `types.ts`, and `metrics-history.ts`.

## Review notes

- Check the three-valued outcomes in `packages/mcp-server/src/git.ts` and `packages/mcp-server/src/golden-recall-eval.ts`: `null`/skipped, negative, and failure are deliberately distinct and must not be collapsed.
- Check `planDigest` coverage in `packages/mcp-server/src/governed-forget.ts`: subject and writer are exposed on `PlanEntry` but are not part of the digest rows shown.
- Check any change to `RECORDED_GREPTIME_SOAK_ROWS` or evidence normalisation in `packages/mcp-server/src/greptime-mode.ts`, because an empty registry makes `enforce` throw.
- In `packages/mcp-server/src/greptime.ts`, re-check credential scrubbing before body truncation, the append-only guard under both dialect readings, chain-tip cache invalidation on failed inserts, and every `send` bypass of `assertAppendOnly`. Only part 1 of this file was supplied, so later methods are not described here.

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

- `packages/mcp-server/src/git.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/governed-forget.ts`
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
