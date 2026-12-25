<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/48)","sourcesHash":"abe22e69c392acbba120556ac1efb5d0e1fc41a4001dc9a342145e8b6d4ba2e7","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the GreptimeDB ledger client, a Greptime recall leg with its promotion gate, a golden-question recall evaluator, and governed-forgetting helpers.

## Interface

- `packages/mcp-server/src/golden-recall-eval.ts`: exports `GOLDEN_PLANES`, `GoldenPlane`, `remoteGoldenPlanes(env, classes)`, `GoldenRecallFixture`, `GOLDEN_RECALL_FIXTURES` (empty array), `GoldenPlanePort.topIds(plane, query, k)`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`, `GOLDEN_RECALL_TOP_K` (`5`), `GOLDEN_RECALL_CALL_TIMEOUT_MS` (`10_000`), and `evaluateGoldenRecall(port, baseline, fixtures, topK, timeoutMs)`.
- `packages/mcp-server/src/governed-forget.ts`: exports `FORGET_NOTE_MAX` (`300`), `FORGET_NOT_REACHED`, `ForgetSelector`, `parseSelector(input)`, `EntryState`, `entryState(entry, isMarker)`, `PlanEntry`, `planEntry(id, entry, isMarker)`, `planDigest(entries)`, `parseNote(note)`, `Receipt`, `buildReceipt(report, digest)`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-mode.ts`: exports `GreptimeRecallMode`, `parseGreptimeRecallMode(raw)`, `RECORDED_GREPTIME_SOAK_ROWS` (empty array), `greptimeEvidenceRow(raw)`, `resolveGreptimeRecallMode(raw, evidenceRaw, recordedRows)`, and `assertGreptimeEnforceAllowed(mode, evidenceRaw, recordedRows)`. It has no imports.
- `packages/mcp-server/src/greptime-recall.ts`: re-exports the `packages/mcp-server/src/greptime-mode.ts` names and exports `GREPTIME_RECALL_ROWS` (`100`), `GREPTIME_RECALL_MAX_GRAPHS` (`3`), `GREPTIME_RECALL_MAX_HITS` (`5`), `queryTerms(query)`, `greptimeEventsFor(rows, query, surface, max)`, and `greptimeAdditions(served, events)`.
- `packages/mcp-server/src/greptime.ts` (part 1 of 2 only): exports error classes `GreptimeError`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `AppendOnlyViolation`, `DialectRefusal`, `IngestNotRecorded`; helpers `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, `assertAppendOnly`, `quote`, `isPayloadValue`, `epochMsAnyUnit`; constants including `DEFAULT_TIMEOUT_MS`, `EVENT_COLUMNS`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, and TTL/coverage limits; row/query types; and `GreptimeClient` with visible methods including `sql`, `docRefreshQuery`, `probeDialect`, `migrate`, `alterTtl`, `ensureAppendMode`, `appendModeEnabled`, `ensureIngestAppendMode`, `insertEvent`, `insertEvents`, `eventStored`, `readEvent`, `eventRowByHash`, `eventKindCensus`, `eventsAfterSummary`, and `tipSeq`. Nothing is stated here about part 2.

## Contracts

- `evaluateGoldenRecall` never throws for a regression or a failing plane: a rejection, timeout, or non-array result adds the plane to `skippedPlanes`, preserves earlier successful tallies, and counts only answered fixtures in `queries`/`expected`. A `regression` finding is emitted only when the plane was not skipped, a baseline exists, `queries > 0`, `expected > 0`, and `hits <​ baselineHits`. Non-positive or NaN `topK` returns zero tallies with all planes skipped and no findings; `Number.POSITIVE_INFINITY` is treated as unbounded. Per-call timeouts at or below zero or NaN fail immediately; finite deadlines above `2_147_483_647` ms are scheduled in chunks.
- `remoteGoldenPlanes` returns a plane only when its resolved environment URL is non-empty and `classes[plane] !== "loopback"`.
- `parseSelector` requires exactly one selector form: `entry_ids` as 1 to `MAX_FORGET_ENTRIES` non-empty strings (deduplicated and sorted), or non-empty trimmed `scope` and `subject`. `entryState` maps `null` to `"missing"`, empty `superseded_by` to `"in-force"`, and otherwise uses `isMarker` to distinguish `"already-forgotten"` from `"superseded"`. `planDigest` is `sha256Hex(canonicalJson({v: 1, rows}))` over rows sorted by `id` containing `[id, state, scope, kind]`. `parseNote` trims and truncates to 300 characters. `buildReceipt` sets `complete` only when `report.plane_pending === 0 && report.ledger.emitted`, and always includes `FORGET_NOT_REACHED`.
- `parseGreptimeRecallMode` maps trimmed lowercase `"enforce"` to `"enforce"`, `"on"` to `"on"`, and everything else to `"off"`. `greptimeEvidenceRow` accepts only `MF7-SOAK-<​YYYY-MM-DD>-<​64 hex>` and lowercases the hex suffix. `assertGreptimeEnforceAllowed` returns for non-`enforce` modes, returns for `enforce` only when the normalized evidence row matches a normalized recorded row, and otherwise throws.
- `queryTerms` lowercases, extracts Unicode letter/digit runs of at least 3 characters, deduplicates, and caps at 8. `greptimeEventsFor` returns `[]` when there are no terms or `max <​= 0`, skips rows reducing to empty `id` or a different `surface`, matches terms as substrings of the lowercased reduced summary, and stops at `max`. `greptimeAdditions` caps output at `GREPTIME_RECALL_MAX_HITS` and skips already-seen ids and seen texts.
- In `packages/mcp-server/src/greptime.ts`, `sql` runs `assertAppendOnly` before sending; `assertAppendOnly` checks the statement under both backslash-escape readings, rejects a second statement after an optional trailing semicolon, and allows only `select`, `insert`, `create`, `show`, `describe`, `explain`, and `with` as the leading verb. `alterTtl` bypasses that check only after validating the table against `TTL_TABLES` and the value with `isGreptimeDuration`. Transport failures, timeouts, 5xx responses, and breaker refusals surface as `GreptimeUnavailable`/`GreptimeBreakerOpen`; non-2xx, non-JSON, malformed, or `error` bodies surface as `GreptimeError`. `insertEvent` and `insertEvents` throw `DialectRefusal` before sending when the dialect is unprobed and any stored value carries a backslash; on insert failure they delete cached chain tips, and on success they advance them.

## Connections

- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/governed-forget.ts` imports from `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` imports from `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`.
- `packages/mcp-server/src/greptime.ts` (part 1) imports `@​substrate/observability`, `@​substrate/ledger`, and modules under `packages/mcp-server/src/` including `config.ts`, `redact.ts`, `event-seq.ts`, `event.ts`, `ledger-period-archive.ts`, `types.ts`, and `metrics-history.ts`.

## Review notes

- Check that any change to `GOLDEN_PLANES`, baseline handling, skipped-plane handling, or timeout chunking preserves the no-throw report shape and does not count unanswered fixtures.
- Check selector, digest, and receipt changes against every `EntryState` and against plans whose entries change state, scope, or kind between plan and commit.
- Check that `enforce` still requires membership in the recorded-row registry, not merely a well-formed evidence string, and that hex-case normalization stays symmetric.
- Check recall changes for term extraction, surface filtering, deduplication, and hit caps, especially when served entries and derived hits overlap.
- Check ledger changes for append-only verb coverage under both backslash readings, credential scrubbing before diagnostics are truncated, breaker classification, chain-tip cache invalidation, and dialect refusal before any backslash-bearing write.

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
