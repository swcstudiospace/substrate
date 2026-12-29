<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/51)","sourcesHash":"e8577cca6770734900eabf2bdd256a96fc5cf6e51e9089c5123f266b29f25def","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (45/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a reconnecting watcher for room threads and the declaration tables used to look up scoped-access policy for REST routes and MCP tools.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1_000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60_000`), the `WatchedThread`, `WatchedMessage`, `WatchSink`, and `RoomWatchPorts` interfaces, and `RoomWatcher`. `RoomWatcher` exposes `follow(thread)`, `resume()`, and `stop()`; internally it calls every `RoomWatchPorts` method: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, and `log`. No external caller of `RoomWatcher` is shown in the given source.

`packages/mcp-server/src/route-policy.ts` exports the `Declaration` union type, `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration(path)`, and `toolDeclaration(tool)`. `Declaration` is either `{ kind: "repo-gated", by: string }` or `{ kind: "global", reason: string }`. No caller of the two lookup functions is shown in the given source.

## Contracts

`RoomWatcher.hold` keeps at most `ROOM_WATCH_THREADS_MAX` entries in its `held` map. Re-following an already-held `threadId` moves its existing controller to the newest position without starting another watch. Adding beyond the cap aborts and removes oldest entries first, logging each removal. After `stop()` begins, `hold` returns immediately; `stop()` also aborts every held controller, clears the map, and awaits all promises in `running`.

`resume()` retries `ports.threads()` until it returns non-null or the stopping signal aborts, delaying by `backoff(attempt)` between attempts. It takes the first 32 returned threads, reverses them, and holds each one not already held.

`keep()` loops until its signal aborts. It calls `remember` until that returns true, then `connect`; any thrown error is logged when not aborted, followed by a backoff delay. `backoff` doubles from 1s and is capped at 60s; `attempt` is reset only through the `healthy` callback, which `connect` invokes after a processing step returns true.

`connect()` throws if `ports.seen(threadId)` returns null. Messages arriving before the sink's `live()` callback are buffered in `backlog`; afterwards each message is processed singly. All processing steps are chained onto one promise in order, run one at a time, and a step returning false (or rejecting, which is converted to false) sets `failed`, logs, and aborts the `cut` controller, causing later queued steps to return without running; the outer `watch` receives `AbortSignal.any([signal, cut.signal])`, and `connect` awaits the chain in its `finally`.

On `live()`, if `seen.baselined` is true the backlog is filtered by the internal `unseen` helper, which returns everything after the last message whose id is in `seen.ids` (all messages if none match, none if the last matches). If not baselined, `baseline` marks each backlog id in order and then calls `mark(thread, null)`, returning false on the first failed mark. `deliver` calls `notice(thread, message.from)` at most once per distinct `from` within one batch, before marking that message; a false `notice` or `mark` returns false immediately, leaving any earlier messages in the batch already marked.

`restDeclaration` and `toolDeclaration` use `Object.hasOwn` and return `undefined` for any key absent from their respective records.

## Connections

`room-watch.ts` depends only on its injected `RoomWatchPorts` and on built-ins (`Map`, `Set`, `Promise`, `AbortController`, `AbortSignal.any`). `route-policy.ts` imports `routeKey` from `./insights/route.ts`; the line deriving the lookup key inside `restDeclaration` is redacted in the given source, so its exact behaviour is not described here.

## Review notes

When changing `room-watch.ts`, check that notice-before-mark ordering, the single in-order processing chain, and the failure-aborts-reconnect path are preserved, since reordering them changes which messages are reprocessed after a failure. Check eviction and re-follow ordering against the 32-thread cap, that `stop()` still awaits in-flight work, and that backoff reset remains tied to successful steps rather than to connection alone. Verify `unseen` against backlogs where the last known id is at the start, middle, end, and absent.

When changing `route-policy.ts`, check that any new route path or tool name gets an entry in the correct record, because the lookup functions return `undefined` otherwise. Check that each `repo-gated` entry's `by` string names the check its handler actually uses and each `global` entry's `reason` matches what the handler accesses, since this file only stores those strings. Confirm the `/insights/:id` entry remains declared alongside `/insights`, and do not add prefix-style keys, as lookups are exact `Object.hasOwn` checks on a single derived key.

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

- `packages/mcp-server/src/room-watch.ts`
- `packages/mcp-server/src/route-policy.ts`
