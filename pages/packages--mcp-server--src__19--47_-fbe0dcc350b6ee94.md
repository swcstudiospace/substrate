<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/47)","sourcesHash":"6cdf57f1c383392ff881fb02bd538d570adf309b8b515067b3bac9a1a715c9b0","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (19/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the GreptimeDB ledger client, guest-tenant confinement, signed agent handoffs, and Hindsight canary and fake test harnesses for the MCP server.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 only): `recordIngest`, `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, `readMetricHistory`; exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-mcp.ts`: `confineGuestTools(server, substrate, guests, surface)` rewrites or removes entries in the MCP server registry.
- `packages/mcp-server/src/guest-tenants.ts`: `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `NO_GUEST_TENANTS`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, plus `GuestTenants`, `GuestReason`, `GuestRefusal`, `GuestCall` types.
- `packages/mcp-server/src/handoff.ts`: `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffPacket`, `HandoffInput`, `HandoffParty`, `HandoffSignature`, `SigningKey`, `HandoffVerdict`, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `runCanary`, `realCanaryDeps`, `DEFAULT_CANARY_LIMITS`, and canary report/limit/dependency types; runnable as a script when `import.meta.main`.
- `packages/mcp-server/src/hindsight-fake.ts`: `HindsightFake` with `fetch`, `seed`, `recalls`, `retainBodies`, `requests`, `banks`, `retains`, plus `RecordedRequest` and `FakeBank`.

## Contracts

- `recordIngest` in `packages/mcp-server/src/greptime.ts` shares `INGEST_BUDGET_MS` across probe and two insert attempts, throws `IngestNotRecorded` when remaining budget is under 50 ms, when `ensureIngestAppendMode` returns `false`, or after both attempts fail, and inserts nothing in the `false` case. `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, keyset-pages by `id`, matches the payload suffix `"_ik":"<​key>"}` in code, returns `null` only on a short page, and throws on malformed rows, unpageable ids, or after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages. `lastHash` serves `chainTips` cache first, falls back from a bounded recent read to an unbounded session read, and throws when a read reaches `MAX_SESSION_ROWS`.
- `queryEvents` builds filters only from `QUERYABLE_COLUMNS`, `matchIn` on `surface`/`kind`/`repo`, time bounds, `after` cursors, and a validated `payloadPair`; `hourLeaves` throws on missing event rows, duplicate differing hashes, non-64-lowercase-hex hashes, and non-finite times. `ping` returns `false` on any error; `probeWritable` returns a cached or shared in-flight `LedgerProbe` and converts write failures into `lastProbeOk: false` with a redacted, truncated reason. `recordMetricSamples` never throws to its caller: invalid, capped, breaker, schema, unavailable, rejected, and internal failures are counted in `drops`. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, bad TTL, non-finite or empty windows, and returns empty points only when the store reports a missing table.
- `packages/mcp-server/src/guest-tenants.ts` is default-deny: unassigned surfaces, non-allowlisted routes, methods, tools, and arguments produce `GuestRefusal`; `guestMcpRefusal` blocks dispatch of an entire batch when any message is refused. `guestCall` forces guest memory to `agent:<​surface>` scope and `guest/<​tenant>` repo, forces `agent-claimed` trust, rejects teachable writes, namespaces session and idempotency keys, and restricts `events_emit` to `note`/`warning` on tenant-owned graphs with payloads containing no `action` key at any depth.
- `packages/mcp-server/src/handoff.ts`: `buildHandoff` throws `InvalidHandoffError` without goal, `from.surface`, `to.surface`, or with an invalid `ts`; fields are settled through repeated `redact` passes before capping, and `fitPacket` trims notes, then v2 `open_threads`/`decisions`, then `files`/`blockers`/`dod`, recording `truncated`. `signHandoff` returns the packet with `signature: null` when no signer is given, otherwise HMAC-SHA256 over canonical JSON including `alg`, `key_id`, and `signed_at`; `verifyHandoff` distinguishes `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`, comparing with `timingSafeEqual`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `parseCanaryArgs` accepts only `--confirm-throwaway`, `--json`, `--mental-model-refresh`, each at most once. `runCanary` returns exit codes 0 pass, 1 failed check, 2 usage/config refusal, 3 unreachable, scrubs configured secrets and URLs from reasons capped at 160 chars, skips dependent checks when the bank or document is unavailable, drains pending calls before bank deletion, and deletes only a bank this run created.
- `packages/mcp-server/src/hindsight-fake.ts`: unrouted paths return 500, retains without non-empty per-item `document_id` return 400, recalls validate bank and non-empty `query`, and recorded requests store `authed` as header presence only.

## Connections

- `packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `probeDialect`, `ensureIngestAppendMode`, `clock`, `chainTips`, `ledger`, `config`, `timeoutMs`, and helpers including `hourStart`, `hourEnd`, `isClosed`, `epochMs`, `epochMsAnyUnit`, `chainTip`, `queryLimit`, `parseAnchorRow`, `parseEvmAnchorRow`, `isoTime`, `redact`, `redactKnown`.
- `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `GUEST_TOOLS`/`guestCall`/`guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and `Substrate.guestMemorySearch`/`guestMemoryRecall` from `packages/mcp-server/src/service.ts`.
- `packages/mcp-server/src/guest-tenants.ts` depends on `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, `GuestSurface` from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/hindsight-canary-run.ts` depends on client functions and types from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`; `packages/mcp-server/src/hindsight-fake.ts` depends only on the `RecallHit` type from that plane client.

## Review notes

- Check any change to SQL construction in `packages/mcp-server/src/greptime.ts` for values passing through `q`, bounded limits via `queryLimit` or explicit caps, keyset rather than `OFFSET` paging, and time parsing that throws `GreptimeError` on non-finite values instead of propagating bare errors.
- Check guest changes against every allowlist at once: `GUEST_TOOLS`, `GUEST_ROUTES`, `GUEST_METHODS`, per-tool argument lists, and the special-cased `memory_search`/`memory_recall` dispatch in `packages/mcp-server/src/guest-mcp.ts`, which reads `server["_registeredTools"]` directly.
- Check handoff changes for ordering: redaction settlement before capping, fitting before signing, and `isStoredHandoff` bounds matching `buildHandoff` caps, including the v2 block and legacy `handover_lease_id` packets.
- Check canary changes for the cleanup path: bank ownership flags, pending-call draining, and secret scrubbing before any reason reaches output; check fake changes for parity with the route, status, and body shapes the canary and client exercise.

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
