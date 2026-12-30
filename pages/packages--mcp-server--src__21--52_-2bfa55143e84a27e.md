<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"657861a9f647c828c2301abc7c5180e96a59af21332addcb67b90eb3e89c1cee","sourceSha":"28efc461a8f7ed96b74997fe70ee5d1462c01b76","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the GreptimeDB ledger read/write surface, guest confinement, signed handoffs, and operator entry points for Hindsight provisioning and canary checks.

## Interface

`packages/mcp-server/src/greptime.ts` (part 2 of 2 only) exports methods `findByIdempotencyKey`, `lastHash`, `queryEvents`, `loopTransitionGraphs`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `ensureZkAnchorsTable`, `zkAnchorsBetween`, `zkAnchorForPeriod`, `insertZkAnchor`, `ensureSoonAnchorsTable`, `soonAnchorsBetween`, `soonAnchorForPeriod`, `insertSoonAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `insertAndaWriteJournal`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, `readMetricHistory`, plus `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`. `packages/mcp-server/src/guest-mcp.ts` exports `confineTools` and `confineGuestTools`, which mutate `server["_registeredTools"]`. `packages/mcp-server/src/guest-tenants.ts` exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, and `guestCall`. `packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `SigningKey`, `signHandoff`, `HandoffVerdict`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`. `packages/mcp-server/src/hindsight-bank-tree-run.ts` is an executable with `plan|apply`. `packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `CanaryArgs`, `parseCanaryArgs`, `CheckStatus`, `CheckResult`, `CanaryReport`, `CanaryTimer`, `CanaryLimits`, `DEFAULT_CANARY_LIMITS`, `CanaryDeps`, `CanaryOutcome`, `realCanaryDeps`, and `runCanary`.

## Contracts

`findByIdempotencyKey` throws `GreptimeError` for a malformed key, for `\` in `repo`/`graph_id` before dialect probing succeeds, for a row without string `id`/`hash`, for a last-page `id` failing `IDEMPOTENCY_ID`, and after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages with no payload suffix match; it returns `null` only when a short page has no match. `lastHash` returns `chainTips` cache when present, otherwise queries the bounded window then the unbounded session, throws at `MAX_SESSION_ROWS`, and stores `chainTip(rows)`. `queryEvents` builds filters only from `QUERYABLE_COLUMNS`, `matchIn` for `surface`/`kind`/`repo`, `since`/`until`, `after`, and validated `payloadPair`; invalid `payloadPair` throws. `recentIngestLag` throws on non-finite `ingested_at`, skips non-finite `event_ts`, clamps negative lag to `0`, and returns `{p95Ms: null, sample: 0}` when no usable lags remain. `eventIdsAfter` deduplicates by `event_id`, keeping the first in `(ingested_at, event_id)` order. `eventsByIds` returns `[]` for empty input and bounds by `"ts" BETWEEN` only when every position has finite `eventTs`. `hourLeaves` throws unless ingest append mode is confirmed `true`, and throws for missing event rows, duplicate differing hashes, invalid hashes, or non-finite times. EVM/ZK/SOON anchor reads catch only non-`GreptimeUnavailable` `GreptimeError` with `missingTable` and return `[]`; other errors propagate. `recordMetricSamples` counts invalid/capped rows, caps accepted rows at `MAX_METRIC_BATCH`, and catches all write failures into drop reasons instead of throwing. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite/empty windows; missing table returns empty points. Guest code is default-deny: unassigned surfaces, non-`/mcp`/`/healthz` routes, non-listed JSON-RPC methods/tools, extra arguments, wrong `repo`/`surface`/`scope`, teachable `memory_write`, non-`note`/`warning` events, guest `graph_id` not owned by the tenant, and payloads containing `action` at any depth are refused. `buildHandoff` throws `InvalidHandoffError` without goal or surfaces or with invalid `ts`, settles redaction, caps fields, fits to `MAX_PACKET_BYTES`, and records `truncated`; `signHandoff` returns unsigned copy when signer is `null`; `verifyHandoff` distinguishes `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`, using `timingSafeEqual` only after equal-length check. `isStoredHandoff` checks shape, caps, and byte budgets without judging signature validity. Canary `parseCanaryArgs` rejects unknown, valued, positional, or repeated flags; `runCanary` returns codes `2` for refusal, `3` for unreachable, `1` for any failed check, `0` otherwise, and deletes only a bank it created and owns.

## Connections

`packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `probeDialect`, `cellWhere`, `chainTips`, `clock`, `config`, `ledger.chainLookbackDays`, `timeoutMs`, export-ingest cache, and helpers including `chainTip`, `epochMs`, `epochMsAnyUnit`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, `queryLimit`, `parseAnchorRow`, `parseEvmAnchorRow`, `parseZkAnchorRow`, `parseSoonAnchorRow`, `isoTime`, `redact`, `redactKnown`, `canonicalLabels`, `validMetricRow`, `ALL_METRIC_SERIES`, `parseMetricsHistoryTtl`, `effectiveHistoryStep`, `readLabels`, and constants for limits and tables. `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `GUEST_TOOLS`/`guestCall`/`guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, and `GuestSurface` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/guest-tenants.ts` depends on `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, `GuestSurface` from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`. `packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/hindsight-bank-tree-run.ts` depends on `planBankTree`/`applyBankTree` from `packages/mcp-server/src/dataplane/bank-provision.ts`, `IndexStore`, `parseBankName`, `hindsightBanksFromEnv`/`hindsightFromEnv`, and `redact`. `packages/mcp-server/src/hindsight-canary-run.ts` depends on Hindsight client functions from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.

## Review notes

Check any new Greptime query for quoted values via `q`, bounded limits, explicit ordering, and whether errors must throw rather than become misses or empty results. Preserve keyset paging, first-record ingest semantics, append-mode checks, and missing-table handling. For guest changes, verify additions to tools, routes, methods, argument allow-lists, tenant parsing, retired seats, shared graphs, and `guestCall` rewriting cannot widen access. For handoffs, verify redaction stability before signing, byte fitting, `truncated` recording, legacy `v2`/lease fields, and `isStoredHandoff` bounds. For metrics, verify allow-list validation, drop accounting, TTL parsing, append-mode DDL check, and missing-table read behaviour. For canary or bank-tree runs, verify no secrets are printed, cleanup only removes run-owned banks, deadlines and drain behaviour remain bounded, and exit codes still map refusal/unreachable/failure as coded.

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
