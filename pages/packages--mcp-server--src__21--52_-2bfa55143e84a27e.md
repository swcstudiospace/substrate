<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"224ade6023c3d7fa1235d713d1700e365892add5e184ededf6d113123e926ac9","sourceSha":"c305f9b68c684e0969fbba9104642c2f983c22b2","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements GreptimeDB ledger access, guest-tenant confinement for MCP and HTTP callers, signed agent handoffs, and operator-run Hindsight provisioning and canary checks.

## Interface

In `packages/mcp-server/src/greptime.ts` (part 2 of 2 only was shown), the client class exposes ledger reads and writes including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `loopTransitionGraphs`, `cursorPosition`, `ingestTimeOf`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, anchor and EVM/ZK/SOON anchor accessors, Anda decision/recall/sleep/write-journal writers, `insertGraphChainLeaves`, `hourChainLeaves`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`; it also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.

`packages/mcp-server/src/guest-mcp.ts` exports `confineTools` and `confineGuestTools`. `packages/mcp-server/src/guest-tenants.ts` exports `NO_GUEST_TENANTS`, `GUEST_TOOLS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, and the `GuestTenants`, `GuestReason`, `GuestRefusal`, and `GuestCall` types.

`packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `SigningKey`, `HandoffVerdict`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.

`packages/mcp-server/src/hindsight-bank-tree-run.ts` is an executable entry point with no exported names shown. `packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `realCanaryDeps`, `runCanary`, `DEFAULT_CANARY_LIMITS`, and its argument, check, report, timer, limit, dependency, and outcome types.

## Contracts

`findByIdempotencyKey` in `packages/mcp-server/src/greptime.ts` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, validates that returned rows have string `id` and `hash`, matches `payload` by exact suffix, returns `null` only after a short page, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages or on an unpageable last id. `lastHash` returns a cached `chainTips` value when present, otherwise reads a bounded window then falls back to an unbounded session read, and throws when the read reaches `MAX_SESSION_ROWS`. `queryEvents` builds filters only from `QUERYABLE_COLUMNS`, `matchIn` on `surface`/`kind`/`repo`, time bounds, cursor, and a validated `payloadPair`. `eventsMentioning` rejects non-sha256 digests. `hourLeaves` throws on missing event rows, duplicate differing hashes, non-hex hashes, and non-finite times. `recordMetricSamples` never throws; it validates rows, caps batches, and returns drop counts by reason. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite window/step, or empty window, and returns an empty point list only for a missing-table `GreptimeError` that is not `GreptimeUnavailable`.

In `packages/mcp-server/src/guest-tenants.ts`, `parseGuestTenants` returns `{ok:false, problem}` for malformed tenant, surface, shared-graph, duplicate, or retired-seat values, and removes retired seats from `tenantOf`. `guestCall` rejects tools outside `GUEST_TOOLS`, extra arguments for confined tools, mismatched `repo` or `surface`, non-`agent:<​surface>` memory scopes, non-`agent-claimed` trust, teachable memory writes, event kinds other than `note`/`warning`, non-`agent` actors, graph ids not owned by the tenant, and payloads containing an `action` key at any depth. `guestMcpRefusal` returns `undefined` only when every message passes; otherwise it builds per-message replies and dispatches none.

In `packages/mcp-server/src/guest-mcp.ts`, `confineTools` removes every registered tool not in the allowed set, and `confineGuestTools` removes all tools when no tenant holds the surface, otherwise wraps allowed handlers through `guestCall` and routes `memory_search`/`memory_recall` to `substrate.guestMemorySearch`/`guestMemoryRecall`.

In `packages/mcp-server/src/handoff.ts`, `buildHandoff` throws `InvalidHandoffError` for a missing goal, `from.surface`, `to.surface`, or invalid `ts`; it redacts and caps fields, records drops in `truncated`, and fits packets under `MAX_PACKET_BYTES` by trimming notes, v2 threads/decisions, files, blockers, dod, then goal. `signHandoff` returns the packet unsigned when no signer is given; otherwise it HMAC-SHA256 signs the canonical JSON with only `signature.value` removed. `verifyHandoff` returns verdict objects for unsigned, unknown-alg, unknown-key, no-keys-configured, malformed, and bad-signature cases, using `timingSafeEqual` after a length check. `isStoredHandoff` checks stored field types and bounds and rejects serialisation failures.

In `packages/mcp-server/src/hindsight-canary-run.ts`, `parseCanaryArgs` rejects unknown, valued, positional, or repeated arguments. `runCanary` returns code 2 without `--confirm-throwaway` or without Hindsight config, code 3 when liveness marks the candidate unreachable, code 1 on any failed check, and code 0 otherwise; it refuses to reuse or delete a pre-existing canary bank.

## Connections

`packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `probeDialect`, `cellWhere`, `ensureIngestAppendMode`, clock, ledger config, and module constants and helpers referenced in the shown code, including `chainTip`, `epochMs`, `epochMsAnyUnit`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, `parseAnchorRow`, `parseEvmAnchorRow`, `parseZkAnchorRow`, `parseSoonAnchorRow`, `queryLimit`, `assertIsoWindow`, `isoTime`, `redact`, `redactKnown`, and metric label helpers.

`packages/mcp-server/src/guest-mcp.ts` imports `McpServer`/`RegisteredTool` types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`/`guestCall`/`guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and types from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/guest-tenants.ts` imports graph and guest-surface definitions from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`.

`packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.

`packages/mcp-server/src/hindsight-bank-tree-run.ts` imports `parseArgs` from `node:util`, provisioning from `packages/mcp-server/src/dataplane/bank-provision.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, `parseBankName` from `packages/mcp-server/src/memory-banks.ts`, Hindsight environment helpers from `packages/mcp-server/src/planes/hindsight.ts`, and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` imports Hindsight client functions from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.

## Review notes

Check any change to SQL construction in `packages/mcp-server/src/greptime.ts` for values still passing through `q`, keyset cursors advancing on `(ts, id)` or `(ingested_at, event_id)`, and limits remaining bounded; check cache changes in `chainTips`, `hourLeavesCache`, and `exportIngest` for stale or cross-window reuse, and missing-table handling so only the shown `GreptimeError`/`missingTable` case is swallowed.

Check guest changes across `packages/mcp-server/src/guest-tenants.ts` and `packages/mcp-server/src/guest-mcp.ts` together: `GUEST_TOOLS`, route and method sets, argument allowlists, and the private `server["_registeredTools"]` access must stay consistent, and a new tool must be removed or confined by default.

Check handoff changes for `canonicalJson` field coverage, the redaction-settling loop in `settle`/`line`, per-field caps, `fitPacket` trim order, and `isStoredHandoff` bounds staying aligned with `buildHandoff`.

Check canary changes for cleanup ordering, the pending-call drain before bank deletion, secret scrubbing of reasons, and exit-code mapping; check `packages/mcp-server/src/hindsight-bank-tree-run.ts` for `plan` remaining write-free in the shown dispatch and `apply` propagating failures to exit code 1.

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
