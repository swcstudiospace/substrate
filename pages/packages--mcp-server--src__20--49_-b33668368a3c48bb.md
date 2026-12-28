<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/49)","sourcesHash":"f4ea019226e5b4567bef7402d50023b5c500880b0ab9a094718cb39524a909e5","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-canary-run.ts","packages/mcp-server/src/hindsight-fake.ts"]} -->
# packages/mcp-server/src (20/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the GreptimeDB ledger read/write surface shown, guest-tenant confinement, signed handoff packets, and Hindsight canary and fake test doubles.

## Interface

- `packages/mcp-server/src/greptime.ts` (part 2 of 2 only): `GreptimeClient` methods including `recordIngest`, `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `hourLeaves`, `anchorsBetween`, `anchorForPeriod`, `insertAnchor`, `ensureEvmAnchorsTable`, `evmAnchorsBetween`, `evmAnchorForPeriod`, `insertEvmAnchor`, `andaDecisionLink`, `recentAndaDecisions`, `recentAndaRecallRuns`, `latestAndaSleepSettled`, `insertGraphChainLeaves`, `hourChainLeaves`, `graphChainLeafHours`, `firstIngestMs`, `graphIngest`, `firstIngestTimes`, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, `readMetricHistory`; also `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, `MetricSamplesSchemaError`. Within the shown code, `exportWindow` calls `readExportIngest`, `fillExportIngest`, `mergeExportIngest`, and `anchorsBetween`; `probeWritable` calls `writeProbe`.
- `packages/mcp-server/src/guest-mcp.ts`: `confineGuestTools(server, substrate, guests, surface)`, which reads `server["_registeredTools"]`, removes or wraps each registered tool handler, and for `memory_search`/`memory_recall` calls `substrate.guestMemorySearch`/`guestMemoryRecall`; other allowed tools invoke the original handler via `Reflect.apply` with rewritten args.
- `packages/mcp-server/src/guest-tenants.ts`: `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, `guestCall`.
- `packages/mcp-server/src/handoff.ts`: `HANDOFF_VERSION`, `HANDOFF_ALG`, `HandoffParty`, `HandoffSignature`, `HandoffPacket`, `HandoffInput`, `InvalidHandoffError`, `buildHandoff`, `SigningKey`, `signHandoff`, `HandoffVerdict`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-canary-run.ts`: `CANARY_USAGE`, `CanaryUsageError`, `CanaryArgs`, `parseCanaryArgs`, `CheckStatus`, `CheckResult`, `CanaryReport`, `CanaryTimer`, `CanaryLimits`, `DEFAULT_CANARY_LIMITS`, `CanaryDeps`, `CanaryOutcome`, `realCanaryDeps`, `runCanary`; as main it parses `process.argv`, runs, and exits with the outcome code.
- `packages/mcp-server/src/hindsight-fake.ts`: `RecordedRequest`, `FakeBank`, `HindsightFake` with `requests`, `banks`, seeding via `seed`, injected `fetch`, `recalls()`, and `retainBodies()`. External callers are not shown for any file.

## Contracts

- `recordIngest` throws `IngestNotRecorded` when remaining budget is under 50 ms or probed append mode is `false`; it makes at most two `INSERT` attempts and returns after one succeeds. `findByIdempotencyKey` throws `GreptimeError` for a malformed key, a pre-dialect backslash in `repo`/`graph_id`, malformed rows, an unpageable last id, or after `IDEMPOTENCY_LOOKUP_MAX_PAGES` full pages without an exact `"${IDEMPOTENCY_PAYLOAD_KEY}":"${key}"}` suffix; it returns `null` only on a short page without a match. `lastHash` returns `chainTips` cache when present and throws when a read reaches `MAX_SESSION_ROWS`. `hourLeaves` throws unless append mode is confirmed `true`, and throws on non-finite times, missing event rows, duplicate differing hashes, or hashes not matching 64 lowercase hex. `readRecentEvents` clamps limits to `1..MAX_RECENT_EVENTS`; `commitEventsNaming` returns `[]` unless `sha` is 7–40 hex. `probeWritable` returns `{...this.probe}` without probing when `intervalMs <​= 0` and never throws. `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite window/step, or empty window; `recordMetricSamples` returns drop counts instead of throwing.
- `confineGuestTools` removes every tool when the surface has no tenant or the name is not in `GUEST_TOOLS`. `guestCall` returns `{ok:false}` for non-allowlisted tools/args, wrong `repo`/`surface`/`scope`, teachable `memory_write` kinds, non-`agent-claimed` trust, event kinds other than `note`/`warning`, tenant-mismatched `graph_id`, or payloads containing an `action` key at any depth. `guestMcpRefusal` returns `undefined` only when every message passes; otherwise it builds replies only for messages with an `id`.
- `buildHandoff` throws `InvalidHandoffError` for missing goal, `from.surface`, `to.surface`, or invalid `ts`; it caps fields, settles redaction, and trims notes, v2 lists, `files`, `blockers`, `dod`, then goal. `signHandoff` returns the packet with `signature: null` when `signer` is null. `verifyHandoff` returns `unsigned`, `unknown-alg`, `malformed`, `no-keys-configured`, `unknown-key`, or `bad-signature` verdicts and compares with `timingSafeEqual` only after equal length. `isStoredHandoff` rejects non-objects, empty/overlong goal, over-cap lists, bad parties, bad v2, overlong notes/signature, and packets over byte budgets.
- `parseCanaryArgs` throws `CanaryUsageError` on duplicates, unknown flags, or values/positionals. `runCanary` returns code 2 without `--confirm-throwaway` or Hindsight config, code 3 when health marks unreachable, code 1 when any check fails, else 0; it deletes the bank only when `bankAttempted && bankOwned`. `HindsightFake.fetch` answers 500 for unrouted paths, 400 for retain bodies without non-empty per-item `document_id` or recall without non-empty `query`, 404 for unknown banks/documents, and records `authed` as `headers.has("authorization")`.

## Connections

- `packages/mcp-server/src/greptime.ts` shown code depends on its own `this.sql`, `this.q`, `this.clock`, `probeDialect`, `ensureIngestAppendMode`, `cellWhere`, tables `agent_events`, `event_ingest`, `anchors`, `anchors_evm`, `anda_decision_links`, `anda_recall_runs`, `anda_sleep_runs`, `anda_write_journal`, `graph_chain_leaves`, `metric_samples`, and helpers/constants whose definitions are not in this part.
- `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `guest-tenants.ts`, `service.ts` type, and `types.ts`. `packages/mcp-server/src/guest-tenants.ts` depends on `types.ts` (`GRAPH_ID_PATTERN`, `GUEST_SURFACES`, `isGuestSurface`, `GuestSurface`) and `teachable.ts` (`isTeachable`).
- `packages/mcp-server/src/handoff.ts` depends on `node:crypto`, `event.ts` (`canonicalJson`), `redact.ts`, and `types.ts`. `packages/mcp-server/src/hindsight-canary-run.ts` depends on `planes/hindsight.ts` functions/types and `memory-recall.ts` (`DEFAULT_RECALL_BUDGET_MS`). `packages/mcp-server/src/hindsight-fake.ts` depends only on the `RecallHit` type from `planes/hindsight.ts`.

## Review notes

- Check SQL construction, quoting via `this.q`, `LIMIT`/`queryLimit` bounds, keyset pagination, earliest-record collapsing, and append-mode probes when changing `packages/mcp-server/src/greptime.ts`; verify error paths still throw instead of returning partial/null results where specified.
- Check that new MCP tools, routes, methods, or arguments remain denied for guests unless added to the allowlists in `packages/mcp-server/src/guest-tenants.ts`, and that `packages/mcp-server/src/guest-mcp.ts` still intercepts reads before the original handler.
- Check canonical signing input, redaction stability, byte fitting, receipt/id filtering, and stored-packet bounds in `packages/mcp-server/src/handoff.ts`, since signature validity depends on exact stored bytes.
- Check flag parsing, secret scrubbing, deadline/drain handling, bank ownership before deletion, and exit-code mapping in `packages/mcp-server/src/hindsight-canary-run.ts`; check route shapes, injected failure flags, pagination, and request recording in `packages/mcp-server/src/hindsight-fake.ts`.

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
