<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/50)","sourcesHash":"ebe1e1400ee131810bf4fa2a03d1883c275e294c1834d57733199b37613561bd","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (45/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the HTTP transport for substrate-mcp and two supporting service helpers for infrastructure adapters and capability-based work claiming.

## Interface

- `packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options)`, which builds a `node:http` server dispatching MCP and REST routes including `/mcp`, `/brief`, `/events`, `/events/query`, `/events/stream`, `/memory`, `/memory/recall`, `/handoff`, `/handoffs`, `/drift`, `/verify`, `/evidence`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, `/docs/*`, `/corpus/*`, `/skills/*`, `/steering/*`, `/worktrees/*`, `/cross-repo/*`, `/insights`, and `/.well-known/agent-card.json`. It also exports `AnonymousCallerLog`, `refusalShape`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, `memoryWriteStatus`, and the `HttpServerOptions` type. Internally, `createHttpServer` calls `healthStatus` for `GET /healthz`, `memoryWriter` and `memoryWriteStatus` for `POST /memory`, `refusalShape` for refused `POST /events`, and instantiates `AnonymousCallerLog` for anonymous-caller and refused-event logging.
- `packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`. No call sites for these are shown in the given source outside that file.
- `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter`, constructed from a settings getter, with `route(input)`, `claimCheck(surface, evidence)`, and `countUngatedClaim()`.

## Contracts

- In `packages/mcp-server/src/server.ts`, malformed Host or request target returns 400, a disallowed Host returns 421, and a disallowed Origin returns 403 before routing. [redacted] fabric authentication refusal, guest-surface refusal, JSON content-type enforcement (415), repo-scope declaration checks, and admission checks run in that order before most handlers.
- `auditedRest` returns false and answers 503 when the audit append is refused; routes using it do not proceed to their handler in that case.
- Operator- or surface-gated routes in the shown handlers check `surface === null` and, where applicable, `caller.isOperator` before reading the body, returning 401 or 403 respectively. Examples include `/skills/approve`, `/cross-repo/compensate`, `/events/dead-letters`, and `/docs/ingest`.
- `healthStatus` returns 503 when a ledger is configured and `eventsWritable` is false, otherwise 200 if `index` or `greptime` is true, else 503. `memoryWriteStatus` maps `accepted` plus verified persistence to 200, unverified acceptance to 202, `conflict` to 409, `quarantined` to 422, store-prefixed reasons to 503, and other outcomes to 403. `memoryWriter` ignores its second argument and returns the token surface or `"unknown"`.
- `GET /livez` is answered before the bearer check only for a local, non-proxied, non-guest peer and reads only the loop-lag monitor. The overridden `server.close` stops the loggers, lag monitor, and lease sweeper, closes steering waiters, and flushes the logs on close.
- In `packages/mcp-server/src/service/adapters.ts`, `busClient` creates a Bun `RedisClient` with offline queue disabled, no auto-reconnect, and no retries; publish and subscribe await the initial connect. `productionEventBus` disables the bus when the cache endpoint is hosted, and `productionPresence` returns null when the Dragonfly URL is missing, refused, or hosted.
- In `packages/mcp-server/src/service/capability-router.ts`, `route` returns 503 when mode is `off` and 400 for malformed `requires`. `claimCheck` returns no refusal when mode is `off` or requirements are empty; under `enforce`, malformed requirements and missing capabilities produce a refusal and increment a per-surface counter, while under `advisory` malformed requirements produce an `ungated` advisory.

## Connections

- `packages/mcp-server/src/server.ts` depends on the `Substrate` service and `SubstrateConfig`, observability helpers and audit (`observe.ts`, `@​substrate/observability`), admission (`admission.ts`), HTTP helpers (`http-io.ts`), MCP handling (`mcp-http.ts`, `mcp.ts`), event streaming (`events-stream.ts`), and numerous route-specific modules for steering, skills, corpus, docs, worktrees, cross-repo, insights, and Superset.
- `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `createEventBus` from `event-bus.ts`, and the Dragonfly presence backend and store from `planning/presence-client.ts` and `planning/presence-dragonfly.ts`.
- `packages/mcp-server/src/service/capability-router.ts` depends on `claimVerdict`, `requirementsOf`, and `routeFor` from `capability-routing.ts` and on `SubstrateConfig` and `Surface` types.

## Review notes

- Check ordering when touching `packages/mcp-server/src/server.ts`: bearer, fabric, guest, content-type, repo-scope, and admission gates precede handlers, and several routes intentionally check surface/operator before reading the body or auditing.
- Verify any new route is added to the relevant gate tables shown in the file, such as `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`, `ANONYMOUS_ROUTES`, and the audit call with the matching tool name, and that refusal status codes match neighbouring routes.
- Confirm bounded logging and audit fields remain bounded: `refusalShape`, `listLength`, `stringMember`, and `AnonymousCallerLog.recordKey` truncate or bucket values rather than logging raw payloads.
- When changing `packages/mcp-server/src/service/adapters.ts`, recheck the hosted-endpoint exclusions in `hostedCacheEndpoint`, `productionEventBus`, and `productionPresence`, and the connect-before-command behaviour in `busClient`.
- When changing `packages/mcp-server/src/service/capability-router.ts`, recheck the off/advisory/enforce branches separately, including counter updates and the malformed-`requires` paths.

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
