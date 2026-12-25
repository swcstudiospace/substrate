<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/48)","sourcesHash":"05bd3a21efb6ce634299ba7114b8a784d9aa7441fa5be98c876d99979e21fa5b","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/route-policy.ts","packages/mcp-server/src/server.ts"]} -->
# packages/mcp-server/src (43/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase declares which REST routes and MCP tools scoped callers may reach and implements the HTTP request entry, authentication, and dispatch pre-checks in `packages/mcp-server/src/server.ts`.

## Interface

- `packages/mcp-server/src/route-policy.ts` exports `Declaration`, `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration(path)`, and `toolDeclaration(tool)`.
- `Declaration` is `{ kind: "repo-gated", by: string }` or `{ kind: "global", reason: string }`.
- `restDeclaration` and `toolDeclaration` return the matching declaration or `undefined`, using `Object.hasOwn` lookups; the derivation of the REST lookup key is redacted in the provided source.
- `packages/mcp-server/src/server.ts` imports both lookup functions; in the part provided, `restDeclaration` is called by `handleRequest` inside `createHttpServer(substrate, config, observability, options)`.
- Other exports from the provided part of `packages/mcp-server/src/server.ts` include `createHttpServer`, `AnonymousCallerLog`, `HttpServerOptions`, `BodyTooLargeError`, `refusalShape`, `stderrCause`, `streamRefusal`, `publicEdgeNeedsBearer`, `isLoopbackRemote`, `healthStatus`, `memoryWriter`, `memoryWriteStatus`, `PUBLIC_EDGE_HEADER`, `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, and `STREAM_MAX_BACKLOG_BYTES`.
- Handlers visible in this part cover `/livez`, `/healthz`, `/metrics`, `/slo`, `/slo/history`, `/superset/alert`, `/superset/view`, `/.well-known/agent-card.json`, `/evidence`, `/brief`, and the beginning of `/events`.

## Contracts

- In `packages/mcp-server/src/route-policy.ts`, the REST policy is keyed by path only, not by method; no `/steering/` route appears in it, and `/mcp` is declared `global` while individual tools are listed separately in `MCP_TOOL_POLICY`.
- When `config.repoScope.enforced` is true and `restDeclaration(url.pathname)` is `undefined`, `packages/mcp-server/src/server.ts` calls `substrate.refuseUndeclared` and returns its status and body before admission or handlers.
- Requests with a missing or malformed Host or target get `400`; a disallowed Host gets `421`; a disallowed Origin gets `403`.
- Fabric refusal returns `401`; a failed fail-closed fabric audit append returns `503`; bearer, public-edge, and unmapped-bearer failures return `401`; guest refusal returns `403`; a non-JSON body on a listed JSON POST route returns `415`.
- `auditedRest` returns `false` and sends `503` when `auditRest` produces a denial; unexpected audit errors deny only fail-closed tools and allow fail-open tools.
- `readBody` throws `BodyTooLargeError` when the body exceeds its byte limit, with a default `MAX_BODY_BYTES` of `1_000_000`.
- `memoryWriter` ignores its body-writer argument and returns `surface ?? "unknown"`.
- `healthStatus` returns `503` when a configured ledger is not writable, or when neither index nor Greptime is healthy; otherwise it returns `200`.

## Connections

- `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `packages/mcp-server/src/insights/route.ts`.
- `packages/mcp-server/src/server.ts` depends on `./config.ts`, `./fabric-auth.ts`, `./admission.ts`, `./observe.ts`, `./mcp.ts`, `./repo-scope.ts`, `./service.ts`, `./superset/routes.ts`, `./superset/sign-in.ts`, `./insights/serve.ts`, and many other local modules, plus `@​substrate/audit`, `@​substrate/corpus`, `@​substrate/observability`, `zod`, Node HTTP/crypto, and the MCP SDK transport types.

## Review notes

- Check any new or renamed REST path or MCP tool against both policy records; under enforced scoping, an undeclared REST path is refused before its handler runs.
- Check changes to check ordering in `handleRequest`: Host/Origin, fabric auth, `/livez`, bearer, guest, content type, scope declaration, admission, then handlers.
- Check route exemptions carefully: `/healthz` can be open, `/livez` is local-peer only, and several monitoring routes are not audited in the provided code.
- Only part 1 of `packages/mcp-server/src/server.ts` was provided, so this page makes no claim about the rest of that file.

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

- `packages/mcp-server/src/route-policy.ts`
- `packages/mcp-server/src/server.ts`
