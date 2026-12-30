<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"dd439518d62b45337dc5e7f93f3daa21a7ae01d10cef4deb26bf18ececdebf21","sourceSha":"669bdcadaa5529c055fa312240d287d496abbd18","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides the GreptimeDB ledger read/write methods shown, guest MCP confinement, signed handoff packets, and operator executables for Hindsight bank provisioning and canary checks.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 only): ledger methods including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `loopTransitionGraphs`, cursor/ingest methods `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, verification reads `readEvents`, `graphIngest`, `hourLeaves`, anchor methods for `anchors`, `anchors_evm`, `anchors_zk`, and `anchors_soon`, Anda record methods, `ping`, `probeWritable`, `capacity`, `anchorCoverage`, `exportWindow`, and metrics methods `recordMetricSamples` and `readMetricHistory`. It also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-mcp.ts`: `confineTools(server, allowed)` removes non-allowlisted entries from `server["_registeredTools"]`; `confineGuestTools(server, substrate, guests, surface)` removes guest-disallowed tools and wraps the remainder, routing `memory_search` and `memory_recall` to `substrate.guestMemorySearch`/`guestMemoryRecall`.
- `packages/mcp-server/src/guest-tenants.ts`: `parseGuestTenants`, `NO_GUEST_TENANTS`, `GUEST_TOOLS`, `guestGraphOwner`, `mayUseGraphRoom`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRefusal`, `guestRepo`, and `guestCall`, plus `GuestTenants`, `GuestReason`, `GuestRefusal`, and `GuestCall` types.
- `packages/mcp-server/src/handoff.ts`: `HANDOFF_VERSION`, `HANDOFF_ALG`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`, `InvalidHandoffError`, and the `HandoffPacket`, `HandoffInput`, `HandoffParty`, `HandoffSignature`, `SigningKey`, and `HandoffVerdict` types.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable entry point dispatching `plan` to `planBankTree` and `apply` to `applyBankTree`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps`, and `runCanary`, with canary argument, check, report, dependency, limit, and outcome types.

## Contracts

- `findByIdempotencyKey` in `packages/mcp-server/src/greptime.ts` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, keyset-pages by `id`, matches only payloads ending with the exact `"_ik":"<​key>"}` suffix, returns `null` on a short unmatched page, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full unmatched pages or on malformed row ids/hashes. `lastHash` returns `chainTips` cache first, otherwise reads a bounded recent window, falls back to an unbounded session read when empty, caches the `chainTip` result, and throws at `MAX_SESSION_ROWS`. `queryEvents` builds equality filters only from `QUERYABLE_COLUMNS`, excludes `payload` unless `includePayload` is set, validates `payloadPair` before adding its `LIKE`, and limits via `queryLimit`.
- `hourLeaves` memoises only closed hours when `hourLeavesTtlMs > 0`, evicts failed reads, and `readHourLeaves` throws unless `event_ingest` append mode is confirmed true, and on missing event rows, non-finite times, duplicate differing hashes, or non-64-hex hashes. EVM, ZK, and SOON anchor reads return `[]` only for a `GreptimeError` with `missingTable` that is not `GreptimeUnavailable`; other errors propagate.
- `recordMetricSamples` validates rows through `validMetricRow` and `ALL_METRIC_SERIES`, caps accepted rows at `MAX_METRIC_BATCH`, catches DDL/insert failures, and reports them as counted `drops` instead of throwing. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite bounds, or an empty window, and returns empty points only for the missing-table case.
- `parseGuestTenants` in `packages/mcp-server/src/guest-tenants.ts` rejects duplicate tenants, surfaces, or shared-graph tenants, unknown tenants in shared graphs, invalid graph ids, and invalid retired seats; retired surfaces are deleted from `tenantOf` after parsing. `guestCall` rejects tools outside `GUEST_TOOLS`, unexpected argument keys, foreign `repo`/`surface` values, non-`agent:<​surface>` memory scopes, teachable `memory_write` entries, event kinds other than `note`/`warning`, non-tenant `graph_id` values, and payloads that are not records or contain an `action` key at any depth.
- `buildHandoff` in `packages/mcp-server/src/handoff.ts` requires a non-empty settled goal and both party surfaces, applies per-field caps, records cap/fit losses in `truncated`, and fits the packet to `MAX_PACKET_BYTES` by dropping notes, then v2 threads/decisions, then files/blockers/dod, then truncating the goal. `signHandoff` returns a null signature when no signer is supplied; `verifyHandoff` distinguishes `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`, comparing digests with `timingSafeEqual`.
- `runCanary` in `packages/mcp-server/src/hindsight-canary-run.ts` returns code 2 without `--confirm-throwaway` or Hindsight config, code 3 when health marks the candidate unreachable, code 1 on any failed check, and otherwise code 0; it deletes the canary bank only when this run created and still owns it.

## Connections

- `packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `probeDialect`, `cellWhere`, `clock`, `ledger`, `chainTips`, `ensureIngestAppendMode`, and configuration fields, and on helpers/constants referenced but not shown here, including `chainTip`, `epochMs`, `epochMsAnyUnit`, `hourStart`, `hourEnd`, `isClosed`, `queryLimit`, `parseAnchorRow`, `parseEvmAnchorRow`, `parseZkAnchorRow`, `parseSoonAnchorRow`, `parseMetricsHistoryTtl`, `canonicalLabels`, and `readLabels`.
- `packages/mcp-server/src/guest-mcp.ts` imports `McpServer`/`RegisteredTool` types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`, `guestCall`, and `guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and types from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, and `GuestSurface` from `packages/mcp-server/src/types.ts`, and `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` imports `parseArgs` from `node:util`, provisioning from `packages/mcp-server/src/dataplane/bank-provision.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, `parseBankName` from `packages/mcp-server/src/memory-banks.ts`, Hindsight environment helpers from `packages/mcp-server/src/planes/hindsight.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/hindsight-canary-run.ts` imports the Hindsight client functions from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.

## Review notes

- For `packages/mcp-server/src/greptime.ts`, check any change to SQL string construction against `q` quoting, keyset predicates, `LIMIT` clamping, and the exact-suffix idempotency match; check cache changes in `lastHash`, `hourLeaves`, `probeWritable`, and `exportWindow` for stale or cross-window state; check missing-table handling so only the coded `missingTable` case becomes empty results.
- For `packages/mcp-server/src/guest-tenants.ts` and `packages/mcp-server/src/guest-mcp.ts`, check allowlist additions in `GUEST_TOOLS`, `GUEST_ROUTES`, and `GUEST_METHODS` together with `guestCall` argument filtering, and verify `confineGuestTools` still removes tools when the tenant is undefined.
- For `packages/mcp-server/src/handoff.ts`, check field additions against `signingInput`, `MAX_PACKET_BYTES`, `MAX_SIGNATURE_BYTES`, `fitPacket` ordering, and `isStoredHandoff` bounds, since packet shape changes affect signature verification of stored packets.
- For `packages/mcp-server/src/hindsight-canary-run.ts`, check cleanup ownership flags, deadline/drain handling, and redaction of reasons; for `packages/mcp-server/src/hindsight-bank-tree-run.ts`, check surface validation and that `plan` still avoids the apply path.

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
