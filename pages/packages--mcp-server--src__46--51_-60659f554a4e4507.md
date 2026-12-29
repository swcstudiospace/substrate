<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/51)","sourcesHash":"51bf0e6ef87a40bd3ec3e01b76adf95a3af91b8c4d140bcd7b70ef2e75164379","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (46/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase exposes the substrate service over HTTP and MCP, adapts external stores for the event bus and presence, and checks work-order claims against declared surface capabilities.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options?)`, which builds a `node:http` server and returns it with a wrapped `close`; no external caller is shown. It also exports `AnonymousCallerLog` (bounded hourly counting and flushing of anonymous or refused-event keys), helpers `refusalShape`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, and `memoryWriteStatus`, the `HttpServerOptions` type for timing, logging, lease, stream, and ingest-directory overrides, and routes including `/mcp`, `/brief`, `/events`, `/events/query`, `/events/stream`, `/memory`, `/handoff`, `/skills/propose`, `/skills/approve`, `/skills`, `/verify`, `/evidence`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, and `/livez`. `packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`. `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter`, constructed from a settings getter, with `route`, `claimCheck`, and `countUngatedClaim`.

## Contracts

In `packages/mcp-server/src/server.ts`, a malformed Host or target is answered `400`, a disallowed Host `421`, and a disallowed Origin `403`; missing or unmapped bearers are generally `401`, with `GET /healthz` open and local-peer `GET /livez` answered before the bearer check. `auditedRest` converts an audit denial into `503` and prevents the handler from proceeding, while admission refusals are returned after bearer resolution and before handlers. `healthStatus` returns `503` when a configured ledger is not writable, otherwise `200` only if the index or Greptime health is true. `memoryWriter` ignores a body-supplied writer and returns the token surface or `"unknown"`; `memoryWriteStatus` maps accepted verified writes to `200`, unverified to `202`, conflict to `409`, quarantine to `422`, store failures to `503`, and other refusals to `403`. Several routes additionally refuse anonymous or non-operator callers before reading or auditing the body, validate JSON shape and body-size limits, and return `404` for unmatched routes. In `packages/mcp-server/src/service/capability-router.ts`, `off` mode makes `route` return `503` and `claimCheck` return no gating; malformed requirements give `400` in `route`, are refused in enforce mode, and proceed ungated with an advisory in advisory mode. In `packages/mcp-server/src/service/adapters.ts`, hosted cache endpoints disable the event bus and presence, and `withholdCloudError` replaces a cloud breaker error text with a fixed withheld string.

## Connections

`packages/mcp-server/src/server.ts` depends on `./config.ts` for bearer, operator, anonymous, and admission settings, `./observe.ts` and `./http-io.ts` for spans, audit, body reading, and responses, `./mcp-http.ts` for `/mcp`, `./admission.ts` for route budgets and long-poll slots, `./fabric-auth.ts` for fabric credential resolution, and the `Substrate` service for briefs, events, memory, documents, corpus, skills, steering, worktrees, and health data. `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, `../event-bus.ts`, and Dragonfly presence classes. `packages/mcp-server/src/service/capability-router.ts` depends on `../capability-routing.ts` for requirement parsing, routing, and claim verdicts.

## Review notes

When changing `packages/mcp-server/src/server.ts`, check the ordering of Host and Origin validation, fabric refusal, bearer checks, guest and identity throttling, JSON media-type checks, repo-scope declaration, admission, audit, and handler dispatch; verify that token surfaces are not overridden by body-supplied surfaces or writers and that operator-only routes refuse before body parsing. Recheck status mapping for audit failure, ledger failure, stream capacity, body-too-large, invalid JSON, and validation errors, plus `close` behaviour for timers, streams, waiters, and in-flight sockets. When changing `packages/mcp-server/src/service/adapters.ts`, verify hosted-endpoint exclusion and error withholding. When changing `packages/mcp-server/src/service/capability-router.ts`, verify off, advisory, and enforce handling for valid, empty, malformed, and missing capability requirements.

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
