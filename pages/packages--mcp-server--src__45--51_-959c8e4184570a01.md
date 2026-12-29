<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/51)","sourcesHash":"d4385fcea152ef68912f6966b8442491069178cdcd0d2d89a0b9303b54453085","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (45/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These files implement a room-thread watch bridge and the static route/tool declaration tables used for scoped-caller lookups in `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1_000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60_000`), interfaces `WatchedThread` (`graphId`, `threadId`, `to: string | null`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message()`, `live()`), and `RoomWatchPorts` (`watch()`, `threads()`, `remember()`, `seen()`, `mark()`, `notice()`, `delay()`, `log()`), plus class `RoomWatcher` with `constructor(ports)`, `follow(thread)`, `resume()`, and `stop()`. No caller of `RoomWatcher` is shown in the provided source; internally it calls only the injected `RoomWatchPorts`.

`packages/mcp-server/src/route-policy.ts` exports type `Declaration` (`{kind: "repo-gated", by}` or `{kind: "global", reason}`), records `REST_ROUTE_POLICY` and `MCP_TOOL_POLICY`, and lookup functions `restDeclaration(path)` and `toolDeclaration(tool)`. No caller of either lookup is shown in the provided source.

## Contracts

In `packages/mcp-server/src/room-watch.ts`, `RoomWatcher.held` is capped at 32 entries: re-`hold()`ing an existing `threadId` moves it to the end, and overflow aborts and deletes oldest entries first. `resume()` retries `threads()` with backoff until it returns non-null or `stopping` aborts, then holds at most the first 32 returned threads in reverse order, skipping already-held ids. `stop()` aborts the stopping controller and all held controllers, clears `held`, and awaits all promises in `running`.

`keep()` loops until its signal aborts: it calls `remember()` until that returns true, logs when it returns false, calls `connect()`, logs caught errors, then delays by `backoff(attempt)` and increments `attempt`. `backoff()` is `min(60_000, 1_000 * 2 ** attempt)`; a successful step in `connect()` resets `attempt` to 0 via the `healthy` callback. `connect()` throws if `seen()` returns null. Messages arriving before `live()` are buffered; on `live()` it either baselines (marks each buffered id, then `mark(thread, null)`) when `seen.baselined` is false, or delivers only the suffix after the last known id (`unseen()`) when true. Steps run sequentially on a chained promise; a step returning false or rejecting sets `failed`, aborts the internal `cut` controller, and later steps return without executing. `deliver()` calls `notice()` at most once per `from` per batch, in order, before `mark()` for each message, and returns false on the first `notice()` or `mark()` returning false. `baseline()` returns false on the first failed `mark(id)` and does not call `mark(thread, null)` in that case.

In `packages/mcp-server/src/route-policy.ts`, `toolDeclaration()` and `restDeclaration()` return the stored `Declaration` only when the key is an own property (`Object.hasOwn`), otherwise `undefined`. The `by`/`reason` strings are stored values; no validation or enforcement code for them appears in this file. The key derivation inside `restDeclaration()` is shown as `[redacted]`, so its exact normalization cannot be described from the provided source.

## Connections

`packages/mcp-server/src/room-watch.ts` has no imports in the provided source; it depends on the injected `RoomWatchPorts` and on `AbortController`, `AbortSignal.any`, `Map`, `Set`, and `Promise`. `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `./insights/route.ts`; no other dependency is shown.

## Review notes

For `packages/mcp-server/src/room-watch.ts`, check changes to notice-before-mark ordering in `deliver()`, the `unseen()` suffix calculation, baseline versus baselined branching, the sequential `work` chain and its `failed`/`cut` abort, backoff reset in `healthy`, LRU eviction in `hold()`, and that `stop()` still awaits `running`. For `packages/mcp-server/src/route-policy.ts`, check that new route paths or tool names are added with exact key spellings matching registration names elsewhere, that `kind` is one of the two declared variants, and that the `[redacted]` key derivation in `restDeclaration()` still maps inputs to the intended record key.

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
