<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/51)","sourcesHash":"e39a8070a486455f5e3814197513ec5423d761383f720d9ac1120dca2f8bd479","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the GreptimeDB ledger client, guest-tenant confinement, signed handoff packets, and two operator-run Hindsight provisioning and canary executables.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 of 2 only): `GreptimeClient` methods including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, anchor reads/writes for `anchors`, `anchors_evm`, `anchors_zk`, and `anchors_soon`, Anda decision/recall/sleep/write-journal writes and reads, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`; plus exported `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-tenants.ts`: `NO_GUEST_TENANTS`, `GUEST_TOOLS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, and types `GuestTenants`, `GuestReason`, `GuestRefusal`, `GuestCall`.
- `packages/mcp-server/src/guest-mcp.ts`: `confineTools` and `confineGuestTools`, which operate on an MCP server registry; `confineGuestTools` calls `guestCall` and, for `memory_search`/`memory_recall`, `Substrate.guestMemorySearch`/`guestMemoryRecall`.
- `packages/mcp-server/src/handoff.ts`: `HANDOFF_VERSION`, `HANDOFF_ALG`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`, `InvalidHandoffError`, and packet/signature/input/verdict types.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable entry point only in the shown source; it calls `planBankTree` or `applyBankTree`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `realCanaryDeps`, `runCanary`, `DEFAULT_CANARY_LIMITS`, and canary report/limit/dependency types; its `import.meta.main` guard parses arguments and exits with `runCanary`'s code.

## Contracts

- `findByIdempotencyKey` in `packages/mcp-server/src/greptime.ts` throws `GreptimeError` for a malformed key, for backslash-containing `repo`/`graph_id` before dialect probing succeeds, for rows without string `id`/`hash`, for a last-page id failing `IDEMPOTENCY_ID`, and after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages without an exact payload-suffix match; a short page without a match returns `null`.
- `lastHash` returns a cached `chainTips` value when present; otherwise it reads a lookback window, falls back to an unbounded session read when that window is empty, throws when the read reaches `MAX_SESSION_ROWS`, and caches the `chainTip(rows)` result when `chainTips` exists.
- `queryEvents` excludes `payload` unless `includePayload` is set, builds equality filters only from `QUERYABLE_COLUMNS`, validates `payloadPair` against `PAYLOAD_KEY_PATTERN` and `isPayloadValue`, and applies `queryLimit(query.limit)`.
- `eventsMentioning` throws unless the digest matches an optional `sha256:` prefix plus 64 lowercase hex digits; `commitEventsNaming` returns `[]` for a sha not matching 7–40 hex characters and otherwise searches a seven-character lowercased prefix.
- `hourLeaves` throws unless `ensureIngestAppendMode()` returns `true`, and throws for non-finite ingest/event times, a missing event row, a hash that is not 64 lowercase hex, or two different stored hashes for one id.
- `readEvmAnchors`, `readZkAnchors`, and `readSoonAnchors` return `[]` only for a `GreptimeError` that is not `GreptimeUnavailable` and has `missingTable`; other errors are rethrown. `ping` returns `false` on any error; `probeWritable` never throws and returns `{ ...this.probe }`, with `intervalMs <​= 0` returning the stored probe without writing.
- `recordMetricSamples` never throws to its caller: invalid or over-`MAX_METRIC_BATCH` rows are counted in `drops`, and DDL/insert failures drop the whole accepted batch under `metricDropReason`. `readMetricHistory` throws `MetricHistoryInputError` for an unlisted series, an invalid TTL, non-finite or oversized window/step values, or an empty window, and returns `{ points: [], stepS }` for a missing `metric_samples` table.
- `parseGuestTenants` in `packages/mcp-server/src/guest-tenants.ts` returns `{ ok: false, problem }` for malformed tenant/surface/graph entries, duplicate tenants or surfaces, shared graphs naming unknown tenants or non-`GRAPH_ID_PATTERN` ids, and invalid retired seats; retired surfaces are deleted from `tenantOf` after parsing. `guestCall` refuses tools outside `GUEST_TOOLS`, unexpected argument keys, a non-tenant `repo` or `surface`, non-`agent:<​surface>` memory scopes, non-`agent-claimed` trust, teachable writes, guest `events_emit` kinds other than `note`/`warning`, and payloads naming `action` at any depth.
- `guestMcpRefusal` returns `undefined` only when every message passes; otherwise no message is dispatched, id-bearing refused messages receive JSON-RPC replies, and id-bearing allowed messages in the same batch receive a `batch not dispatched` error.
- `buildHandoff` in `packages/mcp-server/src/handoff.ts` throws `InvalidHandoffError` for a missing/unstable goal, missing `from.surface` or `to.surface`, or an invalid `ts`; it redacts and caps fields, records drops in `truncated`, and fits the unsigned packet to `MAX_PACKET_BYTES`. `signHandoff` returns `signature: null` when no signer is supplied. `verifyHandoff` returns distinct verdicts for `unsigned`, `unknown-alg`, `malformed`, `no-keys-configured`, `unknown-key`, and `bad-signature`, and compares digests with `timingSafeEqual`.
- `runCanary` in `packages/mcp-server/src/hindsight-canary-run.ts` returns code `2` without a report for missing `--confirm-throwaway`, missing Hindsight configuration, or an invalid random suffix; code `3` when health/version marks the candidate unreachable; code `1` when any check fails; and `0` otherwise. `parseCanaryArgs` throws `CanaryUsageError` for duplicate, valued, positional, or unknown arguments.

## Connections

- `packages/mcp-server/src/greptime.ts` depends, in the shown part, on the client's own `sql`, `q`, `probeDialect`, `cellWhere`, `ensureIngestAppendMode`, `clock`, `config`, `timeoutMs`, `ledger`, `chainTips`, `probe`, `probeInFlight`, and `exportIngest` members, whose definitions are not in this part. It reads and writes `agent_events`, `event_ingest`, the anchor tables, `anda_decision_links`, `anda_recall_runs`, `anda_sleep_runs`, `anda_write_journal`, `graph_chain_leaves`, `metric_samples`, the `HEALTH_TABLE`, and `information_schema` tables.
- `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `guest-tenants.ts`, `service.ts`, and `types.ts`. `packages/mcp-server/src/guest-tenants.ts` depends on `types.ts` and `teachable.ts`.
- `packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `event.ts` for `canonicalJson`, `redact.ts`, and `types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` depends on `node:util`, `dataplane/bank-provision.ts`, `index-store.ts`, `memory-banks.ts`, `planes/hindsight.ts`, and `redact.ts`, and reads `HINDSIGHT_*`, `SUBSTRATE_PG_URL`, and `HINDSIGHT_BANK_TOPOLOGY` from the environment.
- `packages/mcp-server/src/hindsight-canary-run.ts` depends on `planes/hindsight.ts` functions and `memory-recall.ts` for `DEFAULT_RECALL_BUDGET_MS`; all network, time, randomness, delay, and output behaviour is injected through `CanaryDeps`.

## Review notes

- In `packages/mcp-server/src/greptime.ts`, check any change to paging, caps, or bounds (`IDEMPOTENCY_LOOKUP_MAX_PAGES`, `MAX_SESSION_ROWS`, `queryLimit`, `IN_BATCH`, `EXPORT_INGEST_CAP`, metric point/batch caps) against the throw-versus-`null`/`[]` behaviour above, and check that new SQL values still pass through `q` or fixed column lists.
- In `packages/mcp-server/src/guest-tenants.ts` and `packages/mcp-server/src/guest-mcp.ts`, check additions to `GUEST_TOOLS`, `GUEST_ROUTES`, `GUEST_METHODS`, and per-tool argument allowlists together; `confineGuestTools` removes non-allowlisted registered tools, but `guestCall` confinement applies only to the argument shapes it names.
- In `packages/mcp-server/src/handoff.ts`, check that field caps, `fitPacket` trimming order, and `MAX_PACKET_BYTES`/`MAX_SIGNATURE_BYTES` stay consistent between `buildHandoff` and `isStoredHandoff`, and that signing still covers the final stored form.
- In `packages/mcp-server/src/hindsight-canary-run.ts`, check that cleanup still runs after failures, that a pre-existing canary bank is not deleted, and that scrubbing still covers the API key, URL, and URL host before any reason is emitted.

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

- `packages/mcp-server/src/greptime.ts`
- `packages/mcp-server/src/guest-mcp.ts`
- `packages/mcp-server/src/guest-tenants.ts`
- `packages/mcp-server/src/handoff.ts`
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`
- `packages/mcp-server/src/hindsight-canary-run.ts`
