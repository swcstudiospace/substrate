<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/51)","sourcesHash":"d306de064fac781b49300079271a61dff6f2c9baf494c1c94a4adcf1ffabc5cd","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (45/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains the room-message watcher and the route/tool policy declarations used for scoped access decisions.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1_000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60_000`), the `WatchedThread`, `WatchedMessage`, `WatchSink`, and `RoomWatchPorts` interfaces, and `RoomWatcher` with `follow(thread)`, `resume()`, and `stop()`. `RoomWatchPorts` is injected into `RoomWatcher` and supplies `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, and `log`. No external call sites are shown in the provided source.

`packages/mcp-server/src/route-policy.ts` exports `Declaration`, `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration(path)`, and `toolDeclaration(tool)`. `Declaration` is `{ kind: "repo-gated"; by: string }` or `{ kind: "global"; reason: string }`.

## Contracts

In `packages/mcp-server/src/room-watch.ts`, `RoomWatcher` holds at most `ROOM_WATCH_THREADS_MAX` threads; re-following moves an entry to newest, and overflow aborts and removes oldest entries. `resume()` retries `threads()` until non-null, then holds only the first 32 entries in reverse order, skipping already-held thread IDs. `keep()` reconnects with exponential delay capped by the exported backoff bounds and resets the attempt counter only through the `healthy` callback after a successful delivery or baseline step.

`connect()` throws when `seen()` returns null. Messages before `live()` are buffered; on `live()`, an unbaselined thread marks buffered IDs then `mark(thread, null)`, while a baselined thread delivers only messages after the last already-known ID. `deliver()` calls `notice` before `mark`, sends at most one notice per sender per batch, and returns `false` on the first failed `notice` or `mark`. Processing steps are chained sequentially; a failed step sets `failed`, aborts the local watch signal, and later steps return without acting. `stop()` aborts the stopping controller and all held controllers, clears `held`, and awaits all tracked runs.

In `packages/mcp-server/src/route-policy.ts`, both lookups use `Object.hasOwn` and return `undefined` for absent keys. The file contains declarations and lookup functions only; any refusal behaviour by callers is not shown in the provided source. The `by` and `reason` strings are recorded text in the declarations.

## Connections

`packages/mcp-server/src/room-watch.ts` has no imports in the provided source and depends only on the injected `RoomWatchPorts`, `AbortController`, `AbortSignal`, and promises. `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `packages/mcp-server/src/insights/route.ts`; the line deriving the lookup key in `restDeclaration` is redacted in the provided source, so its exact transformation is not described here.

## Review notes

For `packages/mcp-server/src/room-watch.ts`, check changes to eviction order, the 32-thread slice in `resume()`, `unseen()` when no buffered ID is known, notice-before-mark ordering, per-batch sender deduplication, baseline marking, backoff reset/attempt increments, and abort propagation through `AbortSignal.any([signal, cut.signal])`.

For `packages/mcp-server/src/route-policy.ts`, check that new route paths and tool names are added with exact keys, that each entry uses the intended `Declaration` variant, and that consumers handle `undefined` from `restDeclaration` and `toolDeclaration`.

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
