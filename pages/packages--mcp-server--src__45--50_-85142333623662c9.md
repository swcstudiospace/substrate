<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/50)","sourcesHash":"80815d959f4d7cb7718abd8a199a5cfc9c19bb27278c632306d6059c88c7b8ea","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/service/adapters.ts","packages/mcp-server/src/service/capability-router.ts"]} -->
# packages/mcp-server/src (45/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the HTTP transport for the substrate service and two supporting service components for infrastructure wiring and capability-based work-order gating.

## Interface

`packages/mcp-server/src/server.ts` exports `createHttpServer(substrate, config, observability, options)`, which returns a Node HTTP server, plus `refusalShape`, `AnonymousCallerLog`, `HttpServerOptions`, `publicEdgeNeedsBearer`, `healthStatus`, `memoryWriter`, and `memoryWriteStatus`. `createHttpServer` dispatches MCP over `POST /mcp` and REST routes including `/brief`, `/events`, `/events/query`, `/events/stream`, `/memory`, `/memory/recall`, `/handoff`, `/handoffs`, `/drift`, `/verify`, `/evidence`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/livez`, `/docs/*`, `/corpus/*`, `/skills/*`, `/steering/*`, `/worktrees/*`, `/cross-repo/*`, `/insights`, `/superset/*`, and `/.well-known/agent-card.json`; unmatched routes return 404. `packages/mcp-server/src/service/adapters.ts` exports `busClient`, `productionEventBus`, `withholdCloudError`, `hostedCacheEndpoint`, and `productionPresence`; no caller of these is shown in the given source. `packages/mcp-server/src/service/capability-router.ts` exports `CapabilityRouter` with `route`, `claimCheck`, and `countUngatedClaim`; no caller is shown in the given source.

## Contracts

In `packages/mcp-server/src/server.ts`, malformed Host or request target returns 400, disallowed Host returns 421, and disallowed Origin returns 403. Except for specified exemptions, missing or unmapped bearers return 401, guest surfaces can return 403, JSON POST routes return 415 for non-JSON bodies, and admission refusals are returned before handlers run. Many routes check surface or operator status before reading the body or auditing; `auditedRest` returns 503 and stops the handler when `auditRest` denies. `healthStatus` returns 503 when a configured ledger is not writable or when neither index nor ledger is healthy. `memoryWriter` ignores the body writer and returns the token surface or `"unknown"`; `memoryWriteStatus` maps accepted verified writes to 200, unverified to 202, conflict to 409, quarantine to 422, store failures to 503, and other refusals to 403. `AnonymousCallerLog` caps distinct keys, folding excess keys to `"[redacted]"`, and flushes sorted counts hourly or on stop. In `packages/mcp-server/src/service/adapters.ts`, `busClient` disables offline queue, retries, and auto-reconnect; hosted cache endpoints disable the event bus and presence store. In `packages/mcp-server/src/service/capability-router.ts`, disabled routing returns 503, malformed requirements return 400 in `route`, and `claimCheck` refuses malformed or unsatisfied requirements in enforce mode while only advising in advisory mode.

## Connections

`packages/mcp-server/src/server.ts` depends on the `Substrate` service, configuration and surface resolution, observability and audit helpers, admission control, event streaming, HTTP I/O helpers, MCP HTTP handling, fabric authentication, steering, skills, worktree, docs, corpus, and insights modules. `packages/mcp-server/src/service/adapters.ts` depends on Bun's `RedisClient`, the event-bus module, Dragonfly presence, endpoint classification, and configuration. `packages/mcp-server/src/service/capability-router.ts` depends on `capability-routing.ts` helpers and configuration-provided registry settings.

## Review notes

When changing `packages/mcp-server/src/server.ts`, check that new routes are consistently covered by Host and Origin checks, bearer and public-edge rules, guest restrictions, `JSON_BODY_ROUTES`, fabric operation mapping, repo-scope declaration, admission classification, audit ordering, and status-code mapping. Verify operator-only and surface-required routes refuse before body parsing, audit, or service calls where existing routes do, and that audit arguments contain only the bounded fields used by neighboring routes. Check health memoization, stream and long-poll slot release, anonymous and refusal logging, and error mapping for `ZodError`, body-size, syntax, event, and handoff errors. When changing `packages/mcp-server/src/service/adapters.ts`, check hosted-endpoint exclusions and error redaction; when changing `packages/mcp-server/src/service/capability-router.ts`, check off, advisory, and enforce behavior for empty, malformed, satisfied, and unsatisfied requirements.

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
