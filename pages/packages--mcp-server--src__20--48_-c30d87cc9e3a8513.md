<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/48)","sourcesHash":"6cdf57f1c383392ff881fb02bd538d570adf309b8b515067b3bac9a1a715c9b0","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the shown GreptimeDB ledger methods, guest-tenant confinement for MCP tools, signed handoff packets, and Hindsight canary and fake test support.

## Interface (exported names and what calls them)

In the shown portion of `packages/mcp-server/src/greptime.ts`, the client exports methods including `recordIngest`, `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`, plus `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`. Callers of these methods are not shown in the given portion.

`packages/mcp-server/src/guest-mcp.ts` exports `confineGuestTools(server, substrate, guests, surface)`, which iterates `server["_registeredTools"]`, removes non-allowlisted tools, and wraps allowed handlers. `packages/mcp-server/src/guest-tenants.ts` exports `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, `guestRefusal`, and related types; `confineGuestTools` calls `guestCall`, `guestRefusal`, and `substrate.guestMemorySearch`/`guestMemoryRecall`.

`packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffPacket`, `HandoffInput`, `HandoffSignature`, `SigningKey`, `HandoffVerdict`, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.

`packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps`, `runCanary`, and canary types; its `import.meta.main` block parses arguments, calls `runCanary(realCanaryDeps(args))`, and exits with the returned code. `packages/mcp-server/src/hindsight-fake.ts` exports `RecordedRequest`, `FakeBank`, and `HindsightFake` with `seed`, `fetch`, `recalls`, and `retainBodies`.

## Contracts (invariants and failure behaviour the code enforces)

`recordIngest` in `packages/mcp-server/src/greptime.ts` shares `INGEST_BUDGET_MS` across its probe and at most two insert attempts, throws `IngestNotRecorded` when the budget is under 50 ms, when append mode is confirmed false, or after both attempts fail, and writes a stderr line if the inserted record's hour is already closed. `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, matches the payload suffix `"_ik":"<​key>"}` in code rather than SQL, pages by `"id" > after` with `IDEMPOTENCY_LOOKUP_LIMIT`, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages without a match or when a row lacks string `id`/`hash` or a pageable id. `lastHash` returns a cached tip when present, otherwise reads a bounded window then falls back to an unbounded session read, and throws when the read reaches `MAX_SESSION_ROWS`. `hourLeaves` throws unless append mode is confirmed true, and throws for missing event rows, duplicate differing hashes, non-finite times, or hashes not matching 64 lowercase hex. `exportWindow` caches first-page ingest records per window, merges later lookups, and throws when the merged map exceeds `EXPORT_INGEST_CAP`. `recordMetricSamples` never throws; it validates rows against `ALL_METRIC_SERIES` via `validMetricRow`, counts drops by closed reason, caps batches at `MAX_METRIC_BATCH`, and returns `{stored, drops}`. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite or empty windows, and returns an empty point list only for a missing-table `GreptimeError`.

`parseGuestTenants` in `packages/mcp-server/src/guest-tenants.ts` returns `{ok:false, problem}` for malformed tenant names, duplicate tenants or surfaces, surfaces assigned to two tenants, shared graphs naming unknown tenants, graph ids failing `GRAPH_ID_PATTERN`, duplicate shared-graph tenants, or invalid retired seats, and deletes retired seats from `tenantOf` after parsing. `guestCall` returns a refusal for tools outside `GUEST_TOOLS`, unexpected argument keys, mismatched `repo` or `surface`, non-`agent-claimed` trust, teachable memory writes, event kinds other than `note`/`warning`, non-`agent` actors, guest events on graphs not owned by the tenant, and payloads that are not plain objects or that contain an `action` key at any depth. `guestMcpRefusal` returns `undefined` only when every message passes; otherwise it builds one reply per message expecting a response and dispatches none. `confineGuestTools` removes every tool when the surface has no tenant.

`buildHandoff` in `packages/mcp-server/src/handoff.ts` throws `InvalidHandoffError` for a missing goal, missing `from.surface` or `to.surface`, or an invalid `ts`; it redacts and caps each field, drops unstable or non-string lines, records drops in `truncated`, and trims notes, then v2 threads/decisions, then `files`/`blockers`/`dod`, then goal length to fit `MAX_PACKET_BYTES`. `verifyHandoff` returns verdicts `malformed`, `unsigned`, `unknown-alg`, `no-keys-configured`, `unknown-key`, or `bad-signature`, and compares HMAC digests with `timingSafeEqual`. `isStoredHandoff` returns false for non-objects, empty or overlong goals, lists exceeding builder caps, invalid parties or v2 blocks, overlong notes, oversized unsigned packets or signatures, and values that cannot be canonicalised.

`parseCanaryArgs` in `packages/mcp-server/src/hindsight-canary-run.ts` throws `CanaryUsageError` for duplicate or unknown arguments. `runCanary` returns code 2 without `--confirm-throwaway` or without both Hindsight credentials, code 3 when health indicates network/timeout unreachability, code 1 when any check fails, and code 0 otherwise; it deletes the canary bank only when the run created and owns it, and scrubs configured secrets and URLs from reasons capped at 160 characters. `HindsightFake.fetch` in `packages/mcp-server/src/hindsight-fake.ts` records method, path, bearer presence, and body for every request, returns 400 for retains without per-item `document_id` and for recalls without a non-empty `query`, and returns 500 for unrouted paths.

## Connections (what it depends on)

The shown portion of `packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `clock`, `probeDialect`, `ensureIngestAppendMode`, `cellWhere`, `chainTips`, `config`, `timeoutMs`, and helpers and constants including `hourStart`, `hourEnd`, `isClosed`, `epochMs`, `epochMsAnyUnit`, `chainTip`, `queryLimit`, `parseAnchorRow`, `parseEvmAnchorRow`, `isoTime`, `redact`, `redactKnown`, `parseMetricsHistoryTtl`, `canonicalLabels`, `readLabels`, and `effectiveHistoryStep`, none of which are defined in the given portion.

`packages/mcp-server/src/guest-mcp.ts` imports types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`, `guestCall`, and `guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and types from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, and `GuestSurface` from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`.

`packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` imports the Hindsight client functions and types from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`. `packages/mcp-server/src/hindsight-fake.ts` imports only the `RecallHit` type from `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes (what to check when it changes)

Check any change to `packages/mcp-server/src/greptime.ts` keeps SQL values passed through `q`, preserves keyset paging rather than OFFSET in `findByIdempotencyKey`, `eventIdsAfter`, and `exportWindow`, keeps `INGEST_BUDGET_MS` shared across probe and retries, and does not turn lookup or coverage errors into empty results except for the explicit missing-table cases in `readEvmAnchors` and `readMetricHistory`.

Check changes to `packages/mcp-server/src/guest-tenants.ts` and `packages/mcp-server/src/guest-mcp.ts` keep default-deny behaviour for surfaces with no tenant, keep `GUEST_TOOLS`, `GUEST_ROUTES`, and `GUEST_METHODS` as exact allowlists, keep retired seats removed after tenant parsing, and keep `memory_search`/`memory_recall` routed to the guest-specific substrate methods rather than the original handlers.

Check changes to `packages/mcp-server/src/handoff.ts` keep signing after redaction and fitting, keep `lease_handover` derived from the presence of a lease id without storing the id, keep v2 fields absent for v1 packets, and keep `isStoredHandoff` bounds aligned with `buildHandoff` caps.

Check changes to `packages/mcp-server/src/hindsight-canary-run.ts` keep bank deletion conditional on ownership, keep cleanup after deadline or failure, and keep output free of the configured URL and key. Check changes to `packages/mcp-server/src/hindsight-fake.ts` keep the request log free of bearer values and keep the 400 gates for unkeyed retains and query-less recalls.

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
- `packages/mcp-server/src/hindsight-canary-run.ts`
- `packages/mcp-server/src/hindsight-fake.ts`
