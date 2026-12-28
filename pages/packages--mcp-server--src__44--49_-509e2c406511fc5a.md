<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/49)","sourcesHash":"7fcd29c5d9c6ceb5b5eb6caa59ff6a4db5ac42f609a3ca941582a30675726f11","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/server.ts"]} -->
# packages/mcp-server/src (44/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the HTTP server in `packages/mcp-server/src/server.ts`, exposing MCP, REST, monitoring, and streaming routes over the shared service layer.

## Interface

Exported names in the portion shown:

- `createHttpServer(substrate, config, observability, options?)` — constructs the `node:http` server and its request handler; `HttpServerOptions` injects clock, anonymous/refusal log sinks, lease-reap interval, and `/events/stream` timing/backlog.
- `AnonymousCallerLog` — hourly, bounded aggregation of anonymous route/surface counts to stderr; `start()`, `stop()`, `record()`, `recordKey()`, `tick()`, `flush()`.
- `refusalShape(body)`, `stderrCause(cause)`, `streamRefusal(surface, remoteAddress)`, `publicEdgeNeedsBearer(...)`, `isLoopbackRemote(...)`, `healthStatus(health, ledgerConfigured)`, `memoryWriter(surface, _bodyWriter)`, `memoryWriteStatus(result)` — pure helpers used by route handlers.
- Constants `PUBLIC_EDGE_HEADER`, `STREAM_POLL_MS` (500), `STREAM_IDLE_MS` (5 min), `STREAM_BATCH` (200), `STREAM_MAX_BACKLOG_BYTES` (1,000,000), and `BodyTooLargeError`.

Routes actually dispatched in this portion: `GET /healthz`, `GET /metrics`, `GET /slo`, `GET /slo/history`, `GET /livez`, `POST /superset/alert`, `GET /superset/view`, `GET /.well-known/agent-card.json`, `POST /evidence`, `POST /brief`, and `POST /events` (handler truncated mid-check).

## Contracts

- Host validation runs first: missing/malformed `Host` or request target → 400; non-loopback-on-bound-port and non-public-origin host → 421; disallowed `Origin` → 403.
- `GET /livez` is answered before bearer checks only for a local peer and non-guest surface, from `LoopLagMonitor`/`livezBody` alone.
- [redacted] combines legacy tokens (`surfaceForToken`, `unmappedBearer`) with `resolveFabricAuth`; fabric audit appends may return 503 before dispatch, and `fabric.refuse` → 401. Unmapped bearer, public-edge-without-bearer, or no surface when `allowAnonymous` is false → 401, except open `GET /healthz`. Superset webhook callers bypass this via `isSupersetWebhook`.
- Guest surfaces are refused by `guestRouteRefusal` for all routes except its allowed set.
- `POST` routes listed in `JSON_BODY_ROUTES` require `application/json` → otherwise 415, after bearer and before admission.
- When `config.repoScope.enforced`, routes with no `restDeclaration` are refused via `substrate.refuseUndeclared` before handling.
- Admission (`routeClass`/`Admission.admit`) runs after authentication and before handlers; refusals use `sendBudgetRefusal` (429 or 503 with `Retry-After`).
- `auditedRest`/`auditRest` gate REST routes through `auditToolCalls`; denial → 503. On unexpected audit throw, fail-closed tools are denied and fail-open tools proceed, with `recordAudit` matching the decision taken.
- Body caps: default 1,000,000 bytes, 6,000,000 for docs/`/mcp`, 4,096 for reconcile, and a computed cap for `/corpus/neardup`; overflow throws `BodyTooLargeError`. Headers/request timeouts are 30s/120s.
- `healthStatus` returns 503 when a configured ledger is not writable, else 200 only if index or Greptime is healthy. `memoryWriteStatus` maps accepted+verified→200, accepted-unverified→202, conflict→409, quarantined→422, `store.*`→503, other refusals→403. `memoryWriter` ignores the body writer and returns the token surface or `"unknown"`.
- `streamRefusal` returns 401 for no surface, then 403 for non-loopback.
- Anonymous and refused-event logs carry only bounded route/surface/kind/reason keys (`boundClaim`, `refusalShape`); `AnonymousCallerLog.recordKey` collapses excess keys. `stderrCause` redacts, strips control/line-separator characters, and truncates to 200 chars.
- `/healthz` responses are memoised/single-flighted for `healthzCacheMs`; `/metrics`, `/slo`, and `/slo/history` are computed per request.

## Connections

Depends on `Substrate` and `LIVE_BRIEF_INPUT` from `packages/mcp-server/src/service.ts`, `SubstrateConfig` and token/operator helpers from `packages/mcp-server/src/config.ts`, fabric auth from `packages/mcp-server/src/fabric-auth.ts`, admission from `packages/mcp-server/src/admission.ts`, observability/audit plumbing from `packages/mcp-server/src/observe.ts` and `@​substrate/observability`, MCP construction from `packages/mcp-server/src/mcp.ts`, plus route-specific modules for brief, events, skills, steering, worktrees, insights, Superset, watchdog, and metrics history. Transports use `@​modelcontextprotocol/sdk` streamable HTTP types.

## Review notes

- Preserve check ordering: Host/Origin → fabric → livez → bearer/public-edge → guest → content-type → repo-scope → admission → audit → handler. Moving audit or admission changes what is recorded and metered.
- Keep the audit-exempt set limited to `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez` as implemented; any new route needs an `auditedRest` tool name or an explicit exemption.
- Verify new routes are added to `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`, `ANONYMOUS_ROUTES`, and `routeClass` handling consistently, or they will diverge across auth, fabric, and admission.
- Check body-size limits per route and that `BodyTooLargeError` surfaces as 413 only where the handler catches it.
- Confirm anonymous/refusal logging stays payload-free and bounded, and that `/livez`/watchdog probes are not counted as anonymous callers.
- Test health memoisation, single-flight, and that per-request fields (`correlationId`, `errorBurn`) are never memoised.

Only part 1 of `packages/mcp-server/src/server.ts` was provided; the remainder of the `/events` handler and later routes are not described here.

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
