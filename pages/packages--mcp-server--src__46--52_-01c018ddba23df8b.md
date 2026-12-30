<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/52)","sourcesHash":"4694d3a1756ea2a28aea6e8a10828d4d13ed039d5c11e0ae2d445410b9b79613","sourceSha":"2583958c0de05bea6be45b6ec75cc3aa4be868cc","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (46/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase watches room threads for externally-originated messages and declares the repository-scope access policy for REST routes and MCP tools.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (32), `ROOM_WATCH_BACKOFF_MIN_MS` (1,000), and `ROOM_WATCH_BACKOFF_MAX_MS` (60,000). It also exports `WatchedThread` (`graphId`, `threadId`, nullable `to`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message`, `live`), and `RoomWatchPorts` (`watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, `log`). `RoomWatcher` takes those ports in its constructor and exposes `follow(thread)`, `resume()`, and `stop()`; no other call site is shown in the provided source.

`packages/mcp-server/src/route-policy.ts` exports the `Declaration` union type, the `REST_ROUTE_POLICY` and `MCP_TOOL_POLICY` lookup records, `restDeclaration(path)`, and `toolDeclaration(tool)`. The lookup functions return the matching declaration or `undefined`. No call site for them is shown in the provided source.

## Contracts

`RoomWatcher` keeps at most 32 held threads. `follow` and `resume` keep an already-held `threadId`; when capacity is exceeded, the least-recently-held entry is aborted, deleted, and logged. `resume` reads the port's remembered threads only when the result is non-null, takes the first 32 entries, reverses them, and holds each one not already held; while the result is null or the read rejects, it logs and retries with backoff until stopped. `stop` aborts the stopping controller and every held controller, clears the map, and awaits the tracked runs.

Per thread, `keep` repeats `remember` until it returns true, logging once per attempt when it does not, then repeatedly connects until the thread's signal aborts. A failed `connect` is logged unless aborted, then delayed by `backoff(attempt)`, which doubles from 1,000 ms and caps at 60,000 ms. A successful processing step resets the attempt counter.

`connect` throws when `seen` returns null. Messages arriving before `live()` are buffered. When the port reports `live`, a baselined thread delivers only messages after the last already-seen ID; a non-baselined thread marks every buffered message ID and then marks with a null ID. Processing is strictly sequential. Each later step is skipped after a failure or abort. `deliver` sends at most one notice per sender per batch, calling `notice` before `mark` for each message; a false return from either aborts the watch stream through a secondary controller so the thread reconnects.

`route-policy.ts` codes every entry as either `repo-gated` with a `by` string or `global` with a `reason` string. `REST_ROUTE_POLICY` is keyed by exact route-path strings; `MCP_TOOL_POLICY` is keyed by exact tool-name strings. An undeclared path or tool yields `undefined` from the lookup functions. The declarations themselves contain no enforcement logic in this file.

## Connections

`RoomWatcher` depends entirely on the injected `RoomWatchPorts` for stream watching, persistence of threads and seen message IDs, notice delivery, delays, and logging. It imports nothing in the shown source and uses `AbortController`, `AbortSignal.any`, and promise chaining from the runtime.

`route-policy.ts` imports `routeKey` from `./insights/route.ts`. Its policy strings name handler-side check functions in other files, but those handlers and any enforcement of the declarations are not shown here.

## Review notes

When changing `room-watch.ts`, check eviction order and the 32-thread cap, retry behaviour while `threads()` is unreadable, abort propagation through `stop` and the secondary `cut` controller, the sequential failure stop that avoids later marks, notice-before-mark ordering, per-batch sender deduplication, baseline versus `unseen` slicing, and the backoff cap.

When changing `route-policy.ts`, check that every new route path and tool name has an entry with the correct `kind` and an accurate `by` or `reason`, and that renames keep the record keys aligned with the registered names. Confirm any changed `by` string still names the check actually applied by the handler, since the mapping alone does not enforce it.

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
