<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/49)","sourcesHash":"de10276dfa7a2be920a28968684dff8cc6f57941815f3ebbbe2b751b0b2da083","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the GreptimeDB ledger client, guest-tenant confinement, signed handoff packets, and Hindsight test tooling.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 of 2 only): methods on an unseen client class include `recordIngest`, `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `insertAndaWriteJournal`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`. It also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-mcp.ts`: `confineGuestTools(server, substrate, guests, surface)` mutates an MCP server's `_registeredTools` registry.
- `packages/mcp-server/src/guest-tenants.ts`: exports `NO_GUEST_TENANTS`, `GUEST_TOOLS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `guestCall`, and related types.
- `packages/mcp-server/src/handoff.ts`: exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffPacket`, `HandoffInput`, `HandoffSignature`, `SigningKey`, `HandoffVerdict`, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `runCanary`, `realCanaryDeps`, `DEFAULT_CANARY_LIMITS`, and report/limit types; as a main module it parses `process.argv` and exits with the outcome code.
- `packages/mcp-server/src/hindsight-fake.ts`: exports `HindsightFake` with `fetch`, `seed`, `recalls`, `retainBodies`, `requests`, `banks`, and tunable failure/delay fields, plus `RecordedRequest` and `FakeBank`.

## Contracts

- `recordIngest` in `packages/mcp-server/src/greptime.ts` throws `IngestNotRecorded` when the shared `INGEST_BUDGET_MS` budget has under 50 ms left, when `ensureIngestAppendMode` returns `false`, or after two failed insert attempts; it returns only after an insert succeeds. `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, keyset-pages by `id`, matches the payload suffix `"<​key>":"<​key>"}` in code, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages or on malformed rows. `lastHash` throws when a read reaches `MAX_SESSION_ROWS`. `hourLeaves` throws on non-finite times, a missing event row, duplicate differing hashes, or a hash not matching `/^[0-9a-f]{64}$/`. `queryEvents` throws on an invalid `payloadPair` key/value. `exportWindow` and its helpers throw on non-finite ingest times and when the merged ingest map exceeds `EXPORT_INGEST_CAP`.
- `confineGuestTools` in `packages/mcp-server/src/guest-mcp.ts` removes every registered tool when the surface has no tenant or the tool is not in `GUEST_TOOLS`; otherwise it wraps the handler, returns a refusal reply when `guestCall` rejects, and dispatches `memory_search`/`memory_recall` to `substrate.guestMemorySearch`/`guestMemoryRecall` instead of the original handler.
- `packages/mcp-server/src/guest-tenants.ts` parses env config into maps and returns `{ok:false, problem}` for malformed tenant names, duplicate tenants/surfaces/graph entries, unknown surfaces, unknown shared-graph tenants, non-`GRAPH_ID_PATTERN` graph ids, and invalid retired seats; retired seats are deleted from `tenantOf`. `guestCall` drops `undefined` arguments, rejects arguments outside per-tool allowlists, forces `repo` to `guest/<​tenant>`, scopes guest memory to `agent:<​surface>`, prefixes session ids with `guest-<​tenant>:`, rewrites idempotency keys, limits events to kinds `note`/`warning`, requires tenant-owned `graph_id`, and rejects payloads containing an `action` key at any depth.
- `buildHandoff` in `packages/mcp-server/src/handoff.ts` throws `InvalidHandoffError` for a missing goal, missing `from.surface`/`to.surface`, or invalid `ts`; it redacts and caps fields, fits the packet to `MAX_PACKET_BYTES` by trimming notes, v2 fields, files, blockers, then dod, and records drops in `truncated`. `signHandoff` returns an unsigned copy when `signer` is null, otherwise HMAC-SHA256 over `canonicalJson` of the packet with `signature` replaced by the header. `verifyHandoff` returns verdicts for malformed, unsigned, unknown-alg, unknown-key, no-keys-configured, and bad-signature cases, comparing with `timingSafeEqual`.
- `runCanary` in `packages/mcp-server/src/hindsight-canary-run.ts` returns codes 2 without `--confirm-throwaway` or config, 3 when health marks the candidate unreachable, 1 when any check fails, otherwise 0; it refuses a pre-existing canary bank and deletes only a bank it created.
- `HindsightFake.fetch` in `packages/mcp-server/src/hindsight-fake.ts` records method, path, bearer presence, and body; returns 400 for retains without per-item `document_id` and 500 for unrouted paths.

## Connections

- `packages/mcp-server/src/greptime.ts` depends on its own unseen first part for `this.sql`, `this.q`, `this.clock`, `probeDialect`, `ensureIngestAppendMode`, configuration, and shared constants/types; externally visible behaviour here is SQL strings sent through `this.sql`.
- `packages/mcp-server/src/guest-mcp.ts` imports `GUEST_TOOLS`, `guestCall`, and `guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, types from `packages/mcp-server/src/types.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, and SDK types from `@​modelcontextprotocol/sdk/server/mcp.js`.
- `packages/mcp-server/src/guest-tenants.ts` imports `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, and `GuestSurface` from `packages/mcp-server/src/types.ts`, and `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` imports `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/hindsight-canary-run.ts` imports the Hindsight plane client from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.
- `packages/mcp-server/src/hindsight-fake.ts` imports only the `RecallHit` type from `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes

- For `packages/mcp-server/src/greptime.ts`, check every SQL interpolation goes through `this.q` or validated numeric limits, pagination remains keyset-based, time values are checked with `Number.isFinite`, and new reads keep explicit limits.
- For `packages/mcp-server/src/guest-mcp.ts` and `packages/mcp-server/src/guest-tenants.ts`, check new tools, routes, methods, and arguments remain denied unless added to `GUEST_TOOLS`, `GUEST_ROUTES`, `GUEST_METHODS`, or the per-tool allowlists, and that `memory_search`/`memory_recall` keep bypassing shared handlers.
- For `packages/mcp-server/src/handoff.ts`, check field caps, redaction-before-signing order, `truncated` accounting, and that `isStoredHandoff` bounds match `buildHandoff`.
- For `packages/mcp-server/src/hindsight-canary-run.ts`, check cleanup runs on failure paths and reasons passed through `scrub`; for `packages/mcp-server/src/hindsight-fake.ts`, check new routes keep recording requests without storing bearer values.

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
