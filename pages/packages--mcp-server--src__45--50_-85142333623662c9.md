<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/50)","sourcesHash":"cd1d9ce0a1ad185fc2162188eeed8edd7bccbf465784c2d26e90bb0e283d76bb","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (45/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the HTTP transport for the substrate service, plus its event-bus/presence adapters and the advisory capability router for work-order claims.

## Interface

- `packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which builds a `node:http` server whose single handler dispatches every route; no caller of it is shown in the given source. Also exported: `refusalShape(body)`, `AnonymousCallerLog` (hourly stderr aggregation with `record`/`recordKey`/`tick`/`flush`/`start`/`stop`), `publicEdgeNeedsBearer(edgeHeader, method, pathname, surface)`, `healthStatus(health, ledgerConfigured)`, `memoryWriter(surface, _bodyWriter)`, `memoryWriteStatus(result)`, and the `HttpServerOptions` type.
- Routes dispatched inside `createHttpServer`: `POST /mcp`, `/brief`, `/events`, `/events/query`, `/memory`, `/memory/recall`, `/handoff`, `/drift`, `/verify`, `/evidence`, `/docs/search`, `/docs/ingest`, `/docs/merge-trigger`, `/docs/feedback`, `/docs/lightrag/query`, `/corpus/*`, `/cross-repo/*`, `/skills/propose`, `/skills/approve`, `/steering/*`, `/worktrees/*`, `/session/context`, `/insights`, `/superset/alert`, `/superset/view`; `GET /events/stream`, `/events/dead-letters`, `/handoffs`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, `/rag/state`, `/.well-known/agent-card.json`. Handlers call methods on the injected `Substrate` object and the internal `auditedRest` helper.
- `packages/mcp-server/src/service/adapters.ts` exports `busClient(url, connectTimeoutMs)`, `productionEventBus(config)`, `withholdCloudError(breaker, endpointClass)`, `hostedCacheEndpoint(config)`, and `productionPresence(config)`.
- `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter`, constructed from a `settings` getter, with `route(input)`, `claimCheck(surface, evidence)`, and `countUngatedClaim()`.

## Contracts

- In `server.ts`, malformed Host or request target is 400, a Host naming neither loopback on the bound port nor the configured public origin is 421, and a disallowed Origin is 403. Unmapped or missing bearers, and anonymous access through the public edge, are 401 except `GET /healthz`; `GET /livez` is answered before the bearer check only for a local, non-proxied peer.
- Most service routes pass `auditedRest` under the same tool name as their MCP equivalent; a non-null audit denial answers 503 and the handler does not run. Admission runs after authentication and before handlers, and a refusal is answered via `sendBudgetRefusal`. JSON-body POST routes answer 415 to other media types.
- Surface attribution is taken from the token, not the body: `surfaceClaimRefusal`, `attributedSurface`, and `memoryWriter` (which returns the token surface or `"unknown"`, ignoring the body writer) enforce this on `/brief`, `/events`, `/handoff`, and `/memory`. Operator-only routes (`/skills/approve`, `/docs/ingest`, `/cross-repo/compensate`, dead-letter list/replay) answer 401 without a surface and 403 without operator status, before reading or auditing the body.
- `healthStatus` returns 503 when a ledger is configured but events are not writable, else 200 if index or ledger is up, else 503. `memoryWriteStatus` maps accepted+verified to 200, accepted-unverified to 202, conflict to 409, quarantined to 422, and other refusals to 503 when the reason starts with `store.` and 403 otherwise. Body-size failures surface as 413 via `BodyTooLargeError`; `ZodError` and JSON syntax errors are 400; unhandled errors are 500 with a generated correlation id. Event appends answer 202 when stored and 503 when not.
- In `capability-router.ts`, mode `off` makes `route` answer 503 and `claimCheck` a no-op; malformed `requires` is 400 from `route`, and in `claimCheck` is a refusal under `enforce` but only an advisory plus an `ungated` marker under `advisory`. A claimant missing required capabilities is refused under `enforce` and proceeds with an advisory under `advisory`.
- In `adapters.ts`, `busClient` creates a Bun `RedisClient` with `autoReconnect: false`, `maxRetries: 0`, and `enableOfflineQueue: false`, awaiting one connect promise before publishing or subscribing. `productionEventBus` returns a bus disabled when the endpoint is hosted; `productionPresence` returns `null` when the Dragonfly URL is unset, refused, or hosted. `withholdCloudError` replaces a breaker's `lastError` only for `cloud-tls` endpoints.

## Connections

- `server.ts` depends on `./config.ts` for bearer-to-surface mapping and operator checks, `./fabric-auth.ts` for the second credential system, `./admission.ts` for budgets and long-poll slots, `./http-io.ts` for body reading and audit, `./mcp-http.ts` for `/mcp`, `./observe.ts` for spans and evidence, `./events-stream.ts` for SSE, `./watchdog.ts` for `/livez`, and `@​substrate/observability` for SLO and forecast evaluation. It calls the injected `Substrate` service for all domain work.
- `adapters.ts` depends on `bun`'s `RedisClient`, `../event-bus.ts`, and the Dragonfly presence store under `../planning/`.
- `capability-router.ts` depends only on `../capability-routing.ts` (`requirementsOf`, `routeFor`, `claimVerdict`) and the `SubstrateConfig` type.

## Review notes

- Check that any new route is added to `JSON_BODY_ROUTES`, the fabric operation map, the admission route classes, and the audit-name mapping consistently, and that new exemptions from bearer or audit checks are not reachable by agent actions.
- Check attribution changes against the body-surface refusal paths, so a body field cannot reintroduce naming another surface.
- Check status-code mappings and the 401/403 ordering relative to body reads on operator-only routes, and that body-size caps scale with the payload limits they guard.
- Check `server.close` still stops both loggers, the lag monitor, and the lease sweeper, and closes steering waiters; check the `/healthz` memo and single-flight logic still derive status from the cached body.
- Check `CapabilityRouter` counting: refusals are counted by surface only under `enforce`, and `countUngatedClaim` is called only after a claim is actually taken.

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
