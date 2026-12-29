<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (2/4)","sourcesHash":"3512ebd6ddc3395704266adbee151fc7c703c9aa56e2b0a8a5bbcecb907b7af0","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/planning/observer.ts","packages/mcp-server/src/planning/position.ts","packages/mcp-server/src/planning/presence-client.ts","packages/mcp-server/src/planning/presence-dragonfly.ts","packages/mcp-server/src/planning/presence.ts","packages/mcp-server/src/planning/read.ts","packages/mcp-server/src/planning/report.ts"]} -->
# packages/mcp-server/src/planning (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/planning` implements the observer that publishes planning changes and heartbeats, the GSD position parser, Dragonfly-backed session presence, and the read-only status and sessions views.

## Interface

- `packages/mcp-server/src/planning/observer.ts` exports `PlanningObserver` (`start`, `stop`, `idle`, `scan`, `scanAll`, `settleTransitions`, `flushBaseline`), `loadLivenessSettings`, `livenessPeriodMs`, `PLANNING_OBSERVER_SESSION`, `PLANNING_TRANSITION_PHASE`, `MAX_PENDING_TRANSITIONS`, and scan, heartbeat, liveness, dependency, and liveness-settings types. External callers are not shown in these sources.
- `packages/mcp-server/src/planning/position.ts` exports `parseStatePart`, `parseRoadmapPart`, `composePosition`, `parsePosition`, `emptyPosition`, `isDoneStatus`, position and part types, and `POSITION_MAX_BYTES`, `POSITION_STRING_MAX`, and `POSITION_MAX_ENTRIES`.
- `packages/mcp-server/src/planning/presence.ts` exports Zod schemas and types for session records, planning reports, and touched pairs, plus `classifySessions`, `livenessOf`, `touchedWithin`, `presenceSnapshot`, `recordHeartbeat`, `InMemoryPresenceStore`, and `InMemoryHistorySink`.
- `packages/mcp-server/src/planning/presence-dragonfly.ts` exports `DragonflyPresenceStore`, the `PresenceBackend` port, `presenceMarginS`, `presenceRetentionS`, and presence limits. `packages/mcp-server/src/planning/presence-client.ts` exports `dragonflyPresenceBackend`, `PresenceBackendError`, `PRESENCE_COMMANDS`, `SCAN_COUNT`, and `MAX_SCAN_ROUNDS`.
- `packages/mcp-server/src/planning/read.ts` exports `PlanningReader` (`status`, `sessions`, `sessionsForRepo`, `presenceConfigured`), `resolveSettings`, `readClock`, and status and session view types. `packages/mcp-server/src/planning/report.ts` exports `observeScan`, `unknownReport`, and `planIdentity`. Internally, `PlanningObserver` calls functions from `read.ts`, `report.ts`, and the other planning modules; `PlanningReader` calls index, conflict, presence, position, and state helpers.

## Contracts

- `PlanningObserver.scanAll` returns the in-flight promise instead of starting an overlapping scan; `scanEach` processes checkouts sequentially in configuration order, with separate `CheckoutState` per checkout key. `scan` returns the first checkout's scan or `disabled` when none is scanned.
- A publish outcome of `not-published` holds the baseline for retry; other outcomes in `scanOnce` pass their resulting snapshot to `settle`, which advances it. Stored baselines are restored at most once per checkout. Background saves are throttled by `baselineSaveIntervalMs`, skip equal baselines, and do not block scans; `flushBaseline` bypasses the throttle and waits.
- Heartbeat pending writes follow the coded branches in `heartbeat`: retained writes are held with `clock-unavailable` when the server clock is unreadable, dropped when undated or when `nowMs - pendingSinceMs > ttlMs`, and cleared only after a successful write. Exactly `ttlMs` is not dropped by that comparison.
- Touched pairs are claimed only from complete diffs with a readable server clock. Incomplete diffs leave `touchBase` unchanged. If merging would exceed `MAX_REPORT_ENTRIES`, `touch` keeps the pruned prior list and records overflow; `scanOnce` then substitutes an unknown `report-limit` report while overflow remains within the TTL.
- Transition delivery is not awaited by scans. At `MAX_PENDING_TRANSITIONS` tracked deliveries, later records are sent only to the fallback sink.
- `parseStatePart`, `parseRoadmapPart`, `composePosition`, and `parsePosition` catch exceptions and return error results. `composePosition` returns an empty position when the state part fails. Returned strings pass through `clean`, which limits input lines, redacts, and caps output at `POSITION_STRING_MAX`; result errors are sorted by `where`, `code`, and `detail`.
- `classifySessions` marks a session stale only when its age is strictly greater than `ttlMs`; `touchedWithin` keeps pairs whose age is less than or equal to `ttlMs`. Clock skew can therefore produce active sessions and retained pairs.
- `DragonflyPresenceStore.touch` replaces `lastHeartbeatMs` with backend server time and removes `livenessMs`; `touchLiveness` preserves a parseable held `lastHeartbeatMs`, or uses server time when none exists. Stored values that fail JSON or schema parsing make listings throw an error naming the key.
- `completeReport` in `report.ts` returns unknown reports for error records, identifiers over 128 characters, or totals over `MAX_REPORT_ENTRIES`, rather than returning a shortened phase list.

## Connections

- `observer.ts` depends on injected settings, filesystem, presence, emit, metrics, timers, reporter, baseline store, clock, liveness, and origin-URL runner dependencies, and imports modules for baselines, checkout and repository lookup, conflicts, configuration, diffs, events, indexing, presence, reports, settings and clock reads, session states, and telemetry.
- `position.ts` depends on `../redact.ts`, `../skills/frontmatter.ts`, and the planning byte limit from `config.ts`; it performs no filesystem or clock reads itself.
- `presence-client.ts` depends on Bun's `RedisClient`, `../cache.ts` for `COMMAND_TIMEOUT_MS`, `../deadline.ts`, and `../redact.ts`. `presence-dragonfly.ts` depends on `../deadline.ts`, planning bounds, and schemas from `presence.ts`, which depends on `zod`.
- `read.ts` depends on checkpoint, configuration, conflict, event-scope, index, position, presence, and session-state modules. `report.ts` depends only on index record helpers and presence limits and types within the shown sources.

## Review notes

- Check changes to baseline advancement against held publishes, reverts, restored baselines, repository-unknown outcomes, and incomplete diffs; one checkout's failure must not move another checkout's state.
- Preserve the distinct clocks: server time for presence, reports, touched pairs, and conflicts; injected host time for baseline-save throttling; and the transition clock only for transition records.
- Check heartbeat boundary cases at exactly the TTL, unreadable clocks, undated pending writes, report or repository view changes, and liveness writes after failed change heartbeats.
- Verify conflict announcement under both modes: deterministic keyed emission when `dedup` is true, and smallest-session-only emission otherwise, including truncated listings and conflicts that clear and return.
- Keep presence command use within `GET`, `SET`, `SCAN`, and `TIME`; check deadline handling, connection discard after failures, SCAN truncation, retention calculation, and listing limits.
- For position changes, test frontmatter precedence over prose, milestone-complete status, phase-number canonicalisation, roadmap table column selection, plan selection when `Plan:` is absent versus explicitly empty, ambiguous phase directories, fenced-code exclusion, redaction before truncation, and entry limits.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/repo.ts`
- `packages/mcp-server/src/dataplane/features/core/test-support.ts`
- `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`
- `packages/mcp-server/src/dataplane/features/planning/holds.ts`
- `packages/mcp-server/src/dataplane/features/planning/position.ts`
- `packages/mcp-server/src/dataplane/features/planning/remote.ts`
- `packages/mcp-server/src/dataplane/features/steering/boundary.ts`
- `packages/mcp-server/src/dataplane/features/steering/contention.ts`
- `packages/mcp-server/src/dataplane/features/steering/context.ts`
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts`
- `packages/mcp-server/src/dataplane/features/steering/directive.ts`
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts`
- `packages/mcp-server/src/dataplane/features/steering/lib.ts`
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts`
- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`

## Files

- `packages/mcp-server/src/planning/observer.ts`
- `packages/mcp-server/src/planning/position.ts`
- `packages/mcp-server/src/planning/presence-client.ts`
- `packages/mcp-server/src/planning/presence-dragonfly.ts`
- `packages/mcp-server/src/planning/presence.ts`
- `packages/mcp-server/src/planning/read.ts`
- `packages/mcp-server/src/planning/report.ts`
