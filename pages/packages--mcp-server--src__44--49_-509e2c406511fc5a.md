<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/49)","sourcesHash":"8abcb4a0b3600241a21de933a63b20806acf45cf7d0295b98f87f6741f73164d","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/server.ts"]} -->
# packages/mcp-server/src (44/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/server.ts` defines the HTTP server's request pipeline, shared refusal and logging helpers, and the first group of route handlers.

## Interface

- `createHttpServer(substrate, config, observability, options?)` builds a Node HTTP server whose listener wraps `handleRequest` in `runInSpanScope`; `HttpServerOptions` supplies clock, log writers, anonymous/refusal intervals, lease-reap interval, stream limits, and docs-ingest base directory.
- Helpers exported for other code or tests: `refusalShape`, `stderrCause`, `streamRefusal`, `publicEdgeNeedsBearer`, `isLoopbackRemote`, `healthStatus`, `memoryWriter`, `memoryWriteStatus`.
- Stateful exported classes: `AnonymousCallerLog` (hourly aggregated logging with `start`, `stop`, `record`, `recordKey`, `tick`, `flush`) and `StreamSlots` (per-surface and total stream acquisition returning a release function or `null`).
- Exported constants include `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, `STREAM_MAX_BACKLOG_BYTES`, `STREAM_MAX_PER_SURFACE`, `STREAM_MAX_TOTAL`, and `PUBLIC_EDGE_HEADER`; `BodyTooLargeError` signals an oversized request body.
- Route handling visible in this part covers `GET /livez`, `GET /healthz`, `GET /metrics`, `GET /slo`, `POST /superset/alert`, `GET /superset/view`, `GET /slo/history`, `GET /.well-known/agent-card.json`, `POST /evidence`, `POST /brief`, and the opening validation of `POST /events`.

## Contracts

- Malformed Host or request target returns `400`; a Host naming neither loopback on the bound port nor the configured public origin returns `421`; a disallowed Origin returns `403`.
- `GET /livez` is answered before bearer checks only for a non-guest, local, non-proxied peer; it reads the loop-lag monitor and process clock through `livezBody`.
- Missing or unmapped bearers and public-edge anonymous requests return `401`, except `GET /healthz`; a Superset webhook bypasses that check. Guest surfaces are then checked with `guestRouteRefusal`.
- Declared JSON POST routes reject other media types with `415`. Under enforced repo scoping, undeclared routes are refused through `substrate.refuseUndeclared` before handling.
- Admission runs after authentication and before handlers; `sendBudgetRefusal` returns `429` for `limited` and `503` for `refused`, with `Retry-After`.
- `auditedRest` returns `503` on audit denial; in `auditRest`, unexpected audit errors deny only `fail-closed` tools and allow `fail-open` tools after logging and recording the decision. Request metrics and spans are recorded on response `close`.
- `readBody` throws `BodyTooLargeError` past its byte cap; caps defined here include the default 1,000,000 bytes, 6,000,000 for docs/MCP use, 4,096 for reconcile, and a computed near-duplicate cap.
- `memoryWriter` ignores the body writer and returns the token surface or `"unknown"`. `memoryWriteStatus` maps accepted writes to `200` or `202`, conflict to `409`, quarantined to `422`, store failures to `503`, and other refusals to `403`.
- `healthStatus` returns `503` when a configured ledger is not event-writable, otherwise `200` only if index or Greptime health is true. `streamRefusal` returns `401` without a surface and `403` for non-loopback or proxied callers, in that order.
- Claimed surfaces, event surfaces, and kinds are bounded to known values, `none`, `unrecognised`, or a short slug form; `AnonymousCallerLog` folds excess distinct keys to `[redacted]`.

## Connections

- Core collaborators are `Substrate` and `SubstrateConfig` from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/config.ts`, and `Observability` helpers from `packages/mcp-server/src/observe.ts`.
- Request policy depends on `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/fabric-auth.ts`, `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/route-policy.ts`, and `packages/mcp-server/src/watchdog.ts`.
- Route-specific work delegates to files including `packages/mcp-server/src/superset/routes.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/agent-card.ts`, `packages/mcp-server/src/brief.ts`, and `packages/mcp-server/src/docs-freshness.ts`.
- External packages used here include `@​modelcontextprotocol/sdk`, `@​substrate/audit`, `@​substrate/corpus`, `@​substrate/observability`, `zod`, and Node `http` and `crypto`.

## Review notes

- Check any change to the ordering of Host, Origin, fabric, bearer, guest, content-type, repo-scope, admission, and audit gates, and to the exemptions for `/livez`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, and the agent card.
- Verify new routes are added consistently to `JSON_BODY_ROUTES`, `REST_FABRIC_OPS`, admission classes, audit tool names, and anonymous-route bounding where applicable.
- Preserve bounded log and audit fields: no raw payloads, unbounded claimed values, or raw correlation headers should reach logs, metrics, or bodies.
- Recheck body-size caps, stream caps, health memoisation and in-flight joining, and the Superset denial rate limit when touching those paths.
- This page covers only part 1 of the file; the remainder of `POST /events` and later handlers were not described.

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
