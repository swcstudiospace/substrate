<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/48)","sourcesHash":"9e54e9ca3a7590b700d5799b8faf0ddd3440dfcc99ce9de652c944c029c52f10","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts","packages/mcp-server/src/server.ts"]} -->
# packages/mcp-server/src (43/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements room wake and watch notifications, scoped route and tool declarations, and the HTTP entry point that enforces authentication, admission, audit, and dispatch.

## Interface

- `packages/mcp-server/src/room-wake.ts` exports `ROOM_WAKE_SESSIONS_MAX` (8), `ROOM_WAKE_BUDGET_MS` (2000), `ROOM_WAKE_FRESH_MS` (15 minutes), types `WakeReason`, `SurfaceWake`, and `WakeReceipt`, and functions `unwoken`, `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, and `roomWakeTargets`. No caller is shown in the provided sources.
- `packages/mcp-server/src/room-watch.ts` exports `ROOM_WATCH_THREADS_MAX` (32), `ROOM_WATCH_BACKOFF_MIN_MS`, `ROOM_WATCH_BACKOFF_MAX_MS`, types `WatchedThread`, `WatchedMessage`, `WatchSink`, and `RoomWatchPorts`, and class `RoomWatcher` with public `follow`, `resume`, and `stop`. All external effects go through the injected `RoomWatchPorts`.
- `packages/mcp-server/src/route-policy.ts` exports type `Declaration`, records `REST_ROUTE_POLICY` and `MCP_TOOL_POLICY`, and lookups `restDeclaration` and `toolDeclaration`.
- `packages/mcp-server/src/server.ts` (part 1 only) exports `AnonymousCallerLog`, `HttpServerOptions`, `BodyTooLargeError`, stream constants, `refusalShape`, `stderrCause`, `streamRefusal`, `publicEdgeNeedsBearer`, `isLoopbackRemote`, `healthStatus`, `memoryWriter`, `memoryWriteStatus`, and `createHttpServer`. Within the shown code, `createHttpServer` uses `restDeclaration`; `toolDeclaration` is imported but its use is not shown.

## Contracts

- `roomWakeFresh` returns true only when `last_seen_at` is defined and parses to within `ROOM_WAKE_FRESH_MS` of `now`. `roomWakeTargets` filters sessions to recipient surfaces, sorts by `last_seen_at ?? updated_at` descending with `session_id` as tie-break, and slices to 8. The three notice functions interpolate only `graphId`, `huddleId`, and `from` arguments; they accept no post-body argument.
- `RoomWatcher.hold` re-inserts an already-held thread without restarting it, and evicts and aborts oldest entries above 32. `resume` retries `threads()` with exponential backoff until non-null. `connect` throws when `seen()` returns null. Pre-`live()` messages are buffered; on `live`, a baselined thread delivers only messages after the last known id, otherwise it marks the backlog as a baseline. `deliver` sends one `notice` per sender per batch, marks each message after its notice, and any false result sets failure, aborts the inner signal, and triggers reconnect. `stop` aborts the stopping controller and all held controllers, then awaits running promises.
- `route-policy.ts` records map exact route paths and tool names to a `repo-gated` declaration with a `by` string or a `global` declaration with a `reason` string; the lookups return `undefined` for names not present as own properties. The records themselves perform no gating in the shown code.
- In `server.ts`, `handleRequest` answers 400 for malformed Host or target, 421 for a disallowed Host, and 403 for a disallowed Origin, before resolving authorization. A fabric refusal answers 401. Unmapped bearers, public-edge requests without a surface, and non-anonymous requests without a surface answer 401. JSON-body POST routes answer 415 for non-JSON media types. When `config.repoScope.enforced` is true and `restDeclaration` returns undefined, the handler calls `substrate.refuseUndeclared` and answers with its status and body before dispatch. Admission refusals are sent before handlers. `auditedRest` answers 503 and blocks the handler when `auditRest` returns a denial; an unexpected audit throw denies only when `auditMode(tool)` is `"fail-closed"`. `healthStatus` returns 503 when a ledger is configured and events are not writable. `memoryWriter` ignores its body-writer argument and returns the token surface or `"unknown"`.

## Connections

- `room-wake.ts` depends only on type `LiveSessionMetadata` from `packages/mcp-server/src/planning/steering-sessions-store.ts`.
- `room-watch.ts` has no imports in the shown source; it depends on caller-supplied `RoomWatchPorts` for streaming, persistence, notice delivery, delay, and logging.
- `route-policy.ts` imports `routeKey` from `packages/mcp-server/src/insights/route.ts`.
- `server.ts` depends on `Substrate`, `SubstrateConfig`, and `Observability` objects and imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/observe.ts`, `packages/mcp-server/src/route-policy.ts`, `packages/mcp-server/src/fabric-auth.ts`, `packages/mcp-server/src/mcp.ts`, and many feature modules.

## Review notes

- Check that notice constructors never gain a post-content parameter, that freshness and target ordering match the constants above, and that `RoomWatcher` still notices before marking and never marks later messages after a failed step.
- Check that any new route or tool is added to the policy records with the handler behaviour it names, since undeclared names are refused under scoping.
- Check ordering changes in `handleRequest`: Host/Origin, bearer, guest, media-type, undeclared-route, and admission checks precede handlers, and audit denials still block dispatch.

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

- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/room-watch.ts`
- `packages/mcp-server/src/route-policy.ts`
- `packages/mcp-server/src/server.ts`
