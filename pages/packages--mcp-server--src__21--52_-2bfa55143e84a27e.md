<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"859cd01633fb194eb32c564ab42d106bd3a3d3035c8f625236eaf74f2b806518","sourceSha":"30a770c32111d7ae6bb67dd3dc218ac0ad887d09","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the GreptimeDB ledger client, guest-access confinement, signed agent handoffs, and operator-run Hindsight bank provisioning and canary checks.

## Interface

- `packages/mcp-server/src/greptime.ts` (part shown): `GreptimeClient` methods including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `loopTransitionGraphs`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, anchor accessors for `anchors`, `anchors_evm`, `anchors_zk`, and `anchors_soon`, Anda record accessors, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`. It also exports `METRIC_SAMPLES_TABLE`, metric result/query/point types, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-tenants.ts`: exports `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `NO_GUEST_TENANTS`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, and `guestCall`.
- `packages/mcp-server/src/guest-mcp.ts`: exports `confineTools` and `confineGuestTools`; the latter calls `guestCall` and routes guest `memory_search`/`memory_recall` to `substrate.guestMemorySearch`/`guestMemoryRecall`.
- `packages/mcp-server/src/handoff.ts`: exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffPacket`, `HandoffInput`, `SigningKey`, `HandoffVerdict`, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable entry point accepting `plan` or `apply`, `--surfaces`, and `--as`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps`, and `runCanary`, plus canary argument, check, report, dependency, limit, and outcome types.

## Contracts

- `findByIdempotencyKey` rejects malformed keys, rejects backslash-containing `repo`/`graph_id` before dialect probing completes, validates each returned `id`/`hash`, pages by `"id" > after`, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages without a match.
- `lastHash` returns `chainTips` cache hits directly, otherwise reads a bounded recent window, falls back to an unbounded session read when empty, throws at `MAX_SESSION_ROWS`, and caches the `chainTip(rows)` result.
- `queryEvents` builds filters only from `QUERYABLE_COLUMNS`, `matchIn` on `surface`/`kind`/`repo`, time bounds, cursor, and validated `payloadPair`; `payload` is omitted unless `includePayload` is set.
- `hourLeaves` memoises only closed hours, evicts oldest cache entries beyond `HOUR_LEAVES_CACHE_MAX`, deletes failed cached reads, and `readHourLeaves` throws for non-append ingest mode, non-finite times, missing event rows, duplicate differing hashes, or hashes not matching 64 lowercase hex.
- EVM, ZK, and SOON anchor reads return `[]` only for a `GreptimeError` with `missingTable` that is not `GreptimeUnavailable`; other errors propagate. `recordMetricSamples` validates rows before sending, caps accepted rows at `MAX_METRIC_BATCH`, returns `{stored, drops}` instead of throwing, and `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite window/step, or empty window, returning empty points for a missing table.
- `ping` returns `false` on any error; `probeWritable` returns the previous or shared in-flight probe within `intervalMs`, returns unchanged state for `intervalMs <​= 0`, and records redacted, host-scrubbed, 300-character errors.
- Guest handling is default-deny in the shown code: unassigned surfaces, non-`/mcp`/`/healthz` routes, unlisted JSON-RPC methods, and unlisted tools are refused; `guestMcpRefusal` withholds dispatch for the whole batch when any message is refused. `guestCall` restricts argument keys, repository, surface, memory scope, trust, event kinds, graph ownership, and payload `action` keys at any depth.
- `buildHandoff` requires a non-empty settled goal and both party surfaces, applies per-field and per-list caps, fits packets to `MAX_PACKET_BYTES` by dropping notes, then v2 `open_threads`/`decisions`, then `files`/`blockers`/`dod`, then truncating `goal` to 500 characters. `signHandoff` returns `signature: null` without a signer; `verifyHandoff` distinguishes `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`, comparing with `timingSafeEqual`.

## Connections

- `packages/mcp-server/src/greptime.ts` depends on its internal `sql`, `q`, `probeDialect`, `cellWhere`, `clock`, `ledger`, `chainTips`, and helper functions/constants not defined in the shown part; it reads and writes `agent_events`, `event_ingest`, `anchors*`, `anda_*`, `graph_chain_leaves`, `substrate_health`, and `metric_samples`.
- `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `guest-tenants.ts`, `service.ts`, and `types.ts`, and accesses `server["_registeredTools"]` directly.
- `packages/mcp-server/src/guest-tenants.ts` depends on `types.ts` for graph/surface patterns and `teachable.ts` for `isTeachable`.
- `packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `event.ts` for `canonicalJson`, `redact.ts`, and `types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` depends on `dataplane/bank-provision.ts`, `index-store.ts`, `memory-banks.ts`, `planes/hindsight.ts`, and `redact.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` depends on `planes/hindsight.ts` and `memory-recall.ts`.

## Review notes

- Check every new SQL string in `greptime.ts` for quoted values via `this.q`, explicit limits, keyset rather than offset paging, and whether dialect probing is awaited or deliberately caught.
- Check changes to cache behaviour in `lastHash`, `hourLeaves`, `probeWritable`, and `exportWindow` for stale, shared in-flight, failed-read, and cross-window reuse cases.
- Check guest changes against all three enforcement points shown: registry removal/wrapping in `guest-mcp.ts`, route/method/tool refusal in `guest-tenants.ts`, and per-tool argument rewriting in `guestCall`.
- Check handoff changes for ordering of redaction, capping, fitting, and signing; for `isStoredHandoff` bounds matching `buildHandoff`; and for legacy packets without `lease_handover` or `v2`.
- Check canary changes for cleanup after failure, refusal to reuse a pre-existing canary bank, deadline handling, redacted/capped reasons, and exit codes `0`, `1`, `2`, and `3`.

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
