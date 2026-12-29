<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/50)","sourcesHash":"bdcf502860c3503acae1a67d316774f4d2e364f41bb9048724541e949cd6a6be","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (45/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase exposes the substrate service over HTTP alongside its MCP transport, and provides event-bus/presence adapters and advisory capability routing for work-order claims.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/server.ts`: `createHttpServer(substrate, config, observability, options?)` builds a `node:http` server (with an overridden `close`) whose internal `handleRequest` dispatches routes including `POST /mcp`, `/brief`, `/events`, `/events/query`, `/memory`, `/memory/recall`, `/handoff`, `/drift`, `/verify`, `/evidence`, `/docs/*`, `/corpus/*`, `/cross-repo/*`, `/skills/*`, `/steering/*`, `/worktrees/*`, `/session/context`, `/insights*`, `/superset/*`, `GET /events/stream`, `/events/dead-letters`, `GET /healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, and `GET /.well-known/agent-card.json`; unmatched routes get 404.
- Same file, exported helpers used by `handleRequest`: `refusalShape(body)` (bounds surface/kind logging for `POST /events`), `AnonymousCallerLog` (hourly stderr aggregation, instantiated twice in `createHttpServer`), `HttpServerOptions`, `publicEdgeNeedsBearer(...)`, `healthStatus(health, ledgerConfigured)`, `memoryWriter(surface, _bodyWriter)`, and `memoryWriteStatus(result)`. No external caller of these is shown.
- `packages/mcp-server/src/service/adapters.ts`: `busClient(url, connectTimeoutMs)`, `productionEventBus(config)`, `withholdCloudError(breaker, endpointClass)`, `hostedCacheEndpoint(config)`, and `productionPresence(config)`. No caller is shown in the given source.
- `packages/mcp-server/src/service/capability-router.ts`: `CapabilityRouter` with `route({requires})`, `claimCheck(surface, evidence)`, and `countUngatedClaim()`. No caller is shown.

## Contracts (invariants and failure behaviour the code enforces)

- In `packages/mcp-server/src/server.ts`, request order is: malformed Host/target → 400, disallowed Host → 421, disallowed Origin → 403, fabric resolution (refusal → 401; fail-closed audit append failure → 503), bearer checks → 401 (except open `GET /healthz` and the Superset webhook), guest refusal → 403, identity throttle/revocation, JSON media-type check → 415 for listed `JSON_BODY_ROUTES`, repo-scope undeclared-route refusal, then admission-budget refusal, then the handler. `GET /livez` is answered before the bearer check only for a non-guest, local, non-proxied peer.
- `auditedRest` returns false and answers 503 when `auditRest` denies; handlers do not run. Several routes additionally refuse a null surface with 401 and non-operators with 403 before reading the body (e.g. `/skills/approve`, `/cross-repo/compensate`, `/events/dead-letters`, `/docs/ingest`).
- `memoryWriter` discards the body writer and returns `surface ?? "unknown"`. `memoryWriteStatus` maps accepted+verified → 200, accepted-unverified → 202, conflict → 409, quarantined → 422, `store.*` reasons → 503, otherwise 403. `healthStatus` returns 503 when a ledger is configured but not writable, else 200 if index or greptime is up, else 503.
- `AnonymousCallerLog.recordKey` folds excess distinct keys past `MAX_LOG_KEYS` into `"[redacted]"`; `flush` sorts and emits one stderr line.
- The top-level catch maps `LiveSessionBoundaryError`, `SteeringReadUnavailableError` → 503, `ZodError` → 400, `BodyTooLargeError` → 413, `InvalidEventError`/`InvalidHandoffError` → 400, `SyntaxError` → 400, and anything else → 500 with a generated correlation id written to stderr.
- In `packages/mcp-server/src/service/capability-router.ts`: mode `off` → `route` returns 503 and `claimCheck` returns `{}`; malformed `requires` → 400 from `route`, and from `claimCheck` a refusal under `enforce` (counted per surface) or an `ungated` advisory under `advisory`; missing capabilities → advisory under `advisory`, counted refusal under `enforce`.

## Connections (what it depends on)

- `packages/mcp-server/src/server.ts` depends on `node:http`, `node:crypto`, `zod`, `@​substrate/observability`, `@​substrate/corpus`, and many sibling modules including `./config.ts`, `./service.ts` (`Substrate`), `./admission.ts`, `./http-io.ts`, `./mcp-http.ts`, `./observe.ts`, `./fabric-auth.ts`, `./events-stream.ts`, `./watchdog.ts`, and `./planning/steering-*.ts`.
- `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `../event-bus.ts`, `../planning/presence-client.ts`, and `../planning/presence-dragonfly.ts`.
- `packages/mcp-server/src/service/capability-router.ts` depends only on `../capability-routing.ts`, `../config.ts`, and `../types.ts`.

## Review notes (what to check when it changes)

- Check gate ordering per route: several routes intentionally check surface/operator before body parsing or audit, while others audit first; altering that order changes observable status codes.
- Check that REST audit tool names passed to `auditedRest` still match the corresponding service action names, and that new routes are added to `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`, and `ANONYMOUS_ROUTES` only where intended.
- Check surface attribution: token surface wins over body-supplied surface on `/brief`, `/events`, `/handoff`, and the agent card; `memoryWriter` must keep ignoring the body writer.
- Check `server.close`: it stops both logs, the lag monitor and the lease sweeper, closes steering waiters, and flushes logs again in the close callback.
- In `packages/mcp-server/src/service/adapters.ts`, check that hosted (`cloud-tls`) Dragonfly still disables the bus and presence, and that `withholdCloudError` only rewrites `lastError` for `cloud-tls`.
- In `packages/mcp-server/src/service/capability-router.ts`, check that refusal counting and `countUngatedClaim` stay aligned with when a claim is actually refused or taken.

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
- `packages/mcp-server/src/service/capability-router.ts`
