<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/threads/early","sourcesHash":"1f4d13963ab9a808d91d51cace550d6784f41428443e8fa8e6f6786078d0a0c0","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/threads/early/attendance.ts","packages/mcp-server/src/dataplane/features/threads/early/audience.ts","packages/mcp-server/src/dataplane/features/threads/early/bindings.ts","packages/mcp-server/src/dataplane/features/threads/early/cursors.ts","packages/mcp-server/src/dataplane/features/threads/early/fixtures.ts","packages/mcp-server/src/dataplane/features/threads/early/huddle-order.ts","packages/mcp-server/src/dataplane/features/threads/early/huddle-timers.ts","packages/mcp-server/src/dataplane/features/threads/early/index.ts","packages/mcp-server/src/dataplane/features/threads/early/lineage.ts","packages/mcp-server/src/dataplane/features/threads/early/membership.ts","packages/mcp-server/src/dataplane/features/threads/early/outbox.ts","packages/mcp-server/src/dataplane/features/threads/early/positions.ts","packages/mcp-server/src/dataplane/features/threads/early/runner.ts","packages/mcp-server/src/dataplane/features/threads/early/shared.ts","packages/mcp-server/src/dataplane/features/threads/early/watch-ports.ts","packages/mcp-server/src/dataplane/features/threads/early/watch.ts"]} -->
# packages/mcp-server/src/dataplane/features/threads/early

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory implements durable state-machine records for Delta room threads, posts, read cursors, watches and leases, huddles, and room audiences under CF-THREADS-01 to CF-THREADS-12.

## Interface

`packages/mcp-server/src/dataplane/features/threads/early/index.ts` exports `EARLY_MODULES` containing, in order, `bindingModule`, `outboxModule`, `cursorModule`, `watchModule`, `leaseModule`, `huddleTimerModule`, `orderedHuddleModule`, `positionModule`, `attendanceModule`, `lineageModule`, `membershipModule`, and `audienceModule`, plus re-exports `threadsRunner`, `durableWatchPorts`, and `leasedWatchPorts`.

`packages/mcp-server/src/dataplane/features/threads/early/bindings.ts` exports `BINDINGS`, `BindingData`, `externalIdOf`, `bindingKey`, `parseExternalId`, `graphClosed`, `openRoom`, and `taskBindings`. `packages/mcp-server/src/dataplane/features/threads/early/outbox.ts` exports `OUTBOX`, `OUTBOX_QUEUE_MAX`, `OUTBOX_ATTEMPTS_MAX`, `OutboxData`, and `outboxModule`. `packages/mcp-server/src/dataplane/features/threads/early/cursors.ts` exports `CURSORS`, `CURSOR_PAGE`, `CursorData`, and `cursorModule`.

`packages/mcp-server/src/dataplane/features/threads/early/watch.ts` exports `WATCHES`, `LEASES`, `LEASE_TTL_MS`, `LIVE_WATCH_STATES`, `WatchData`, `LeaseData`, `watchModule`, `leaseModule`, `claimLease`, and `renewLease`; `packages/mcp-server/src/dataplane/features/threads/early/watch-ports.ts` wraps those in `durableWatchPorts` and `leasedWatchPorts`. `packages/mcp-server/src/dataplane/features/threads/early/runner.ts` exports `threadsRunner`, a `DeltaRunner` wrapper used around thread `create`, `send`, and `invite` calls.

`packages/mcp-server/src/dataplane/features/threads/early/huddle-timers.ts`, `packages/mcp-server/src/dataplane/features/threads/early/huddle-order.ts`, `packages/mcp-server/src/dataplane/features/threads/early/positions.ts`, `packages/mcp-server/src/dataplane/features/threads/early/attendance.ts`, `packages/mcp-server/src/dataplane/features/threads/early/lineage.ts`, `packages/mcp-server/src/dataplane/features/threads/early/membership.ts`, and `packages/mcp-server/src/dataplane/features/threads/early/audience.ts` export their feature IDs, data types, and modules; audience also exports `newestAudience`, `reconcileAudience`, and `audienceRefusal`, called internally by the outbox `send` guard and the runner `send` path. `packages/mcp-server/src/dataplane/features/threads/early/shared.ts` exports schemas and `grantRefusal`, `huddleNotes`, `huddleOf`, `turnTakers`, `payloadText`, `replyProblem`, and `sha256` used across these modules. `packages/mcp-server/src/dataplane/features/threads/early/fixtures.ts` exports test actors, `testClock`, `testConfig`, `ledgerNote`, `delivered`, `huddleService`, and `fakeDelta`.

## Contracts

Creation and actions enforce guards before state changes: guests are rejected as attendance participants in `attendance.ts`; audience actions reject superseded scope versions in `audience.ts`; bindings reject binding for another surface and, except for server actors, require write grant in `bindings.ts`; cursors require the thread to match the bound room or inbox and `ack` accepts only the newest delivered item in `cursors.ts`; outbox sends preserve per-lane sequence order, refuse a busy lane, earlier waiting post, backoff, and exposed audience, and count attempts excluding outages toward `OUTBOX_ATTEMPTS_MAX` in `outbox.ts`.

Huddle ordering in `huddle-order.ts` requires matching epoch for `say`, increments turn and epoch, rejects participants over turn limit or past deadline, and `unsay` only with the current epoch. Timers in `huddle-timers.ts` fire only when due and not landed; lineage in `lineage.ts` allows reopen by participants, or operators only after `HOLDS_MAX`; positions in `positions.ts` settle by dissent or unanimous endorsement from turn takers within `POSITION_WINDOW_MS`; membership in `membership.ts` creates only configured invitees and `drop` only when configuration no longer lists the invitee; leases in `watch.ts` require epoch `record.data.epoch + 1` and unexpired holder/epoch for renewal.

Failure paths return refusal strings from guards, return `{ refused }`, `{ attendance: "unknown" }`, or `{ state: "lapsed" }` from several queries on exceptions, convert audience registry errors to `audience-unknown`, retry or fail outbox posts, and make runner sends return an `audience-exposed` error result when refused.

## Connections

These files depend on `zod`, the engine `feature`, `creation`, `action`, `query`, and `walkRecords` helpers, catalogue thread types, `huddle.ts` folding and actions, `delta-rooms.ts` limits and configuration, `room-record.ts` and `room-watch.ts` constants, `memory-scope.ts` authorization, `redact.ts`, Node `crypto`, and `ServerContext` dependencies including `deps.ledger`, `deps.substrate`, `deps.config`, and `deps.now`.

## Review notes

Check key construction and prefix listing in `bindings.ts`, `cursors.ts`, `attendance.ts`, and `audience.ts`, especially limits of 500 and sorting by sequence or `scopeVersion`. Check `WeakMap` handoff of guard-computed values in `attendance.ts`, `bindings.ts`, and `lineage.ts`. Check repeated ledger scans in `shared.ts`, `lineage.ts`, and `audience.ts`, epoch and deadline comparisons in `huddle-order.ts`, backoff and timeout recovery in `outbox.ts` and `watch.ts`, and exception fallbacks that mask registry or ledger errors in queries, `audienceRefusal`, and `threadsRunner`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/threads/index.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/retention.ts`
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`

## Files

- `packages/mcp-server/src/dataplane/features/threads/early/attendance.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/audience.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/bindings.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/cursors.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/fixtures.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/huddle-order.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/huddle-timers.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/index.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/lineage.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/membership.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/outbox.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/positions.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/runner.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/shared.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/watch-ports.ts`
- `packages/mcp-server/src/dataplane/features/threads/early/watch.ts`
