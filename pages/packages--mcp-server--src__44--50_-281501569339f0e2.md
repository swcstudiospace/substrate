<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/50)","sourcesHash":"6004813049ab96343cb52a00e69e58352dc23f7ff7fc874ac2a54ebe80c276f7","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (44/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase holds a per-thread room watch bridge and the declarations that decide which REST routes and MCP tools a scoped caller may reach.

## Interface

`packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (32), `ROOM_WATCH_BACKOFF_MIN_MS` (1,000), `ROOM_WATCH_BACKOFF_MAX_MS` (60,000), the types `WatchedThread` (`graphId`, `threadId`, nullable `to`), `WatchedMessage` (`id`, `from`), `WatchSink` (`message`, `live`), and `RoomWatchPorts`, plus the class `RoomWatcher`. `RoomWatcher` takes a `RoomWatchPorts` in its constructor and exposes `follow(thread)` to start watching, `resume()` to re-watch recorded threads, and `stop()` to abort all held watches and await in-flight work. `RoomWatchPorts` is the boundary to the outside: `watch`, `threads`, `remember`, `seen`, `mark`, `notice`, `delay`, `log`. No caller of `RoomWatcher` is shown in the given source.

`packages/mcp-server/src/route-policy.ts` exports the `Declaration` union (`{ kind: "repo-gated", by }` or `{ kind: "global", reason }`), the records `REST_ROUTE_POLICY` (keyed by route path) and `MCP_TOOL_POLICY` (keyed by tool name), and the lookup functions `restDeclaration(path)` and `toolDeclaration(tool)`, each returning a `Declaration` or `undefined`. No caller of these lookups is shown in the given source.

## Contracts

In `packages/mcp-server/src/room-watch.ts`, `hold` keeps at most `ROOM_WATCH_THREADS_MAX` entries in an insertion-ordered `Map`: re-following a held `threadId` moves it to the newest position, and overflow aborts and removes entries from the oldest end, logging each drop. `keep` reconnects a thread in a loop until its signal aborts, re-calling `remember` only while unregistered and logging when `remember` returns false while continuing to connect. Retries wait `backoff(attempt)`, which is `min(60_000, 1_000 * 2 ** attempt)`; a step that completes calls the `healthy` callback, resetting the attempt counter to 0. `resume` polls `threads()`, treating a rejected promise as null and retrying with `backoff`, and once readable holds only the first 32 entries, reversed so the newest end up last in eviction order, skipping `threadId`s already held.

In `connect`, a null `seen` result throws, which `keep` catches, logs, and retries. Messages arriving before `live()` are buffered; after `live()` they go through a single chained promise so steps run one at a time in order. If a step returns false or rejects, `failed` is set, the watch's combined signal (`AbortSignal.any` of the hold signal and an internal cut signal) is aborted, later queued steps return without running, and the loop reconnects. On first `live()` for an un-baselined thread, `baseline` marks each buffered message id, then marks `null`; for a baselined thread it delivers only `unseen`, which slices the backlog after the last index whose id is in `known`. `deliver` calls `notice` once per distinct `from` in a batch, and marks each message after its notice; any false from `notice` or `mark` returns false immediately, leaving later messages in that batch unmarked.

In `packages/mcp-server/src/route-policy.ts`, both lookups use `Object.hasOwn` on the policy record and return `undefined` for any name not present as an own key. `restDeclaration` first transforms the path with `routeKey` (from `./insights/route.ts`) before the lookup — the exact transformed form is shown only as a templated insight key in the given source. Policy entries are data only: `repo-gated` entries name a check in `by`, `global` entries give a `reason`, and the records themselves perform no gating.

## Connections

`packages/mcp-server/src/room-watch.ts` has no imports in the given source; it depends only on the injected `RoomWatchPorts` and on `AbortController`, `AbortSignal.any`, and timers abstracted behind `ports.delay`. All persistence — stored threads, baselined flags, seen ids, notices — lives behind those ports, whose implementations are not shown.

`packages/mcp-server/src/route-policy.ts` imports only `routeKey` from `./insights/route.ts`. Its `by` and `reason` strings name handlers and checks (for example `scopedRepoRefusal`, `scopedGraphRefusal`, `runInsight`) that are defined elsewhere and not shown, so whether each handler actually performs the named check is not verifiable from this source.

## Review notes

For `packages/mcp-server/src/room-watch.ts`, check the eviction loop in `hold` (it aborts from the oldest end while size exceeds the cap), the `healthy` reset placement inside `connect`'s step chain, and the notice-before-mark ordering in `deliver`, since a change there shifts which messages a reconnect replays. Verify `unseen` against a backlog whose last known id is absent (slices from 0) and against a baselined thread with an empty backlog. Check that `stop` still awaits every promise added to `running`, and that a `seen` port returning null still forces a reconnect rather than delivery.

For `packages/mcp-server/src/route-policy.ts`, check that any new route path or tool name gets an entry, since an absent key makes the lookup return `undefined`; that a new templated route is handled by the `routeKey` transform rather than added as a literal key; and that each `repo-gated` entry's `by` string still names the check the handler runs, since this file does not enforce that correspondence itself.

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
