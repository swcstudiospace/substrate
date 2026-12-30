<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/52)","sourcesHash":"f4e8dcb406b49b6f3aac74e37c7d88de48c956ce9394d9b244f943c8cded8906","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (46/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides room-thread watching with durable replay handling and per-route/per-tool access declarations for scoped callers.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60000`), `WatchedThread` (`graphId`, `threadId`, nullable `to`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message`, `live`), `RoomWatchPorts`, and `RoomWatcher`. `RoomWatcher.follow(thread)` starts holding a thread as not remembered, `resume()` re-holds previously returned threads, and `stop()` aborts all held watches and awaits in-flight runs. No external callers are shown in the given source.

`packages/mcp-server/src/route-policy.ts` exports `Declaration` (`{kind:"repo-gated",by}` or `{kind:"global",reason}`), `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration(path)`, and `toolDeclaration(tool)`. Both lookup functions return `Declaration | undefined`. No callers of these lookups are shown in the given source.

## Contracts

In `packages/mcp-server/src/room-watch.ts`, `hold()` returns immediately if stopping, refreshes an already-held `threadId` to most-recent position, otherwise inserts a new `AbortController` and aborts/deletes oldest entries while size exceeds `32`. `resume()` retries `threads()` until non-null or abort, catches rejection as `null`, takes at most the first `32`, reverses that slice, and skips already-held threads. `stop()` aborts the stopping controller and every held controller, clears `held`, and awaits all `running` promises.

`keep()` reconnects until aborted: it OR-accumulates `remember(thread)`, logs when still unregistered, calls `connect()`, logs non-abort failures, then delays by `backoff(attempt)` and increments `attempt`; successful steps invoke the callback that resets `attempt` to `0`. `backoff()` is `min(60000, 1000 * 2**attempt)`.

`connect()` throws when `seen()` returns `null`. Messages arriving before `live()` are buffered; after `live()` they go through a serialized promise chain. A step that returns `false` or rejects sets `failed`, logs, aborts the cut signal, and prevents later steps in that chain from running. If not baselined, buffered messages are individually `mark()`ed followed by `mark(thread, null)`. If baselined, `unseen()` keeps only messages after the last buffered id present in `seen.ids`. `deliver()` sends at most one `notice()` per `from` per batch, calls `notice()` before `mark()` for each message, and returns `false` immediately on either failing, leaving remaining messages in that batch unprocessed.

In `packages/mcp-server/src/route-policy.ts`, the two records are keyed by exact REST path strings and exact tool-name strings as written. `toolDeclaration()` uses `Object.hasOwn(MCP_TOOL_POLICY, tool)`. `restDeclaration()` first computes a derived `key` — the derivation expression is redacted in the given source — then uses `Object.hasOwn(REST_ROUTE_POLICY, key)`. Undeclared keys therefore yield `undefined` from these functions; any refusal behaviour is not implemented in the shown code.

## Connections

`packages/mcp-server/src/room-watch.ts` has no imports; all I/O is injected through `RoomWatchPorts`: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, and `log`. `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `./insights/route.ts`; its visible use is within the redacted derivation noted above.

## Review notes

Check cap/eviction order, `resume()` slicing before reversing, backoff reset only on successful steps, `seen() === null` reconnect behaviour, baseline versus `unseen()` cutoff, one-notice-per-sender-per-batch scope, and notice-before-mark ordering with early `false` exit. For policy changes, check that new paths/tools are present under the exact lookup key, have the intended `kind`, and that `/insights/:id` handling in `restDeclaration()` remains consistent with the redacted key derivation.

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
