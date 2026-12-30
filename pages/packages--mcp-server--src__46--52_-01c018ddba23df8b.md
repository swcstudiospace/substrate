<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/52)","sourcesHash":"c05b9e79dc21b4cb8e17b37aa66a381fadbd4fa211ea53b26ead3c87af63b192","sourceSha":"a0e50fbea7357430f56c6c25cd559f238559595f","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (46/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains the room-thread watcher that emits notices for externally arriving messages, and the declarative route/tool policy tables used for scoped-caller decisions.

## Interface

`packages/mcp-server/src/room-watch.ts` exports constants `ROOM_WATCH_THREADS_MAX` (32), `ROOM_WATCH_BACKOFF_MIN_MS` (1,000), and `ROOM_WATCH_BACKOFF_MAX_MS` (60,000); interfaces `WatchedThread` (`graphId`, `threadId`, nullable `to`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message`, `live`), and `RoomWatchPorts`; and class `RoomWatcher`. `RoomWatcher.follow(thread)` starts holding a thread, `resume()` re-holds previously recorded threads, and `stop()` aborts all holds. All external effects go through injected `RoomWatchPorts`: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, `log`. No caller outside this file is shown.

`packages/mcp-server/src/route-policy.ts` exports type `Declaration` (`{kind:"repo-gated", by}` or `{kind:"global", reason}`), readonly records `REST_ROUTE_POLICY` and `MCP_TOOL_POLICY` keyed by route path or tool name, and lookup functions `restDeclaration(path)` and `toolDeclaration(tool)`, each returning the stored `Declaration` or `undefined`. The key derivation inside `restDeclaration` is redacted in the given source, so its exact form is not described here.

## Contracts

`RoomWatcher` holds at most 32 threads in an insertion-ordered map: re-holding a held `threadId` moves it to the newest position without starting another watch; inserting beyond 32 aborts and removes oldest entries and logs each eviction. Retry delay is `min(60_000, 1_000 * 2 ** attempt)`. `keep()` loops until its signal aborts, calls `remember` until it returns true, and resets `attempt` only when a queued processing step returns true.

In `connect()`, a `null` result from `seen()` throws. Messages arriving before `live()` are buffered. On `live()`, if not baselined, `baseline()` marks each buffered id then marks `null`, with no notices; if baselined, it delivers only messages after the last buffered id present in `seen.ids`. `deliver()` calls `notice` at most once per distinct `from` within a batch, calls `notice` before `mark` for each message, and returns `false` on the first failing `notice` or `mark`. Processing steps are chained serially on one promise; a failed step sets a failure flag, aborts the watch via a secondary controller, and causes later queued steps to be skipped.

`route-policy.ts` itself only stores declarations and performs `Object.hasOwn` lookups; it contains no handler or enforcement code in the shown source.

## Connections

`room-watch.ts` has no imports shown; it depends solely on the injected `RoomWatchPorts` implementation and on `AbortController`/`AbortSignal`. `route-policy.ts` imports `routeKey` from `./insights/route.ts`; no unredacted use of it is visible in the given source.

## Review notes

When changing `room-watch.ts`, check eviction order, the notice-before-mark ordering, per-batch sender deduplication, baseline versus replay slicing in `unseen()`, backoff reset conditions, and that `stop()` awaits the tracked running promises. When changing `route-policy.ts`, check that every new route path or tool name has an entry or the lookup returns `undefined`, and verify the named `by` checker or `reason` against the actual handlers elsewhere, since those behaviours are not implemented in this file.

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
