<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/51)","sourcesHash":"393317d95d8d845d0a21c151561e9531e141c01527dd61004dafd4cd869cbd38","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts"]} -->
# packages/mcp-server/src (46/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the HTTP transport for substrate-mcp in `packages/mcp-server/src/server.ts` and production event-bus and presence adapters in `packages/mcp-server/src/service/adapters.ts`.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which builds a `node:http` server, dispatches requests in its internal `handleRequest`, and overrides `server.close`. It also exports `refusalShape`, `AnonymousCallerLog`, `HttpServerOptions`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, and `memoryWriteStatus`; within the shown code these are called by `createHttpServer` or its request handler. The handler routes `POST /mcp`, `/brief`, `/events`, `/events/query`, `/memory`, `/handoff`, `/drift`, `/verify`, `/evidence`, `/docs/*`, `/corpus/*`, `/skills/*`, `/steering/*`, `/worktrees/*`, `/cross-repo/*`, `/insights`, and `GET /healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, `/events/stream`, `/events/dead-letters`, `/.well-known/agent-card.json`, plus other shown paths, otherwise answering 404.

`packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`. In the shown code only `busClient` is called, as the `makeClient` callback inside `productionEventBus`; no caller of the other adapter exports is shown.

## Contracts

`handleRequest` answers 400 for a missing or malformed `Host` or request target, 421 when `hostAllowed` rejects the host, and 403 when `originAllowed` rejects an `Origin`. It then resolves legacy and fabric credentials; a fabric refusal, an unmapped bearer, a public-edge request without a surface, or a missing surface when `config.allowAnonymous` is false is answered 401, with `GET /healthz`, the Superset webhook, and the local-peer `GET /livez` path handled by separate branches in the code. `POST` routes listed in `JSON_BODY_ROUTES` answer 415 for a non-JSON content type after the bearer check and before admission. `auditedRest` returns false and answers 503 when `auditRest` returns a denial, and handlers shown as `if (!(await auditedRest(...))) return;` do not proceed.

`healthStatus` returns 503 when a ledger is configured and `eventsWritable` is false, otherwise 200 when `index` or `greptime` is true and 503 otherwise. `memoryWriter` ignores its body-writer argument and returns `surface ?? "unknown"`. `memoryWriteStatus` maps accepted verified writes to 200, accepted unverified writes to 202, `conflict` to 409, `quarantined` to 422, reasons starting `store.` to 503, and other outcomes to 403. `POST /events` answers 400 for a non-object body or non-string `graph_id`, 403 for the shown attribution, reserved-action, and anonymous-bridge refusals, and 202 or 503 according to `result.stored`. Several shown routes check surface or operator status before reading or auditing the body, including dead-letter, skills approval, docs ingest, corpus, and cross-repo compensation routes. The overridden `close` stops the loggers, lag monitor, and lease sweeper, closes steering waiters, aborts streams, and destroys in-flight sockets after the grace period.

In `packages/mcp-server/src/service/adapters.ts`, `busClient` creates a Bun `RedisClient` with `autoReconnect: false`, `maxRetries: 0`, and `enableOfflineQueue: false`, and its `publish` and `subscribe` await the initial connect promise. `hostedCacheEndpoint` is true only when the Dragonfly endpoint class is `cloud-tls`; `productionEventBus` disables the bus for a hosted endpoint, and `productionPresence` returns null when the URL is absent, refused, or hosted. `withholdCloudError` replaces `lastError` only for a non-null breaker with a non-null error on a `cloud-tls` endpoint.

## Connections

`packages/mcp-server/src/server.ts` depends on the `Substrate` service, `SubstrateConfig` helpers, `Observability` and audit helpers from `observe.ts`, `Admission` and route classes, `http-io.ts` body and response helpers, `handleMcp`, event streaming, steering, skills, worktree, docs, corpus, insights, identity, and redaction modules, plus `node:http`, `node:crypto`, and `zod`. `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `createEventBus`, `DragonflyPresenceStore`, and the config and endpoint-class types.

## Review notes

Check any new route against `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`, the fabric-exempt list, `ANONYMOUS_ROUTES`, admission classification, guest and repo-scope checks, and its `auditedRest` tool name. Check ordering of bearer, fabric, identity, content-type, scope, and admission checks, because several refusals depend on running before body reads or handler calls. Check status-code changes against the explicit mappings for health, memory, events, dead letters, steering, and budget refusals. Check additions to `createHttpServer` for matching cleanup in the overridden `close`, and check adapter changes for the hosted-endpoint and no-retry, no-offline-queue settings.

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
