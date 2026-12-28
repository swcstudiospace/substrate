<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/50)","sourcesHash":"bd7af66c43b022fbe581f6eeeae71a5e709dc86aa12e8826a10f2ec77579be23","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the GreptimeDB ledger client, guest-tenant confinement for the MCP server, signed agent handoff packets, and Hindsight provisioning, canary, and test-fake tooling.

## Interface

- `packages/mcp-server/src/greptime.ts` (visible portion): `GreptimeClient` methods including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `insertAndaDecisionLink`, `insertAndaRecallRun`, `insertAndaSleepRun`, `insertAndaWriteJournal`, `latestAndaSleepSettled`, `recentAndaRecallRuns`, `recentAndaDecisions`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`; also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-tenants.ts`: exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, and `guestCall`.
- `packages/mcp-server/src/guest-mcp.ts`: exports `confineGuestTools(server, substrate, guests, surface)`, which edits `server["_registeredTools"]` in place.
- `packages/mcp-server/src/handoff.ts`: exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `SigningKey`, `signHandoff`, `HandoffVerdict`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable entry point only; parses `plan|apply`, `--surfaces`, and `--as`, then calls `planBankTree` or `applyBankTree`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: exports `CANARY_USAGE`, `CanaryUsageError`, `CanaryArgs`, `parseCanaryArgs`, `CheckStatus`, `CheckResult`, `CanaryReport`, `CanaryTimer`, `CanaryLimits`, `DEFAULT_CANARY_LIMITS`, `CanaryDeps`, `CanaryOutcome`, `realCanaryDeps`, and `runCanary`; runs directly when `import.meta.main`.
- `packages/mcp-server/src/hindsight-fake.ts`: exports `RecordedRequest`, `FakeBank`, and `HindsightFake` with `requests`, `banks`, `retains`, `fetch`, `seed`, `recalls`, and `retainBodies`.

## Contracts

- In `packages/mcp-server/src/greptime.ts`, `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, matches the payload suffix `"_ik":"<​key>"}` in code rather than SQL, keyset-pages by `"id"`, returns `null` only on a short unmatched page, and throws on malformed rows, unsafe page ids, or exhaustion of `IDEMPOTENCY_LOOKUP_MAX_PAGES`. `lastHash` serves `chainTips` when present, otherwise reads a bounded recent window then falls back to an unbounded session read, and throws when the read reaches `MAX_SESSION_ROWS`. `hourLeaves` requires confirmed `append_mode`, uses first ingest records, and throws for missing event rows, duplicate differing hashes, non-finite times, or hashes not matching 64 lowercase hex. `recordMetricSamples` returns `{stored, drops}` instead of throwing, drops invalid or over-cap rows before sending, and lazily creates `metric_samples` only after confirming `append_mode`; `readMetricHistory` throws `MetricHistoryInputError` for unknown series, bad TTL, non-finite or empty windows, and returns empty points only for a missing-table `GreptimeError`.
- In `packages/mcp-server/src/guest-tenants.ts`, `parseGuestTenants` returns `{ok:false, problem}` naming only environment variables for malformed tenant, surface, shared-graph, duplicate, or retired-seat input, and deletes retired seats from `tenantOf` after parsing. `guestCall` rejects tools outside `GUEST_TOOLS`, rejects unexpected arguments for `memory_write`, `memory_search`, `memory_recall`, and `events_emit`, forces `repo` to `guest/<​tenant>`, forces memory scope to `agent:<​surface>`, prefixes guest session ids with `guest-<​tenant>:`, restricts guest events to kinds `note` and `warning`, rejects payloads containing an `action` key at any depth, and restricts `graph_id` to graphs owned by that tenant.
- In `packages/mcp-server/src/guest-mcp.ts`, `confineGuestTools` removes every registered tool when the surface has no tenant or the tool is not in `GUEST_TOOLS`; for allowed tools it wraps the handler, returns `guestCall` refusals as error replies, and routes `memory_search` and `memory_recall` to `substrate.guestMemorySearch` and `substrate.guestMemoryRecall` instead of the original handler.
- In `packages/mcp-server/src/handoff.ts`, `buildHandoff` throws `InvalidHandoffError` for a missing settled goal, missing `from.surface` or `to.surface`, or an invalid `ts`; caps goal, lines, files, dod, blockers, notes, decisions, threads, and receipts; drops unstable or empty redacted lines; fits packets to `MAX_PACKET_BYTES` by trimming notes, v2 threads and decisions, then files, blockers, and dod, recording counts in `truncated`. `signHandoff` returns an unsigned copy when `signer` is null, otherwise HMAC-SHA256 over `canonicalJson` with only `signature.value` removed. `verifyHandoff` returns verdict objects for `malformed`, `unsigned`, `unknown-alg`, `no-keys-configured`, `unknown-key`, and `bad-signature`, using `timingSafeEqual` after a length check. `isStoredHandoff` re-checks stored field types, list caps, party shape, optional v2 shape, and separate byte budgets for the unsigned packet and its signature.
- In `packages/mcp-server/src/hindsight-canary-run.ts`, `parseCanaryArgs` accepts only `--confirm-throwaway`, `--json`, and `--mental-model-refresh`, each at most once. `runCanary` returns code `2` without `--confirm-throwaway` or without Hindsight config, code `3` when health marks the candidate unreachable, code `1` when any check fails, otherwise `0`; it refuses to use or delete a pre-existing canary bank, records thrown step errors as failed checks, and still attempts bank deletion for a bank it created.
- In `packages/mcp-server/src/hindsight-fake.ts`, `fetch` records method, path, bearer presence, and parsed body for every request, returns `500` for unrouted paths, returns `400` for retains without a non-empty per-item `document_id` and for recalls without a non-empty `query`, and returns `404` for unknown banks, documents, or deletes.

## Connections

- `packages/mcp-server/src/greptime.ts` builds SQL strings through its own `sql`, `q`, `probeDialect`, and `cellWhere` members and reads or writes tables named `agent_events`, `event_ingest`, `anchors`, `anchors_evm`, `anda_decision_links`, `anda_recall_runs`, `anda_sleep_runs`, `anda_write_journal`, `graph_chain_leaves`, `substrate_health` via `HEALTH_TABLE`, and `metric_samples`.
- `packages/mcp-server/src/guest-mcp.ts` depends on `GUEST_TOOLS`, `guestCall`, and `guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, on `Substrate` from `packages/mcp-server/src/service.ts`, and on `McpServer` and `RegisteredTool` types from `@​modelcontextprotocol/sdk/server/mcp.js`.
- `packages/mcp-server/src/guest-tenants.ts` depends on `GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, and `GuestSurface` from `packages/mcp-server/src/types.ts`, and on `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` depends on `createHmac`, `randomUUID`, and `timingSafeEqual` from `node:crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` depends on `applyBankTree`, `planBankTree`, and `ProvisionDeps` from `packages/mcp-server/src/dataplane/bank-provision.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, `parseBankName` from `packages/mcp-server/src/memory-banks.ts`, and `hindsightBanksFromEnv` and `hindsightFromEnv` from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/hindsight-canary-run.ts` depends on the Hindsight plane functions and types from `packages/mcp-server/src/planes/hindsight.ts` and on `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.
- `packages/mcp-server/src/hindsight-fake.ts` depends only on the `RecallHit` type from `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes

- For `packages/mcp-server/src/greptime.ts`, check every new SQL fragment for quoted values via `q`, bounded `LIMIT` or keyset paging, and explicit throws rather than silent empty results on malformed times, ids, or hashes; check cache updates in `chainTips` and `exportIngest` against the write path that is visible to the caller.
- For `packages/mcp-server/src/guest-tenants.ts` and `packages/mcp-server/src/guest-mcp.ts`, check any added tool, route, method, or argument against all three allowlists (`GUEST_TOOLS`, `GUEST_ROUTES`, `GUEST_METHODS`) and against `guestCall` confinement, including removal from the live registry in `confineGuestTools`.
- For `packages/mcp-server/src/handoff.ts`, check changes to field caps, `fitPacket` trim order, `settle` and `line` stability, and `signingInput` together, since the signed bytes must equal the stored bytes after later redaction.
- For `packages/mcp-server/src/hindsight-canary-run.ts`, check bank ownership flags (`bankAttempted`, `bankOwned`, `bankReady`) before any delete, the `pending` drain before bank deletion, and scrubbing of reasons through `scrub`.
- For `packages/mcp-server/src/hindsight-fake.ts`, check new routes against the path parsing under `/v1/default/banks/` and keep request recording free of header values.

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
- `packages/mcp-server/src/hindsight-fake.ts`
