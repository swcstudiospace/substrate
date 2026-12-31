<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/52)","sourcesHash":"af15cdddf471d2c4bb6996c611b9bf595e5e3522bfede31eb694accd3f8c45b1","sourceSha":"ee4323dea20eed73b5037f9b85eeb2d3684a3749","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the GreptimeDB ledger client methods shown, guest-access confinement, signed handoff packets, and two Hindsight operator runners.

Interface
- In `packages/mcp-server/src/greptime.ts` (part 2 only), the client exposes event reads and writes including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `eventsByIds`, `readEvents`, `hourLeaves`, anchor and EVM/ZK/SOON anchor accessors, Anda decision/recall/sleep/write-journal inserts, chain-leaf and ingest queries, `ping`, `probeWritable`, `capacity`, `anchorCoverage`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`; it also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-mcp.ts` exports `confineTools` and `confineGuestTools`, which edit `server["_registeredTools"]` directly.
- `packages/mcp-server/src/guest-tenants.ts` exports `parseGuestTenants`, `NO_GUEST_TENANTS`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, and related types.
- `packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`, `InvalidHandoffError`, and packet types.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` is an executable with no exports shown; `packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps`, `runCanary`, and canary types.

Contracts
- `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, matches the payload suffix `"_ik":"<​key>"}` in code, returns `null` only on a short page with no match, and throws `GreptimeError` after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages, on non-string `id`/`hash`, or on a last id failing `IDEMPOTENCY_ID`.
- `lastHash` returns `chainTips` cache hits, otherwise reads bounded then unbounded session rows, and throws when the read reaches `MAX_SESSION_ROWS`; `queryEvents` throws on an invalid `payloadPair`; `eventsMentioning` throws on a non-sha256 digest; `hourLeaves`/`readHourLeaves` throw on missing event rows, non-finite times, duplicate differing hashes, or non-64-hex hashes.
- `readEvmAnchors`, `readZkAnchors`, and `readSoonAnchors` return `[]` only for a `GreptimeError` with `missingTable` that is not `GreptimeUnavailable`, and rethrow otherwise; `ping` returns `false` on any error; `probeWritable` returns `{...this.probe}` and does not throw; `recordMetricSamples` returns `{stored, drops}` instead of throwing.
- Guest code is allowlist-based in the shown code: `parseGuestTenants` returns `{ok:false, problem}` for malformed tenant, surface, graph, or retired-seat values; `guestMcpRefusal` returns `undefined` only when every message passes; `guestCall` rejects tools outside `GUEST_TOOLS`, extra arguments, mismatched `repo`/`surface`, non-own memory scope, non-`note`/`warning` event kinds, foreign `graph_id`, and payloads containing `action` at any depth.
- `buildHandoff` throws `InvalidHandoffError` for a missing goal, `from.surface`, `to.surface`, or invalid `ts`; `signHandoff` returns `signature: null` when `signer` is null; `verifyHandoff` returns verdict objects with reasons including `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`; `isStoredHandoff` checks field types, list caps, and byte budgets.

Connections
- `packages/mcp-server/src/greptime.ts` builds SQL through `this.sql`, `this.q`, `this.cellWhere`, `this.probeDialect`, and internal helpers and constants not shown in this part.
- `packages/mcp-server/src/guest-mcp.ts` imports SDK types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`/`guestCall`/`guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and calls `substrate.guestMemorySearch` and `substrate.guestMemoryRecall` for guest memory reads.
- `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, and `GuestSurface` from `packages/mcp-server/src/types.ts`, plus `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` uses `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` uses `packages/mcp-server/src/dataplane/bank-provision.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/hindsight-canary-run.ts` uses `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.

Review notes
- Check any change to SQL construction, keyset cursors, `LIMIT` clamping, cache TTL/eviction, and missing-table handling in `packages/mcp-server/src/greptime.ts`, especially paths that convert errors into `null`, `[]`, `false`, or dropped metric rows.
- Check that `GUEST_TOOLS`, route/method allowlists, `guestCall` argument lists, and the `memory_search`/`memory_recall` special cases in `packages/mcp-server/src/guest-mcp.ts` stay consistent.
- Check that `buildHandoff` caps, redaction settling, `fitPacket` truncation, canonical signing input, and `isStoredHandoff` bounds change together.
- Check canary flag parsing, deadline/skip propagation, pending-call draining, and bank deletion ownership in `packages/mcp-server/src/hindsight-canary-run.ts`, and plan-versus-apply exit codes in `packages/mcp-server/src/hindsight-bank-tree-run.ts`.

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
