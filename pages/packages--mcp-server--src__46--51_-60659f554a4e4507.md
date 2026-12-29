<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/51)","sourcesHash":"d343af29d80cd9e7ac5b1a439f138fb5e8e7f9be82bfe4c54d481260e80d8ac8","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts"]} -->
# packages/mcp-server/src (46/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase serves `packages/mcp-server/src/server.ts` as the HTTP transport for the substrate service and `packages/mcp-server/src/service/adapters.ts` as its production wiring for the event bus and presence store.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which returns a Node `http.Server` with an overridden `close`, plus `refusalShape`, `AnonymousCallerLog`, `HttpServerOptions`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, and `memoryWriteStatus`. The server dispatches `POST /mcp`, `/brief`, `/events`, `/events/query`, `/memory`, `/memory/recall`, `/handoff`, `/drift`, `/verify`, `/evidence`, `/docs/search`, `/docs/ingest`, `/docs/merge-trigger`, `/docs/feedback`, `/corpus/*`, `/cross-repo/*`, `/skills/propose`, `/skills/approve`, `/steering/*`, `/worktrees/*`, `/context/append`, `/presence/publish`, `/nudges`, `/superset/alert`, and `GET /healthz`, `/livez`, `/metrics`, `/slo`, `/slo/history`, `/events/stream`, `/events/dead-letters`, `/handoffs`, `/skills`, `/superset/view`, `/insights`, `/repo-scope/status`, `/.well-known/agent-card.json`, and others, falling through to `404`. `packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`, called only as construction helpers shown in that file.

## Contracts

`createHttpServer` answers `400` for a missing or malformed `Host`/request target, `421` when `hostAllowed` rejects the host, and `403` when `originAllowed` rejects an `Origin`. [redacted] runs through `surfaceForToken` and `resolveFabricAuth`; a refused fabric result, an unmapped bearer, a public-edge request without a surface, or a missing surface when anonymous access is off yields `401`, with `GET /healthz` and a local-peer `GET /livez` handled earlier. Guest surfaces, identity throttling/revocation, `415` for non-JSON bodies on `JSON_BODY_ROUTES`, repo-scope declaration checks, and `Admission.admit` all run before route handlers. `auditedRest` returns `503` with the denial when `auditRest` refuses. Several routes refuse anonymous (`401`) or non-operator (`403`) callers before reading the body, including `/skills/approve`, `/docs/ingest`, `/cross-repo/compensate`, and `/events/dead-letters`. `healthStatus` returns `503` when a configured ledger is not writable or neither index nor greptime is healthy. `memoryWriter` ignores its body argument and returns `surface ?? "unknown"`; `memoryWriteStatus` maps accepted/verified to `200`, accepted/unverified to `202`, conflict to `409`, quarantined to `422`, `store.` refusals to `503`, and other refusals to `403`. Handlers map `ZodError` and `SyntaxError` to `400`, `BodyTooLargeError` to `413`, and unhandled errors to `500` with a generated correlation id. The overridden `close` stops timers, aborts streams, closes steering waiters, and destroys in-flight sockets after `closeGraceMs`.

## Connections

`packages/mcp-server/src/server.ts` depends on `Substrate` and `Observability` for all service and audit work, on `config.ts` and `fabric-auth.ts` for surface/operator/fabric resolution, on `admission.ts`, `http-io.ts`, `observe.ts`, and `mcp-http.ts` for admission, body/IO, tracing, and MCP handling, and on many route-specific modules for steering, skills, corpus, docs, worktrees, insights, and Superset. `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `createEventBus` from `event-bus.ts`, and `DragonflyPresenceStore` via `presence-client.ts`/`presence-dragonfly.ts`, keyed off `SubstrateConfig` fields such as `dragonflyUrl`, `eventBus`, and `dbEndpoints`.

## Review notes

Check the ordering in `handleRequest` when changing any gate: host/origin validation, fabric and bearer resolution, guest and identity checks, content-type, repo-scope, admission, then audit inside each route. Verify operator and anonymous refusals still occur before body reads where the code does so, that new `POST` routes are added to `JSON_BODY_ROUTES` and `REST_FABRIC_OPS` if they need them, that audit bodies carry counts or bounded fields rather than payloads, and that new routes update `ANONYMOUS_ROUTES` only if anonymous logging should name them. In `packages/mcp-server/src/service/adapters.ts`, check that `hostedCacheEndpoint` still gates bus and presence creation and that `busClient` still awaits the initial connect before publishing or subscribing.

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
