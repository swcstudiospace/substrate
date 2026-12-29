<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/50)","sourcesHash":"e8577cca6770734900eabf2bdd256a96fc5cf6e51e9089c5123f266b29f25def","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (44/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase watches room threads for messages originating outside `room_post` and declares which REST routes and MCP tools scoped callers may access.

## Interface

- `packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (`32`), `ROOM_WATCH_BACKOFF_MIN_MS` (`1_000`), `ROOM_WATCH_BACKOFF_MAX_MS` (`60_000`), the `WatchedThread`, `WatchedMessage`, `WatchSink`, and `RoomWatchPorts` interfaces, and `RoomWatcher`.
- `RoomWatcher.follow(thread)` starts or refreshes a watch; `resume()` restores previously watched threads; `stop()` aborts all watches and awaits in-flight work. No external caller is shown in the given source.
- `packages/mcp-server/src/route-policy.ts` exports `Declaration`, `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration(path)`, and `toolDeclaration(tool)`. The lookup functions return the matching declaration or `undefined`, using `Object.hasOwn` for the check.

## Contracts

- `RoomWatcher` holds at most 32 threads. Re-following a held thread only moves it to most-recently-used; exceeding the cap aborts and removes the least-recently-used entries and logs each eviction.
- `resume()` retries reading the thread list with exponential backoff until it succeeds or `stop()` aborts it, then holds the newest 32 threads oldest-first, skipping any already held.
- Each watch loop re-registers the thread if not yet remembered, logs failures, and reconnects after `backoff(attempt)`, capped at 60 seconds; a successful step resets the attempt counter.
- In `connect()`, a `null` ledger result throws. Messages arriving before `live()` are buffered; on `live()`, an un-baselined thread only marks the backlog and then marks the baseline with a `null` id, while a baselined thread delivers only messages after the last already-seen id.
- Delivery runs strictly sequentially. Per batch, `notice` is called once per sender and always before `mark` for that message; any `false` from `notice`, `mark`, or a step aborts the connection via a cut signal so the work is retried on reconnect, and nothing later in the chain is marked.
- In `packages/mcp-server/src/route-policy.ts`, a `Declaration` is either `{ kind: "repo-gated", by }` or `{ kind: "global", reason }`. This file only records declarations and returns `undefined` for undeclared names; any refusal based on that is not implemented in the given source.

## Connections

- `RoomWatcher` depends entirely on the injected `RoomWatchPorts`: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, and `log`, plus `AbortController`/`AbortSignal`. No other imports are shown in `packages/mcp-server/src/room-watch.ts`.
- `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `./insights/route.ts`; the line computing the lookup key is redacted in the given source, so its exact use is not described here.

## Review notes

- Check cap and recency changes against eviction order in `hold()`, and that `stop()` still awaits every promise tracked in `running`.
- Preserve the notice-before-mark and sequential-step ordering, per-sender dedup scope, baseline behaviour, and the `unseen()` last-known-index slicing; changes there alter duplicate-versus-lost notice behaviour across reconnects and restarts.
- When adding a route or tool, confirm a matching key was added to the relevant policy record and that the named gating check in the `by` string corresponds to a real handler check elsewhere; this file does not verify either.
- Verify any change to the redacted lookup-key line in `restDeclaration()` against the templated `/insights/:id` entry, since that behaviour cannot be confirmed from the given source.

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
