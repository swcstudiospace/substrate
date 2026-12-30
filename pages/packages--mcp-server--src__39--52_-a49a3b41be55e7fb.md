<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/52)","sourcesHash":"63925c409b98fce7a1c10be33eb21aa7b5d536ec3386334716d773f35a3bbc86","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/mesh/products.ts","packages/mcp-server/src/metrics-history.ts"]} -->
# packages/mcp-server/src (39/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory writes, single-record and time-travel recall verification, plus the data-mesh registry, metrics-history sampling, and scheduled Hindsight mental-model refresh.

## Interface

`packages/mcp-server/src/memory-write.ts` exports `governMemoryWrite(request, deps)`, `contentHash`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, and the `MemoryStore`, `GovernanceDeps`, `NewMemoryEntry`, `WriteRecord`, and `ClaimResult` types; callers inject the store, review-token check, grants, and optional admission, guard, quota, receipts, and source-event ports. `packages/mcp-server/src/memory-verify.ts` exports `verifyMemoryRecord(deps, id)`, `MemoryVerifyError`, `ANCHOR_STATUSES`, `VERIFY_STATUSES`, and `DEFAULT_ANCHOR_TIMEOUT_MS`. `packages/mcp-server/src/memory-time-travel.ts` exports `answerMemoryRecall(input, caller, deps)` and `recallAsOf(request, deps)`, with `AsOfDeps` ports for the receipt log, candidate search, ledger digest, clock, and deadline, plus `ASOF_CANDIDATE_LIMIT` and `ISO_INSTANT`. `packages/mcp-server/src/mesh/products.ts` exports `DATA_PRODUCTS`, `AUTHORITIES`, `productOfSubject`, and `productOfView`. `packages/mcp-server/src/metrics-history.ts` exports the series allow-lists, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `MetricHistoryMemo`, `metricHistoryAnswer`, `bucketedValues`, and window/step parsers. `packages/mcp-server/src/mental-model-refresh.ts` exports `MentalModelRefresh` with `start`/`stop`/`flush`, `isoWeek`, and the refresh interval, timeout, and action constants.

## Contracts

`governMemoryWrite` in `packages/mcp-server/src/memory-write.ts` validates writer, scope, kind, and ttl, then applies grant lookup, classification/quarantine, idempotency claiming with a holder token, optional guard/admission/quota checks, conflict resolution, fenced `insertEntry`, `finishWrite`, and read-back digest comparison; replay, orphan-recovery, and race paths return `conflict` or deduplicated `accepted` results rather than inserting again, and a failed accepted receipt triggers a deadline-bounded `deleteEntry` compensation attempt and a `denied`/`receipt.failed` result. `verifyMemoryRecord` in `packages/mcp-server/src/memory-verify.ts` throws only `bad_id`/`not_found`; missing hash, hash mismatch, missing or session `source_event`, anchor timeout, reader throw, and malformed anchor evidence all map to a returned status with reasons and no record content. `recallAsOf` in `packages/mcp-server/src/memory-time-travel.ts` returns `absent` without `as_of`, `rejected` for disabled, invalid, future, or query-missing inputs, `unavailable` for port failure, log-order faults, or more than `ASOF_CANDIDATE_LIMIT` candidates, and `refused` for `chain-broken`, `receipt-unverified`, or `supersession-unknown`; answered items are limited to caller-visible candidates whose receipt is at or before the instant and whose supersession time is after it. In `packages/mcp-server/src/metrics-history.ts`, series and label values are accepted only from closed allow-lists, counter and bucket deltas clamp resets and non-positive values, and `metricHistoryAnswer` returns 404 when disabled, 400 for unknown series or bad window/step, and 503 on store failure. `MentalModelRefresh.start` in `packages/mcp-server/src/mental-model-refresh.ts` schedules nothing when no models are named and is single-flight per pass.

## Connections

`packages/mcp-server/src/memory-write.ts` depends on admission, classification, policy, receipts, quota, guard, redaction, lesson-content, and event hashing modules. `packages/mcp-server/src/memory-time-travel.ts` depends on `redact`, `visibleToCaller`, the recall notice, receipt types, and `withDeadline` timers. `packages/mcp-server/src/memory-verify.ts` depends on hash helpers in `memory-record.ts`. `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, ledger settings, the Greptime client types, planning telemetry, and surface types. `packages/mcp-server/src/mental-model-refresh.ts` depends on config types, timer types, the Hindsight plane `send`, and event types. `packages/mcp-server/src/mesh/products.ts` has no imports and reads no store.

## Review notes

Check holder fencing on every claim, insert, finish, release, and restore path in `packages/mcp-server/src/memory-write.ts`, and that v1/v2 digest comparisons stay symmetric. Check that new supersession states in `packages/mcp-server/src/memory-time-travel.ts` cannot leak an unreadable successor's time or advance `as_of_seq`/`chain_head` without a caller-visible candidate. Check that `packages/mcp-server/src/memory-verify.ts` keeps reader output untrusted until `parseEvidence` accepts it. Check family-versus-exact and longest-match behaviour in `packages/mcp-server/src/mesh/products.ts`, closed label sets and memo/pending caps in `packages/mcp-server/src/metrics-history.ts`, and per-model failure isolation in `packages/mcp-server/src/mental-model-refresh.ts`.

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

- `packages/mcp-server/src/memory-time-travel.ts`
- `packages/mcp-server/src/memory-verify.ts`
- `packages/mcp-server/src/memory-write.ts`
- `packages/mcp-server/src/mental-model-refresh.ts`
- `packages/mcp-server/src/mesh/products.ts`
- `packages/mcp-server/src/metrics-history.ts`
