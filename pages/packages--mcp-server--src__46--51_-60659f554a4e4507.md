<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/51)","sourcesHash":"1a86aed58d211ffa75afdae057cab7433fd46fabb9e5b778761b037177deb0eb","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts"]} -->
# packages/mcp-server/src (46/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part is the HTTP transport for substrate-mcp and the production adapters connecting its service layer to the Dragonfly/Redis-backed event bus and presence store.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which builds a Node `http.Server`, dispatches through its internal `handleRequest`, and overrides `close`. It also exports `refusalShape`, `AnonymousCallerLog`, `HttpServerOptions`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, and `memoryWriteStatus`; within the shown source these are called by `createHttpServer`/`handleRequest` or by tests implied by their exported visibility, with no external caller shown.

`packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`. Within the shown source, `productionEventBus` passes `busClient` as `makeClient` to `createEventBus`, and both bus and presence construction consult `hostedCacheEndpoint`.

## Contracts

In `packages/mcp-server/src/server.ts`, a malformed `Host`/target is `400`, a non-matching `Host` is `421`, and a disallowed `Origin` is `403` before routing. `GET /livez` is answered before the bearer check only for a non-guest, local, non-proxied peer; other requests follow bearer, guest, identity-throttle/revocation, media-type, repo-scope, and admission checks in that order before handlers run. `POST` routes listed in `JSON_BODY_ROUTES` require `application/json` (`415` after bearer, before admission). `auditedRest` returns `false` and answers `503` when `auditRest` denies, and handlers stop. Several routes refuse anonymous (`401`) or non-operator (`403`) callers before reading the body, parsing, or auditing. `healthStatus` returns `503` when a ledger is configured and unwritable, otherwise `200` iff index or Greptime is healthy. `memoryWriter` ignores its body argument and returns the token surface or `"unknown"`; `memoryWriteStatus` maps accepted/verified to `200`, accepted/unverified to `202`, conflict to `409`, quarantined to `422`, `store.`-prefixed refusals to `503`, and other refusals to `403`. `refusalShape` and `AnonymousCallerLog.recordKey` bound logged values and distinct keys, redacting excess keys. The server sets header/request timeouts and, on `close`, stops logs/sweepers, aborts streams, closes steering waiters, and destroys in-flight sockets after the grace period.

In `packages/mcp-server/src/service/adapters.ts`, `busClient` creates a Bun `RedisClient` with `autoReconnect: false`, `maxRetries: 0`, and `enableOfflineQueue: false`, awaiting one `connect()` before publish/subscribe. A `cloud-tls` Dragonfly endpoint disables the production bus and presence store, and `withholdCloudError` replaces the breaker `lastError` only for that endpoint class.

## Connections

`packages/mcp-server/src/server.ts` depends on the `Substrate` service, `SubstrateConfig`, `Observability`, `Admission`/`LongPollSlots`/`StreamSlots`, fabric and legacy token resolution, `auditRest`/`readBody` helpers, `handleMcp`, and route helpers for brief, events, skills, steering, corpus/docs, worktrees, insights, Superset, SLO/metrics, and evidence.

`packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `createEventBus`, `DragonflyPresenceStore` and its backend, `SubstrateConfig`, endpoint classes, and breaker snapshots.

## Review notes

When changing `packages/mcp-server/src/server.ts`, check ordering of host/origin, bearer, fabric, guest, identity, media-type, repo-scope, and admission gates; whether new routes are added to `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`/fabric exemptions, anonymous-route handling, and audit calls with the MCP-equivalent tool name; whether surface/operator refusals still precede body reads where present; and whether `close` still releases timers, streams, waiters, and sockets. Check any new status mapping against handler expectations for `202`/`503` durability cases.

When changing `packages/mcp-server/src/service/adapters.ts`, check that hosted-endpoint exclusions apply to every local-only consumer, that connect failures remain handled without unhandled rejection, and that error withholding does not alter non-cloud endpoints.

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
- `packages/mcp-server/src/service/adapters.ts`
