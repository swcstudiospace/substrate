<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/48)","sourcesHash":"f4ea019226e5b4567bef7402d50023b5c500880b0ab9a094718cb39524a909e5","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the GreptimeDB ledger client, guest-tenant confinement, signed handoffs, and Hindsight canary and fake test doubles.

## Interface

`packages/mcp-server/src/greptime.ts` (part 2 of 2 only) exposes the client methods `recordIngest`, `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `insertAndaWriteJournal`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`; it also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`. `packages/mcp-server/src/guest-mcp.ts` exports `confineGuestTools`. `packages/mcp-server/src/guest-tenants.ts` exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, and `guestCall`. `packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`. `packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `runCanary`, `realCanaryDeps`, and `DEFAULT_CANARY_LIMITS`. `packages/mcp-server/src/hindsight-fake.ts` exports `HindsightFake`, `RecordedRequest`, and `FakeBank`, with `fetch`, `seed`, `recalls`, and `retainBodies`. Callers shown are `Substrate` for guest memory reads and internal `this.sql`/`this.q` calls for ledger access; other callers are not shown.

## Contracts

`recordIngest` throws `IngestNotRecorded` when the remaining `INGEST_BUDGET_MS` budget is under 50 ms, when `ensureIngestAppendMode` returns `false`, or after two failed insert attempts; it writes a stderr line if the inserted hour is already closed by `isClosed`. `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, pages by `id` with `IDEMPOTENCY_LOOKUP_LIMIT` and `IDEMPOTENCY_LOOKUP_MAX_PAGES`, matches only a payload ending in the exact `"_ik":"<​key>"}` suffix, and throws on malformed rows, unsafe page ids, or an inconclusive full-page scan instead of returning `null`. `lastHash` returns `chainTips` when present, otherwise reads a bounded window then falls back to an unbounded session read, and throws when the read reaches `MAX_SESSION_ROWS`. `queryEvents` builds filters only from `QUERYABLE_COLUMNS`, `matchIn` on `surface`/`kind`/`repo`, time bounds, cursor ordering, and a validated `payloadPair`. `hourLeaves` requires confirmed append mode, collapses ingest rows to each event's earliest record, removes events with an earlier record, and throws for missing event rows, duplicate differing hashes, non-finite times, or hashes not matching 64 lowercase hex. `guestCall` rejects tools outside `GUEST_TOOLS`, unexpected argument keys, a `repo` other than `guest/<​tenant>`, a mismatched `surface`, non-`agent:<​surface>` memory scopes, non-`agent-claimed` trust, teachable writes, event kinds other than `note`/`warning`, non-tenant `graph_id`, and payloads containing an `action` key at any depth. `guestMcpRefusal` returns replies for a whole batch when any message is refused, using `batch not dispatched` for otherwise-valid messages with an `id`. `buildHandoff` throws `InvalidHandoffError` for a missing goal, `from.surface`, `to.surface`, or invalid `ts`; `line` returns `null` for text whose redacted form does not settle within `SETTLE_PASSES` or stabilise within `STABLE_CUT_ATTEMPTS`. `verifyHandoff` returns `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, or `malformed` verdicts and compares digests with `timingSafeEqual`. `runCanary` returns code 2 without `--confirm-throwaway` or without both Hindsight settings, code 3 when health marks the candidate unreachable, code 1 when any check fails, and deletes the canary bank only when `bankAttempted && bankOwned`.

## Connections

`packages/mcp-server/src/greptime.ts` depends on its own class state (`sql`, `q`, `clock`, `ledger`, `chainTips`, `dialectProbed`, `exportIngest`, `probe`, `probeInFlight`, metric-samples flags) and on helpers and constants referenced in this part, including `hourStart`, `hourEnd`, `isClosed`, `chainTip`, `epochMs`, `epochMsAnyUnit`, `queryLimit`, `parseAnchorRow`, `parseEvmAnchorRow`, `isoTime`, `redact`, `redactKnown`, and metric-series validators. `packages/mcp-server/src/guest-mcp.ts` imports `McpServer`/`RegisteredTool` types from `@​modelcontextprotocol/sdk/server/mcp.js`, `GUEST_TOOLS`, `guestCall`, and `guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, and calls `substrate.guestMemorySearch`/`guestMemoryRecall`. `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, and `isGuestSurface` from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`; it reads `SUBSTRATE_GUEST_TENANTS`, `SUBSTRATE_GUEST_SHARED_GRAPHS`, and `SUBSTRATE_GUEST_RETIRED_SEATS`. `packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` imports Hindsight plane functions from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`. `packages/mcp-server/src/hindsight-fake.ts` types recall hits from `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes

Check any change to ingest, cursor, or hour code against first-record semantics: `recordIngest`, `eventIdsAfter`, `hourLeaves`, `graphIngest`, and `firstIngestTimes` all select the earliest `ingested_at` per event. Check SQL construction for values passed through `this.q` and for limits applied via `queryLimit` or explicit caps; `readEvents` and `graphIngest` are intentionally unbounded in the shown code. For guest changes, verify all three layers still align — `GUEST_TOOLS`, `GUEST_ROUTES`/`GUEST_METHODS`, and the per-tool argument lists in `guestCall` — and that `confineGuestTools` still removes non-allowlisted tools from `server["_registeredTools"]` rather than relying on a static list at registration. For handoffs, verify trimming order in `fitPacket`, that `signHandoff` signs `canonicalJson({ ...packet, signature: header })`, and that `isStoredHandoff` measures the unsigned packet and signature separately. For the canary, verify cleanup still drains `pending`, skips deletion when the bank pre-existed, and keeps reasons through `scrub` capped at `MAX_REASON`. For the fake, verify new routes record `{ method, path, authed, body }`, retain still rejects items without a non-empty `document_id` with 400, and unrouted requests still return 500.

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
