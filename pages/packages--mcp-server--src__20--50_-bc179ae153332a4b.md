<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/50)","sourcesHash":"dbca98e9c3809fe09a01fb4a2ad21fb164439b295531f0fbc6f82b7751173919","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the ledger, guest-access, handoff, and Hindsight-testing layer of the MCP server: it stores and reads substrate events in GreptimeDB, confines guest callers, builds signed handoff packets, and exercises a candidate Hindsight deployment against a recording fake.

## Interface

In the shown portion of `packages/mcp-server/src/greptime.ts`, `GreptimeClient`-style methods expose the event ledger: idempotency lookup (`findByIdempotencyKey`), chain tip (`lastHash`), event reads (`queryEvents`, `eventsByIds`, `readEvents`, `readRecentEvents`, `recentForRepo`, `commitEventsNaming`, `hasEvent`), ingest-cursor reads (`cursorPosition`, `latestPosition`, `eventIdsAfter`, `recentIngestLag`), anchor reads and writes (`hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`), Anda link/run/journal writes and reads, health and capacity probes (`ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstIngestMs`, `firstEventMs`, `distinctLiveDays`), archive paging (`exportWindow`), and metrics history (`recordMetricSamples`, `readMetricHistory`, plus `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, `MetricSamplesSchemaError`).

`packages/mcp-server/src/guest-tenants.ts` exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, and `guestCall`. `packages/mcp-server/src/guest-mcp.ts` exports `confineGuestTools`, which rewrites the MCP server's `_registeredTools` registry in place.

`packages/mcp-server/src/handoff.ts` exports `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `SigningKey`, `signHandoff`, `HandoffVerdict`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.

`packages/mcp-server/src/hindsight-canary-run.ts` exports `CANARY_USAGE`, `CanaryUsageError`, `CanaryArgs`, `parseCanaryArgs`, `CheckStatus`, `CheckResult`, `CanaryReport`, `CanaryTimer`, `CanaryLimits`, `DEFAULT_CANARY_LIMITS`, `CanaryDeps`, `CanaryOutcome`, `realCanaryDeps`, and `runCanary`; run as a script it parses `process.argv` and exits with the outcome code. `packages/mcp-server/src/hindsight-fake.ts` exports `RecordedRequest`, `FakeBank`, and `HindsightFake`, whose `fetch` is injected into the plane client in tests.

## Contracts

`packages/mcp-server/src/greptime.ts` builds statements from quoted values (`this.q`) and column allow-lists; `queryEvents` adds equality, `IN`, time, keyset (`after`), and validated `payloadPair` filters, excludes `payload` unless requested, and orders by `ts` then `id`. `findByIdempotencyKey` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, matches the stored payload by an exact `"_ik":"<​key>"}` suffix in code rather than SQL, pages by `id > last` without `OFFSET`, returns `null` only on a short page with no match, and throws after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages or on a non-string/non-pagable row. `lastHash` serves a cached tip when present, otherwise reads a bounded recent window, falls back to a full session read when empty, and throws at `MAX_SESSION_ROWS`. `hourLeaves` throws unless ingest append-mode is confirmed true, and throws on missing event rows, non-hex hashes, or two hashes for one id. `eventIdsAfter` dedupes to one (earliest) position per event; `eventsByIds` bounds by `ts BETWEEN` only when every position carries `eventTs`. `recordMetricSamples` never throws: invalid or over-cap rows are counted in `drops` by closed reason, and batch failures drop the whole batch. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, bad TTL, non-finite or empty windows, and returns an empty history only when the store reports the table missing.

Guest confinement in `packages/mcp-server/src/guest-tenants.ts` is allow-list based: `GUEST_TOOLS` (11 tools), routes `/mcp` and `/healthz`, and six JSON-RPC methods. `parseGuestTenants` rejects duplicate tenants, duplicate or doubly-held surfaces, unknown graph-id shapes, shared graphs naming unknown tenants, and invalid retired seats; retired seats are removed from `tenantOf` after parsing. `mayUseGraphRoom` requires a guest's graph to be tenant-owned (`guest-<​tenant>-…`) or in its shared set, and bars non-guests from guest-owned graphs. `guestCall` strips undefined values, rejects unlisted argument keys, forces `repo` to `guest/<​tenant>`, scopes memory to `agent:<​surface>`, prefixes session ids with `guest-<​tenant>:`, restricts events to `note`/`warning` on tenant-owned graphs, and rejects any payload containing an `action` key at any depth. `guestMcpRefusal` refuses the whole batch if any message is refused, synthesizing per-message JSON-RPC replies only for messages carrying an `id`.

In `packages/mcp-server/src/guest-mcp.ts`, `confineGuestTools` removes every registered tool not in `GUEST_TOOLS` (and all tools when the surface has no tenant), and wraps the rest so `memory_search`/`memory_recall` are served by `substrate.guestMemorySearch`/`guestMemoryRecall` instead of the registered handler.

In `packages/mcp-server/src/handoff.ts`, `buildHandoff` requires a goal and both surfaces, rejects an unparseable `ts`, redacts-and-settles each line before capping it, caps list lengths and total packet bytes (`fitPacket` drops notes, then v2 threads/decisions, then files/blockers/dod, recording counts in `truncated`), and never puts `handover_lease_id` in the packet — only the boolean `lease_handover`. `signHandoff` returns the packet unsigned when no key is given, otherwise HMAC-SHA256 over canonical JSON with the header (including `signed_at`) inside the signed body. `verifyHandoff` distinguishes `unsigned`, `unknown-alg`, `unknown-key`, `no-keys-configured`, `bad-signature`, and `malformed`, and compares with `timingSafeEqual` after a length check. `isStoredHandoff` re-checks stored-payload shape and measures the unsigned body against `MAX_PACKET_BYTES` and the signature separately.

`runCanary` in `packages/mcp-server/src/hindsight-canary-run.ts` refuses (exit 2) without `--confirm-throwaway`, without both Hindsight env values, or on a bad random suffix; it returns 3 when liveness fails as network/timeout, 1 on any failed check, else 0. Bank-dependent checks skip rather than fail when no usable bank exists; the bank is deleted only if this run created it, after draining in-flight calls up to `drainMs`. `HindsightFake` returns 500 for unrouted paths, 400 for retain items lacking `document_id`, records bearer presence (not value), and supports injected failure statuses, delays, list paging caps, and stats overrides.

## Connections

`packages/mcp-server/src/greptime.ts` depends on its own `sql` transport, dialect probing (`probeDialect`), `cellWhere`, `chainTip`, `epochMs`/`epochMsAnyUnit`, `hourStart`/`hourEnd`/`hourIso`/`isClosed`, `queryLimit`, `redact`/`redactKnown`, and metric-series tables (`ALL_METRIC_SERIES`, `canonicalLabels`, `readLabels`, `effectiveHistoryStep`, `parseMetricsHistoryTtl`).

`packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `guest-tenants.ts`, and the `Substrate` type from `service.ts`. `packages/mcp-server/src/guest-tenants.ts` depends on `types.ts` (`GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`) and `teachable.ts` (`isTeachable`).

`packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `canonicalJson` from `event.ts`, `redact` from `redact.ts`, and `Surface` from `types.ts`.

`packages/mcp-server/src/hindsight-canary-run.ts` depends on the Hindsight plane client in `planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `memory-recall.ts`. `packages/mcp-server/src/hindsight-fake.ts` depends only on the `RecallHit` type from `planes/hindsight.ts` and web `fetch`/`Response` types.

## Review notes

When `packages/mcp-server/src/greptime.ts` changes, check that new reads stay keyset-paged and row-capped, that `payload` stays excluded by default, that inconclusive lookups throw rather than returning a miss, and that new filters validate before interpolation (`PAYLOAD_KEY_PATTERN`/`isPayloadValue`, hex prefix in `commitEventsNaming`).

When the guest files change, check that any new tool, route, method, or argument key is refused by default, that `guestCall` still forces repo/scope/session attribution, and that `confineGuestTools` still runs after all tools are registered so late-registered tools are removed.

When `packages/mcp-server/src/handoff.ts` changes, check that field caps and `MAX_PACKET_BYTES` still match what `normalizeEvent` accepts, that trimming is recorded in `truncated`, that redaction settles before signing, and that legacy packets without `lease_handover`/`v2` still pass `isStoredHandoff` and signature verification.

When the canary or fake changes, check exit-code mapping, that cleanup deletes only a run-created bank, that reasons are scrubbed of URL/key/host before output, and that the fake's 400/500 gates still catch unbanked recalls and unkeyed retains.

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
