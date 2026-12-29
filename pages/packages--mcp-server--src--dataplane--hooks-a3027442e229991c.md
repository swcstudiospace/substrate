<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/hooks","sourcesHash":"1d421367c5e362c6dee7b9d2289d5f5213511b82c8f74a1cd81028a1ae4d26db","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/hooks/brief.ts","packages/mcp-server/src/dataplane/hooks/collectors.ts","packages/mcp-server/src/dataplane/hooks/identity.ts","packages/mcp-server/src/dataplane/hooks/insights.ts","packages/mcp-server/src/dataplane/hooks/operations.ts","packages/mcp-server/src/dataplane/hooks/rooms.ts","packages/mcp-server/src/dataplane/hooks/sessions.ts","packages/mcp-server/src/dataplane/hooks/steering.ts","packages/mcp-server/src/dataplane/hooks/substrate.ts","packages/mcp-server/src/dataplane/hooks/testkit.ts","packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts","packages/mcp-server/src/dataplane/hooks/ultrathink.ts"]} -->
# packages/mcp-server/src/dataplane/hooks

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module adapts dataplane feature surfaces to the server's brief, recall, room, session, steering, identity, and tool-dispatch paths, with most helpers returning a neutral result when their surface is not running.

## Interface

- `packages/mcp-server/src/dataplane/hooks/brief.ts`: `BriefReader`, `PlaneBrief`, `planeBrief`, `ServedSections`, `Resume`, `briefReceipt`. `planeBrief` internally calls `sessionNoteLines`; `briefReceipt` calls `sessionsRun`.
- `packages/mcp-server/src/dataplane/hooks/collectors.ts`: `Held`, `changesRecall`, `heldEntries`, `unheld`, `unheldHits`, `unsuppressedRows`.
- `packages/mcp-server/src/dataplane/hooks/identity.ts`: `identityContext`, `identityAuditSink`, `clientAddress`, `bearerOf`, `sendThrottled`, `throttledRefusal`, `refusesBearer`, `elevated`, `guestMeterRefusal`, `scrubEvent`, `reportGateFinding`.
- `packages/mcp-server/src/dataplane/hooks/insights.ts`: `insightsRun`, `readingsOf`, `SubscriptionFields`, `storeSubscription`, `cancelSubscription`, `cancelSubscriptions`, `loadSubscriptions`.
- `packages/mcp-server/src/dataplane/hooks/operations.ts`: `sloBudgetRows`.
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`: `RoomReply`, `noteRoomPost`, `noteHuddleSay`, `orderedRoomPost`, `orderedHuddleSay`, `roomsRunner`, `watcherPorts`, `sealedRefusal`, `withholdForgotten`, `mayWake`, `ThreadLayerReceipt`, `withThreadLayer`, `threadBriefs`. `noteRoomPost` and `noteHuddleSay` write into an `AsyncLocalStorage` slot read by `orderedRoomPost` and `orderedHuddleSay`.
- `packages/mcp-server/src/dataplane/hooks/sessions.ts`: `sessionsRun`, `sessionsWindowPlane`, `sessionNoteLines`.
- `packages/mcp-server/src/dataplane/hooks/steering.ts`: `steeringPersist`, `pushConfirmed`, `claimLongPoll`, `Contention`, `contentionFor`, `deliverableDirectives`.
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`: `Mode`, `enforcedMode`, `ShadowComparisons`, `AuthorityWriters`, `Completeness`, `briefCompleteness`.
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`: `CALL_ID_META`, `DEADLINE_META`, `ToolReply`, `dispatchTool`, `gateDataplaneCalls`. `gateDataplaneCalls` replaces `server.registerTool` so registrations route through `dispatchTool`.
- `packages/mcp-server/src/dataplane/hooks/ultrathink.ts`: `PlanPlace`, `claimRefusal`, `closureRefusal`.
- `packages/mcp-server/src/dataplane/hooks/testkit.ts`: `HookWorld`, `hookWorld`, which builds a real `FeatureEngine` over an in-memory store for tests.

Callers outside these files are not shown in the given source.

## Contracts

- Null engine or `engine.runs(<​surface>)` false yields inert results: empty sections/rows/lines, `null`, unchanged inputs, `direct()` execution, configured mode, or `true` for `mayWake` and `claimLongPoll`, depending on the file.
- `planeBrief` stops after session notes if `insights` is off, caps insights work at `budgetMs` (500 ms default), redacts digest text, collapses whitespace, truncates to `DIGEST_LINE_TEXT_MAX`, sets `replacesDigest` only for a non-fallback batch, and marks a non-empty digest section `pinned: true`.
- `briefReceipt` returns `null` without `sinceTraceId` when sessions run, `{mode:"full"}` on any exception, on a `full` resume, or when the `CF-SESSIONS-10` act fails.
- Failure handling differs per hook: `heldEntries` falls back to withholding `claude-mem:summaries:` entries; `unheldHits` drops a hit when `readEntry` throws; `contentionFor` returns `arbiterDown: true` with nothing held, and `deliverableDirectives` then marks queued non-`pause` directives `contended`; `sealedRefusal` returns `null` on read error; `withholdForgotten` reuses the per-engine `WeakMap` tombstone cache on error; `loadSubscriptions` leaves the board unchanged on error.
- `orderedRoomPost` falls back to `direct()` for guest surfaces, oversized text, or `dataplane.unavailable`/`disabled`/`invalid-input`, returns 409/403 for other create failures, 502 for `dead` records, and 202 when not yet delivered. `orderedHuddleSay` returns 503 without calling `direct()` when the turn order is unavailable, retries up to 3 times on conflict or `stale-epoch`, and returns 409 after exhaustion.
- `dispatchTool` bypasses all checks when `substrate` is off; quarantine and contract checks are bounded by `within(..., 500)` and only refuse when they succeed with a refusal value. Mutating calls are deduplicated only with a valid call id matching `/^[A-Za-z0-9_.:/-]{1,100}$/` and a tool not matching `SECRET_REPLY`; deadlines must be positive integers and are capped at 3,600,000 ms.
- `scrubEvent` recurses payload values to depth 8, scrubbing every string; values deeper than that, and non-objects, pass through unchanged. `clientAddress` trusts `x-forwarded-for` only when the peer matches `PROXY_PEER`.

## Connections

All files depend on `FeatureEngine` (`../engine/engine.ts`) and most on `../engine/types.ts`. Feature logic is imported from `../features/{insights,sessions,collectors,identity,threads,steering,substrate,ultrathink,operations}`. Shared server code includes `../../types.ts`, `../../redact.ts`, `../../cache-adaptive.ts`, `../../memory-digest.ts`, `../../fabric/gather.ts` (`within`), and `../../brief-profile.ts`. External packages: `@​substrate/observability`, `@​substrate/audit`, `@​modelcontextprotocol/sdk`, plus Node `node:crypto`, `node:http`, and `node:async_hooks`.

## Review notes

- Check the gating surface string and null-engine branch for each new helper; failure defaults are not uniform across files.
- Check timeout and budget plumbing (`INSIGHTS_BUDGET_MS`, `CHECK_MS`, `within` bounds, deadline capping) and that a timed-out check produces the intended fall-through.
- In `rooms.ts`, check `AsyncLocalStorage` marker matching, `nextSequence` monotonicity, retry limits, and that the tombstone cache only grows.
- In `brief.ts`, check `replacesDigest`, digest pinning, and `SOURCE_SECTIONS` mapping when section ids or brief sources change.
- In `identity.ts`, check `PROXY_PEER`, bearer parsing, scrub depth, and that `refusesBearer` records acceptance only after both refusal checks pass.
- In `tool-dispatch.ts`, check `SECRET_REPLY`, call-id validation, replay/truncation replies, and deadline status mapping.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/mcp-http.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/server.ts`

## Files

- `packages/mcp-server/src/dataplane/hooks/brief.ts`
- `packages/mcp-server/src/dataplane/hooks/collectors.ts`
- `packages/mcp-server/src/dataplane/hooks/identity.ts`
- `packages/mcp-server/src/dataplane/hooks/insights.ts`
- `packages/mcp-server/src/dataplane/hooks/operations.ts`
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`
- `packages/mcp-server/src/dataplane/hooks/sessions.ts`
- `packages/mcp-server/src/dataplane/hooks/steering.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/testkit.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`
- `packages/mcp-server/src/dataplane/hooks/ultrathink.ts`
