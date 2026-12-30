<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"e39a8070a486455f5e3814197513ec5423d761383f720d9ac1120dca2f8bd479","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements GreptimeDB ledger access, guest-tenant confinement for MCP and HTTP callers, signed handoff packets, and operator runners for Hindsight bank provisioning and contract checks.

## Interface

`packages/mcp-server/src/greptime.ts` (part 2 of 2 only) continues a client class with `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, anchor reads/writes for `anchors`, `anchors_evm`, `anchors_zk` and `anchors_soon`, Anda decision/recall/sleep/write-journal writes and reads, graph-chain leaf writes/reads, ingest lookups, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples` and `readMetricHistory`. It also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError` and `MetricSamplesSchemaError`. `packages/mcp-server/src/guest-tenants.ts` exports `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `NO_GUEST_TENANTS`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo` and `guestCall`. `packages/mcp-server/src/guest-mcp.ts` exports `confineTools` and `confineGuestTools`, which mutate `server["_registeredTools"]`. `packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff` and `InvalidHandoffError`. `packages/mcp-server/src/hindsight-bank-tree-run.ts` is a CLI with `plan` (default) and `apply`. `packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps` and `runCanary`.

## Contracts

In `packages/mcp-server/src/greptime.ts`, `findByIdempotencyKey` throws `GreptimeError` for malformed keys, backslashes before dialect probing, non-string `id`/`hash`, unpageable last ids, and exhaustion of `IDEMPOTENCY_LOOKUP_MAX_PAGES`; it returns `null` only on a short page with no payload suffix match. `lastHash` returns `chainTips` cache first, otherwise queries a bounded window then an unbounded session read, and throws at `MAX_SESSION_ROWS`. `queryEvents` builds `WHERE` clauses only from `QUERYABLE_COLUMNS`, `matchIn` on `surface`/`kind`/`repo`, time bounds, cursor and validated `payloadPair`. `hourLeaves`, `graphIngest`, `firstIngestTimes`, `eventIdsAfter`, `cursorPosition`, `latestPosition` and `recentIngestLag` throw on non-finite times; `eventsMentioning` throws on non-sha256 digests; `commitEventsNaming` returns `[]` unless the sha matches 7-40 hex. `probeWritable` never throws and caches by interval; `recordMetricSamples` never throws and returns `{stored, drops}`; `readMetricHistory` throws `MetricHistoryInputError` for unknown series, bad TTL, non-finite or empty windows, and returns empty points only for missing-table errors. In `packages/mcp-server/src/guest-tenants.ts`, unassigned surfaces, non-`/mcp`/`/healthz` routes, non-listed JSON-RPC methods/tools, extra arguments, wrong `repo`/`surface`/`scope`, teachable writes, non-`note`/`warning` events, payloads containing `action` at any depth, and graph ids not owned by the tenant produce `GuestRefusal` values. `guestMcpRefusal` returns `undefined` only when every message passes, otherwise builds per-id replies and dispatches nothing. In `packages/mcp-server/src/handoff.ts`, `buildHandoff` throws `InvalidHandoffError` without goal or surfaces or with invalid `ts`; `line`/`lines` redact, settle, cap and may drop unstable text; `fitPacket` drops notes, then v2 threads/decisions, then `files`/`blockers`/`dod`, then truncates `goal`, recording `truncated`. `signHandoff` returns `signature: null` with no signer. `verifyHandoff` returns verdict objects and uses `timingSafeEqual` only after equal-length check. `isStoredHandoff` rejects non-objects, empty/oversized goal, oversized lists, and unsigned-packet or signature byte budgets exceeded.

## Connections

`packages/mcp-server/src/greptime.ts` depends on its own unseen class members (`this.sql`, `this.q`, `this.probeDialect`, `this.cellWhere`, `this.chainTips`, `this.config`, `this.clock`, `this.timeoutMs`, `this.probe`, `this.probeInFlight`, `this.exportIngest`, `ensureIngestAppendMode`) and helpers/constants not defined in the shown part (`chainTip`, `epochMs`, `epochMsAnyUnit`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, `parseAnchorRow`, `parseEvmAnchorRow`, `parseZkAnchorRow`, `parseSoonAnchorRow`, `queryLimit`, `parseMetricsHistoryTtl`, `effectiveHistoryStep`, `validMetricRow` uses `canonicalLabels`, `readLabels`, `ALL_METRIC_SERIES`, `redactKnown`, `redact`). `packages/mcp-server/src/guest-mcp.ts` imports from `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`, and calls `substrate.guestMemorySearch`/`guestMemoryRecall` for guest reads. `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface` and `isTeachable`. `packages/mcp-server/src/handoff.ts` uses `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts` and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/hindsight-bank-tree-run.ts` uses `dataplane/bank-provision.ts`, `index-store.ts`, `memory-banks.ts`, `planes/hindsight.ts` and `redact.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` uses `planes/hindsight.ts` functions and `DEFAULT_RECALL_BUDGET_MS` from `memory-recall.ts`.

## Review notes

Check any new GreptimeDB method for quoted values via `this.q`, bounded `LIMIT`s, explicit `GreptimeError` on malformed rows/times rather than `null`/empty returns, and missing-table handling that excludes `GreptimeUnavailable`. Check guest changes against every allowlist (`GUEST_TOOLS`, routes, methods, per-tool argument lists) and the batch non-dispatch path in `guestMcpRefusal`. Check handoff changes for ordering of redaction before signing, byte-budget measurement excluding/including signature as in `isStoredHandoff`, and legacy packet fields (`lease_handover`, `handover_lease_id`, absent `v2`) remaining readable. Check canary changes for cleanup after failure, refusal to reuse a pre-existing bank, deadline/drain handling, and scrubbing of key/URL/host from reasons.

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
