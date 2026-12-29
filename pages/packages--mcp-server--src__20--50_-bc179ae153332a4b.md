<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/50)","sourcesHash":"7dca1b5b7d52c2de1105ef091dc50b6d00298a906b17d3cfebbf78307add27c2","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (20/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements GreptimeDB ledger access, guest-tenant confinement for the MCP surface, signed agent handoffs, and operator-run Hindsight provisioning and canary checks.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 only): `GreptimeClient`-style methods `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `insertAndaWriteJournal`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, `readMetricHistory`; exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, `MetricSamplesSchemaError`. No external callers are shown in this excerpt.
- `packages/mcp-server/src/guest-tenants.ts`: exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, `guestCall`. `guestCall` and `guestRefusal` are called by `packages/mcp-server/src/guest-mcp.ts`.
- `packages/mcp-server/src/guest-mcp.ts`: exports `confineGuestTools(server, substrate, guests, surface)`, which mutates the MCP server's `_registeredTools` registry directly.
- `packages/mcp-server/src/handoff.ts`: exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `SigningKey`, `signHandoff`, `HandoffVerdict`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`. No callers are shown.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable entry point only; calls `planBankTree`/`applyBankTree` from `dataplane/bank-provision.ts`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: exports `CANARY_USAGE`, `CanaryUsageError`, `CanaryArgs`, `parseCanaryArgs`, `CheckStatus`, `CheckResult`, `CanaryReport`, `CanaryTimer`, `CanaryLimits`, `DEFAULT_CANARY_LIMITS`, `CanaryDeps`, `CanaryOutcome`, `realCanaryDeps`, `runCanary`; its `import.meta.main` block calls `runCanary(realCanaryDeps(args))`.

## Contracts

- `packages/mcp-server/src/greptime.ts`: `findByIdempotencyKey` throws `GreptimeError` for a malformed key, for a backslash in `repo`/`graph_id` before dialect probing completes, for any row without string `id`/`hash`, for a last-page `id` failing `IDEMPOTENCY_ID`, and after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages with no exact `"_ik":"<​key>"}` payload suffix; it returns `null` only on a short page with no match. `lastHash` returns the `chainTips` cache entry if present, throws if the bounded read returns `>= MAX_SESSION_ROWS` rows. `queryEvents` throws `GreptimeError` when `payloadPair` fails `PAYLOAD_KEY_PATTERN`/`isPayloadValue`. `eventsMentioning` throws unless the digest matches `^(?:sha256:)?[0-9a-f]{64}$`. `hourLeaves` throws unless `ensureIngestAppendMode()` returns `true`, and throws naming the event for non-finite ingest times, a missing event row, a non-64-hex hash, or two differing hashes for one id. `cursorPosition`, `latestPosition`, `eventIdsAfter`, `graphIngest`, `firstIngestTimes`, `graphChainLeafHours` throw `GreptimeError` on non-finite times. `recentIngestLag` throws on non-finite `ingested_at`, skips rows with non-finite `event_ts`, clamps negative lag to `0`, and returns `{p95Ms: null, sample: 0}` for an empty sample. `commitEventsNaming` returns `[]` for a sha not matching `^[0-9a-f]{7,40}$`. `ping` never throws (returns `false` on error); `probeWritable` never throws, returns the cached `probe` when `intervalMs <​= 0` or within the interval, and shares one in-flight probe. `exportWindow` throws on a non-ISO cursor `ts` and, via `mergeExportIngest`, when the window exceeds `EXPORT_INGEST_CAP`. `recordMetricSamples` never throws: invalid or over-`MAX_METRIC_BATCH` rows are counted in `drops`, and any failure drops the whole batch under a reason from `metricDropReason`. `readMetricHistory` throws `MetricHistoryInputError` for an unknown series, invalid TTL, non-finite window/step, or empty window, and returns empty points only when the caught error has `missingTable`. `createMetricSamples` throws `MetricSamplesSchemaError` when the live DDL lacks `append_mode = 'true'`.
- `packages/mcp-server/src/guest-tenants.ts`: `parseGuestTenants` returns `{ok:false, problem}` (problem names variables only) for malformed entries, duplicate tenants, duplicate or doubly-held surfaces, unknown shared-graph tenants, non-`GRAPH_ID_PATTERN` ids, and invalid retired seats; retired seats are deleted from `tenantOf` after parsing. `guestRouteRefusal` refuses unassigned surfaces and any pathname outside `/mcp`, `/healthz`. `guestMcpRefusal` refuses the whole batch (no message dispatched) if any message fails `messageRefusal`. `guestCall` refuses tools outside `GUEST_TOOLS`, unexpected argument keys, a `repo` other than `guest/<​tenant>`, a mismatched `surface`, out-of-scope memory reads/writes, non-`agent-claimed` trust, teachable writes, event kinds other than `note`/`warning`, non-`agent` actor, a `graph_id` not owned by the tenant, and payloads that are not records or that contain an `action` key at any depth (iterative walk in `namesAction`).
- `packages/mcp-server/src/guest-mcp.ts`: `confineGuestTools` removes every registered tool when the tenant is `undefined` or the tool is outside `GUEST_TOOLS`; for allowed tools it replaces `tool.handler`, returning a refusal reply when `guestCall` fails, routing `memory_search`/`memory_recall` to `substrate.guestMemorySearch`/`guestMemoryRecall`, refusing when the original handler is not a function, and otherwise invoking the original handler with the confined args.
- `packages/mcp-server/src/handoff.ts`: `buildHandoff` throws `InvalidHandoffError` for a missing/unstable goal, missing `from.surface`/`to.surface`, or an invalid `ts`; fields pass through `line`/`lines` (settle-redact, cap, re-redact until stable, drop if never stable) with per-field caps, and `fitPacket` drops notes, then v2 `open_threads`/`decisions`, then `files`/`blockers`/`dod`, then truncates `goal` to 500 chars, recording counts in `truncated`. `signHandoff` returns the packet with `signature: null` when no signer is given. `verifyHandoff` returns verdicts `malformed`, `unsigned`, `unknown-alg`, `no-keys-configured`, `unknown-key`, or `bad-signature`, using `timingSafeEqual` after a length check. `isStoredHandoff` requires a non-empty goal within `MAX_GOAL`, string lists within caps, valid `from`/`to`, and byte-size limits measured separately for the unsigned packet and the signature.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `parseCanaryArgs` throws `CanaryUsageError` on unknown, valued, positional, or repeated arguments. `runCanary` returns code `2` with no report when `--confirm-throwaway` is absent, config is missing, the suffix fails `SUFFIX`, or the URL is invalid; code `3` when health marks the candidate unreachable; code `1` when any check fails; `0` otherwise. It refuses to use or delete a bank that already existed, always attempts bank deletion once `bankOwned`, and drains in-flight calls up to `drainMs` before deleting.

## Connections

- `packages/mcp-server/src/greptime.ts` depends on its own `this.sql`, `this.q`, `this.cellWhere`, `this.probeDialect`, `this.clock`, `this.ledger.chainLookbackDays`, `this.timeoutMs`, `this.config.url`/`db`, `this.chainTips`, `this.probe`/`probeInFlight`, `this.exportIngest`, and helpers/constants not defined in this excerpt (`GreptimeError`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `chainTip`, `epochMs`, `epochMsAnyUnit`, `queryLimit`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, `parseAnchorRow`, `parseEvmAnchorRow`, `isoTime`, `redact`, `redactKnown`, `canonicalLabels`, `readLabels`, `validMetricRow` inputs `ALL_METRIC_SERIES`, `effectiveHistoryStep`, `parseMetricsHistoryTtl`).
- `packages/mcp-server/src/guest-mcp.ts` imports `McpServer`/`RegisteredTool` types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`, `guestCall`, `guestRefusal`, `GuestTenants` from `guest-tenants.ts`, `Substrate` from `service.ts`, `GuestSurface` from `types.ts`.
- `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, `GuestSurface` from `types.ts` and `isTeachable` from `teachable.ts`; it reads `SUBSTRATE_GUEST_TENANTS`, `SUBSTRATE_GUEST_SHARED_GRAPHS`, `SUBSTRATE_GUEST_RETIRED_SEATS` from the passed `env`.
- `packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, `timingSafeEqual` from `node:crypto`, `canonicalJson` from `event.ts`, `redact` from `redact.ts`, `Surface` from `types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` imports `parseArgs` from `node:util`, `applyBankTree`, `planBankTree`, `ProvisionDeps` from `dataplane/bank-provision.ts`, `IndexStore` from `index-store.ts`, `parseBankName` from `memory-banks.ts`, `hindsightBanksFromEnv`, `hindsightFromEnv` from `planes/hindsight.ts`, `redact` from `redact.ts`; reads `HINDSIGHT_*`, `SUBSTRATE_PG_URL`, `HINDSIGHT_BANK_TOPOLOGY` from the environment.
- `packages/mcp-server/src/hindsight-canary-run.ts` imports the Hindsight client functions and types from `planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `memory-recall.ts`.

## Review notes

- Check any change to keyset pagination (`eventIdsAfter`, `exportWindow`, `readExportIngest`, `findByIdempotencyKey`) preserves ordering columns and the `LIMIT` bound, and that short-page versus full-page termination still distinguishes a genuine miss from an inconclusive lookup.
- Check changes to `chainTips` seeding in `lastHash` against the `>= MAX_SESSION_ROWS` throw and the empty-recent-read fallback to an unbounded session read.
- Check that `guestCall`'s argument allow-lists, `guestRepo` forcing, session prefixing (`guest-<​tenant>:`), and idempotency-key prefixing stay aligned with `GUEST_TOOLS`; a new tool added to the registry is removed for guests by `confineGuestTools` only while it remains absent from `GUEST_TOOLS`.
- Check `buildHandoff` field caps and `fitPacket` drop order together: `isStoredHandoff` bounds must continue to accept every packet `buildHandoff` plus `signHandoff` can produce, including legacy packets with `handover_lease_id` and without `v2`.
- Check the canary's cleanup path: `bankOwned` is set before `ensureBank` returns, so a failed ensure still triggers deletion; verify any new step is gated by `needsBank`/`needsDoc` and that reasons passed through `scrub` cannot carry the API key, URL, or host.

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
