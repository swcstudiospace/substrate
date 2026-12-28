<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/50)","sourcesHash":"dd49a8d75880830948c22c725ed626a2cdd9db625b6f7bb880d426d07446b263","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (45/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the HTTP transport for `packages/mcp-server/src`, together with production adapters for its event bus and presence store and an advisory capability router for work-order claims.

## Interface (exported names and what calls them)

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options)`, which builds a Node `http` server whose single request handler dispatches every route in that file, and `AnonymousCallerLog`, `refusalShape`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, `memoryWriteStatus` and the `HttpServerOptions` type. Internally, `handleRequest` routes `POST /mcp` to `handleMcp`, and implements the REST routes itself: `/brief`, `/events`, `/events/query`, `/events/stream`, `/events/dead-letters` and its replay, `/memory`, `/memory/recall`, `/context/append`, `/handoff`, `/handoffs`, `/drift`, `/verify`, `/evidence`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, `/.well-known/agent-card.json`, `/superset/alert`, `/superset/view`, `/docs/*`, `/corpus/*`, `/cross-repo/*`, `/skills/*`, `/steering/*`, `/session/context`, `/worktrees/*`, `/insights`, `/repo-scope/status` and `/rag/state`, answering `404` for anything unmatched. `refusalShape`, `healthStatus`, `memoryWriter` and `memoryWriteStatus` are called only by this handler within the shown source; no external caller is shown for any export.

`packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint` and `productionPresence`. `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter` with `route`, `claimCheck` and `countUngatedClaim`; their callers are not shown.

## Contracts (invariants and failure behaviour the code enforces)

In `packages/mcp-server/src/server.ts`, a missing or malformed `Host` is answered `400`, a `Host` matching neither the bound loopback port nor the configured public origin `421`, and a disallowed `Origin` `403`. `/livez` is answered before the bearer check only for a local, unproxied peer. Other requests get `401` for an unmapped bearer, for a public-edge request without a surface except `GET /healthz`, or for no surface when anonymous access is off. Guests are then refused via `guestRouteRefusal`, `POST` routes listed in `JSON_BODY_ROUTES` get `415` for a non-JSON content type, undeclared routes under enforced repo scope are refused, and a refusal verdict from `Admission.admit` stops the request before its handler. `auditedRest` sends `503` and blocks the handler whenever `auditRest` returns a denial. `healthStatus` returns `503` when a ledger is configured but not writable, otherwise `200` only if the index or ledger reports healthy. `memoryWriter` ignores the body writer and returns the token surface or `"unknown"`; `memoryWriteStatus` maps accepted-and-verified to `200`, accepted-unverified to `202`, conflict to `409`, quarantined to `422`, and other outcomes to `503` when the reason starts with `store.`, else `403`. `POST /events` answers `202` when stored and `503` when not.

In `packages/mcp-server/src/service/adapters.ts`, `busClient` creates a `RedisClient` with no retries and no offline queue, and `hostedCacheEndpoint` (a `cloud-tls` Dragonfly class) disables both the production event bus and `productionPresence`. `withholdCloudError` replaces a breaker's `lastError` only for `cloud-tls` endpoints. In `packages/mcp-server/src/service/capability-router.ts`, `route` returns `503` when the mode is `off` and `400` for malformed `requires`; `claimCheck` refuses malformed `requires` and capability mismatches only in `enforce` mode, returning an advisory plus `ungated` marker for malformed `requires` in `advisory` mode.

## Connections (what it depends on)

`packages/mcp-server/src/server.ts` depends on the injected `Substrate` service, `SubstrateConfig` and `Observability`, and on modules for admission, audit and span handling (`admission.ts`, `http-io.ts`, `observe.ts`, `mcp-http.ts`), fabric and legacy token resolution (`fabric-auth.ts`, `config.ts`), and per-domain helpers for steering, skills, docs ingest, corpus, worktrees, insights and the event stream. It calls many `substrate.*` methods, `substrate.cacheScript` for admission, `substrate.greptime` for the stream and metrics history, and `observability.audit`, `observability.instruments` and `observability.snapshot`. `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `createEventBus` in `event-bus.ts` and `DragonflyPresenceStore`. `packages/mcp-server/src/service/capability-router.ts` depends on `claimVerdict`, `requirementsOf` and `routeFor` in `capability-routing.ts` and reads its settings through the injected `settings` callback.

## Review notes (what to check when it changes)

Check the gate ordering in `handleRequest` — Host and Origin, fabric resolution, bearer, guest, content type, repo scope, admission, then per-route audit — since moving a check changes which status a refused caller sees. Any new `POST` route needs an entry in `JSON_BODY_ROUTES`, `REST_FABRIC_OPS` or its sentinel refusal, `ANONYMOUS_ROUTES`, and an audit call under the same tool name as its MCP equivalent, or it silently diverges. Verify audit arguments stay bounded (counts and truncated members via `listLength` and `stringMember`, never bodies). Confirm `server.close` still stops both hourly logs, the lag monitor and the lease sweeper and closes steering waiters, and that new routes that hold connections register their release on `close` as `/events/stream` and `/steering/wait` do. For `packages/mcp-server/src/service/adapters.ts`, re-check that hosted endpoints stay excluded from bus and presence, and for `packages/mcp-server/src/service/capability-router.ts` re-check the refusal counting and stderr line added on the enforce paths.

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
