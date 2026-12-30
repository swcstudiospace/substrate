<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/52)","sourcesHash":"d343af29d80cd9e7ac5b1a439f138fb5e8e7f9be82bfe4c54d481260e80d8ac8","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts"]} -->
# packages/mcp-server/src (47/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the HTTP transport for the MCP substrate service and the production adapters connecting it to the cache-backed event bus and presence store.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which returns a Node `http.Server` with an overridden `close`, plus `AnonymousCallerLog`, `refusalShape(body)`, `publicEdgeNeedsBearer(...)`, `healthStatus(health, ledgerConfigured)`, `memoryWriter(surface, _bodyWriter)`, `memoryWriteStatus(result)`, and the `HttpServerOptions` type. Its request handler dispatches `POST /mcp` to `handleMcp` and implements REST routes including `/brief`, `/events`, `/events/query`, `/events/stream`, `/events/dead-letters`, `/memory`, `/memory/recall`, `/handoff`, `/handoffs`, `/drift`, `/verify`, `/evidence`, `/docs/*`, `/corpus/*`, `/cross-repo/*`, `/skills/*`, `/steering/*`, `/session/context`, `/context/append`, `/presence/publish`, `/nudges`, `/worktrees/*`, `/insights`, `/repo-scope/status`, `/superset/*`, `/rag/state`, `/.well-known/agent-card.json`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, and `/livez`; unmatched routes return 404. `packages/mcp-server/src/service/adapters.ts` exports `busClient(url, connectTimeoutMs)`, `productionEventBus(config)`, `productionPresence(config)`, `hostedCacheEndpoint(config)`, and `withholdCloudError(breaker, endpointClass)`.

## Contracts

In `packages/mcp-server/src/server.ts`, a missing or malformed `Host` returns 400, a disallowed `Host` 421, and a disallowed `Origin` 403 before routing. [redacted] combines legacy tokens, fabric auth, operator scopes, guest checks, and identity checks; unmapped or missing bearers return 401 except for the stated open cases in code, including `GET /healthz` and local-peer `GET /livez`. JSON-body `POST` routes return 415 for non-JSON media types. `auditedRest` returns false and sends 503 when `auditRest` denies, preventing the handler from running. Per-route surface and operator checks occur in route-specific order, in several write routes before body parsing or audit. `healthStatus` returns 503 when a ledger is configured but `eventsWritable` is false, otherwise 200 only if index or Greptime health is true. `memoryWriter` ignores the body writer and returns the token surface or `"unknown"`; `memoryWriteStatus` maps accepted/verified to 200, accepted/unverified to 202, conflict to 409, quarantined to 422, store-prefixed refusal reasons to 503, and other refusals to 403. Admission is checked after bearer resolution and before handlers when `routeClass` is non-null. Unknown fields and malformed bodies are mapped to 400 by route code or the central catch, `BodyTooLargeError` to 413, and uncaught errors to 500 with a generated correlation id. Server header and request timeouts are set, and `close` stops logs, monitors, sweepers, steering waiters, and streams, then destroys in-flight sockets after the grace period.

In `packages/mcp-server/src/service/adapters.ts`, `busClient` creates a Bun `RedisClient` with no retries and no offline queue and awaits the initial connect before publish or subscribe. `productionEventBus` disables the bus for a hosted cache endpoint; `productionPresence` returns null when Dragonfly is unset, refused, or hosted. `withholdCloudError` replaces a breaker's `lastError` only for `cloud-tls` endpoints.

## Connections

`packages/mcp-server/src/server.ts` depends on the `Substrate` service object for most operations, `SubstrateConfig` for tokens, surfaces, admission, fabric, steering, corpus, and feature flags, and `Observability` for spans, metrics, SLO evaluation, and audit appends. It imports route, admission, fabric-auth, steering, skills, worktree, insights, Superset, event-stream, metrics-history, and HTTP I/O helpers from sibling modules, plus `@​substrate/observability` and `@​substrate/corpus`. `packages/mcp-server/src/service/adapters.ts` depends on `bun`'s `RedisClient`, `createEventBus` from `../event-bus.ts`, and the Dragonfly presence backend and store from `../planning/`.

## Review notes

Check gate ordering when changing any route: host/origin, fabric refusal, bearer, guest, identity, media type, repo-scope declaration, admission, audit, and handler do not occur in identical order for every route. Verify audit tool names and the surface/operator checks remain aligned between REST and MCP equivalents, especially routes that refuse before reading the body. Check status-code changes against callers that distinguish 401, 403, 409, 413, 422, 429, 503, and 202. For `/healthz`, review memoisation, single-flight computation, and `healthStatus` together. For streams, waits, and shutdown, verify slot release, abort handling, and socket destruction. In `packages/mcp-server/src/service/adapters.ts`, check hosted-endpoint gating for both bus and presence and that connect failures do not become unhandled rejections.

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
