<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/50)","sourcesHash":"d5bcb19d207af5bbeb6e683113e2ce88bc1d63accc3c1b0d45b302b15125c276","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (44/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` declares repo-scope policy for REST routes and MCP tools, and watches already-used room threads for messages arriving outside `room_post`.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1_000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60_000`), interfaces `WatchedThread` (`graphId`, `threadId`, `to: string | null`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message`, `live`), and `RoomWatchPorts`, plus class `RoomWatcher`. `RoomWatcher.follow(thread)` starts holding a thread without awaiting; `resume()` re-holds previously watched threads; `stop()` aborts all holds and awaits in-flight runs. No external caller is shown in the given source; internally `RoomWatcher` calls the injected `RoomWatchPorts`.

`packages/mcp-server/src/route-policy.ts` exports type `Declaration` (`{kind:"repo-gated", by}` or `{kind:"global", reason}`), records `REST_ROUTE_POLICY` keyed by route path and `MCP_TOOL_POLICY` keyed by tool name, and lookup functions `restDeclaration(path)` and `toolDeclaration(tool)`, each returning `Declaration | undefined`. No caller is shown in the given source.

## Contracts

In `room-watch.ts`, `hold` is a no-op once `stop` has aborted, re-`follow`ing a held `threadId` only moves its existing controller to most-recent, and inserting beyond 32 entries aborts and deletes oldest entries, logging each eviction. `resume` retries `ports.threads()` until it returns non-null or stop aborts, slicing to 32, reversing so newest are held last, skipping already-held ids, delaying with `backoff(attempt)` between tries. `keep` loops until its signal aborts: it calls `ports.remember` until that returns true, runs `connect`, logs non-abort failures, then delays by `backoff(attempt)` and increments `attempt`; a successful delivery step resets `attempt` to `0` via the `healthy` callback. `backoff` is `min(60_000, 1_000 * 2 ** attempt)`.

`connect` throws if `ports.seen(threadId)` returns null. Messages arriving before `live()` are buffered; on `live()`, a baselined thread delivers only `unseen(backlog, known)` — items after the last backlog index whose `id` is in `seen.ids` (all items if none matches) — while a non-baselined thread instead `baseline`s: `mark(thread, id)` for each buffered message, then `mark(thread, null)`. Steps are chained sequentially on one promise; a step returning false sets `failed`, logs, and aborts the `cut` controller whose signal is combined with the hold signal via `AbortSignal.any`, and later steps then do nothing. `deliver` calls `notice(thread, from)` at most once per distinct `from` per batch, before `mark(thread, message.id)` for that message, and returns false on the first false `notice` or `mark`. `watch` is awaited inside `try/finally` that also awaits the chained work.

In `route-policy.ts`, both lookups use `Object.hasOwn` and return `undefined` for undeclared names; the given source contains no enforcement code beyond these lookups and stored `by`/`reason` strings. `REST_ROUTE_POLICY` contains a literal `/insights/:id` entry alongside `/insights`; the key derivation inside `restDeclaration` is redacted in the given source, so its mapping behaviour is not described here.

## Connections

`room-watch.ts` depends only on its injected `RoomWatchPorts`: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, `log`, plus `AbortController`/`AbortSignal`. Implementations of those ports are not in the given source. `route-policy.ts` imports `routeKey` from `./insights/route.ts`; its use falls in the redacted portion of `restDeclaration`.

## Review notes

When changing `room-watch.ts`, check the notice-before-mark ordering and per-batch-only sender dedup in `deliver`, sequential chaining and `cut` abort in `connect`, baseline versus `unseen` branching, LRU eviction order in `hold`/`resume`, and that `stop` still awaits every promise in `running`. When changing `route-policy.ts`, check that new route paths and tool names get entries (undeclared names look up as `undefined`), that `/insights/:id` handling stays consistent with the redacted key derivation, and that `by`/`reason` strings are only declarations in this file — any actual gating lives in handlers not shown here.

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
