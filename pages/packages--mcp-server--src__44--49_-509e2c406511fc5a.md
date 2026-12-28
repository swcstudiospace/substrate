<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/49)","sourcesHash":"41ca9b059a51203ec917f3e75ac1905ac57fb90f94567e779d8b2cdf4fbe73d3","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/server.ts"]} -->
# packages/mcp-server/src (44/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the HTTP entry point that authenticates, admits, audits, and routes requests before dispatching them in `packages/mcp-server/src/server.ts`.

## Interface

The seen portion of `packages/mcp-server/src/server.ts` exports `createHttpServer`, `AnonymousCallerLog`, `StreamSlots`, `BodyTooLargeError`, `HttpServerOptions`, `refusalShape`, `stderrCause`, `streamRefusal`, `publicEdgeNeedsBearer`, `isLoopbackRemote`, `healthStatus`, `memoryWriter`, `memoryWriteStatus`, `PUBLIC_EDGE_HEADER`, and the stream constants `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, `STREAM_MAX_BACKLOG_BYTES`, `STREAM_MAX_PER_SURFACE`, and `STREAM_MAX_TOTAL`.

`createHttpServer(substrate, config, observability, options)` constructs admission, stream-slot, logging, lease-sweeper, loop-lag, and health-memo state, then registers the internal `handleRequest` handler through Node's `createServer` wrapped in `runInSpanScope`. The return statement and the remainder of the `/events` handler are not in the seen portion. External callers of the other exports are not shown; internally, `handleRequest` calls `hostAllowed`, `originAllowed`, `resolveFabricAuth`, `surfaceForToken`, `guestRouteRefusal`, `routeClass`, `admission.admit`, `auditedRest`, and the route handlers shown.

Handlers shown handle `GET /livez`, `GET /healthz`, `GET /metrics`, `GET /slo`, `GET /slo/history`, `POST /superset/alert`, `GET /superset/view`, `GET /.well-known/agent-card.json`, `POST /evidence`, `POST /brief`, and the start of `POST /events`.

## Contracts

`handleRequest` rejects a missing or malformed `Host` or request target with `400`, a disallowed `Host` with `421`, and a disallowed `Origin` with `403`, before bearer resolution.

`GET /livez` is answered `200` only when the surface is not a guest surface, `isLocalPeer` passes, and no proxy headers are present; it is handled before the bearer check and uses only `livezBody(loopLag)`.

Fabric refusal returns `401`. A fail-closed fabric audit append failure returns `503`; a fail-open non-refusing fabric audit is fired without awaiting. Unless the request is a Superset webhook, an unmapped bearer, a public-edge request requiring a bearer, or a non-`/healthz` request with no surface while anonymous access is off returns `401`. Guest-surface refusal returns `403`. A `POST` to a route in `JSON_BODY_ROUTES` without a JSON content type returns `415` after the bearer check and before admission. When `config.repoScope.enforced` is set, an undeclared REST route returns the status and body from `substrate.refuseUndeclared`. Admission refusal returns `429` for `limited` and `503` for `refused`, with a `Retry-After` header.

`auditedRest` returns `false` and sends `503` when `auditRest` yields a denial. In `auditRest`, an unexpected throw is recorded as `denied` or `allowed` according to `auditMode(tool)`, and only a fail-closed mode produces a denial. `readBody` throws `BodyTooLargeError` when accumulated bytes exceed its cap.

`healthStatus` returns `503` when a ledger is configured and `eventsWritable` is false; otherwise it returns `200` only when `index` or `greptime` is true. `memoryWriter` ignores its body-writer argument and returns `surface ?? "unknown"`. `memoryWriteStatus` maps accepted verified writes to `200`, accepted unverified writes to `202`, conflict to `409`, quarantined to `422`, and other outcomes to `503` when `reason` starts with `store.` and `403` otherwise. `streamRefusal` returns `401` for a null surface and `403` for a non-loopback or proxied caller. `StreamSlots.acquire` enforces per-surface and total caps and returns `null` when either is full. `AnonymousCallerLog.recordKey` folds excess distinct keys into `[redacted]`. `stderrCause` redacts, strips control and separator characters, and truncates to 200 characters.

## Connections

`packages/mcp-server/src/server.ts` depends on `Substrate` from `packages/mcp-server/src/service.ts`, `SubstrateConfig` and token/surface helpers from `packages/mcp-server/src/config.ts`, `Observability` and audit helpers from `packages/mcp-server/src/observe.ts`, and `Admission`, `LongPollSlots`, and `routeClass` from `packages/mcp-server/src/admission.ts`. It also imports from `packages/mcp-server/src/fabric-auth.ts`, `packages/mcp-server/src/watchdog.ts`, `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/route-policy.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/superset/routes.ts`, `packages/mcp-server/src/superset/sign-in.ts`, and numerous other local modules, plus `@​substrate/audit`, `@​substrate/corpus`, `@​substrate/observability`, `zod`, Node `http`/`crypto`, and the MCP SDK.

## Review notes

Check the gate order when changing `handleRequest`: host/origin validation, fabric resolution and audit, bearer refusal, guest refusal, content-type refusal, repo-scope refusal, admission, then handlers. Verify any new route either calls `auditedRest` with the intended tool name or is deliberately handled without it, as the shown `/healthz`, `/metrics`, `/slo`, `/slo/history`, and `/livez` handlers are. Confirm new body-bearing routes are added to `JSON_BODY_ROUTES` and use an appropriate `readBody` cap. Check that surfaces, routes, and refusal shapes remain bounded through `boundClaim`, `findClaim`, `anonymousRoute`, `normalizeRoute`, and `refusalShape`, and that response metrics still record on `res` `close` with the final status code.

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

- `packages/mcp-server/src/server.ts`
