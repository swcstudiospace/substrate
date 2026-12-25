<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/47)","sourcesHash":"67887b522b80eafa87f1850da1286cc137660dfeebb55c7cc8b1237a9d5eb036","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (31/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP tool surface and shared attribution, RAG-state, and reply-caching logic in `packages/mcp-server/src/mcp.ts`.

## Interface

Exported from `packages/mcp-server/src/mcp.ts`: `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, `RagStateMachine`, `RagReport`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, `McpCaller`, and `createMcpServer`. No external callers are shown in this part.

`createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller | Surface | null`, and optional `preparedLiveDispatch`. A bare surface or `null` is normalized to a non-operator caller. It constructs `McpServer({name: "substrate", version: "0.1.0"})` and registers tools seen here including `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Further registrations are conditional on `substrate.config`: `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, and failure tools. Tool handlers call methods on `substrate` and return `text`/`json` content, using `refusal()` or `{...json(...), isError: true}` for errors.

## Contracts

`memoryToolWriter` ignores its surface argument and returns `callerSurface ?? "unknown"`. `attributedSurface` returns a refusal when a swarm or `substrate` caller supplies a different surface; otherwise it returns supplied, then caller, then `claude-code`. `surfaceClaimRefusal` returns `null` for untokened callers, absent claims, or matching claims, otherwise a refusal string distinguishing recognized from unrecognized surfaces. `claimAttribution` additionally refuses an authenticated caller claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>`, derives the agent from `surface.split("-")[1]`, validates the replica against `SWARM_REPLICA_PATTERN`, and compares the graph by equality.

`RagStateMachine` starts `IDLE`. Duplicate `operationKey` values return the stored snapshot; its map evicts the oldest entry at 200 entries. Illegal transitions are logged as JSON to stderr and return the current snapshot. `ERROR` records `openedAt`; `IDLE` clears it. `enterRefresh` is a no-op in `ERROR`. Reports are ignored in `ERROR`, and while probing only `probe: true` reports count. `admitQuery` returns `refuse`, `serve`, or a single `probe`; `settleProbe` clears probing. The LightRAG result cache has a 5-minute TTL and 200-entry cap, deletes expired entries on read, and does not store degraded or fallback results. `lightragReplayKey` scopes keys by caller and hashes the normalized request with SHA-256 when no idempotency key is given.

In tool handlers, `memory_search` refuses `include_expired` for non-operators, `session_context` and `session_snapshot` return typed disabled refusals before authentication checks, and anonymous callers are then refused. `LiveSessionBoundaryError` is converted to an error reply in `memory_brief` and live replies.

## Connections

This part depends on `@​modelcontextprotocol/sdk/server/mcp.js`, `zod`, `node:crypto`, `@​substrate/observability`, and `@​substrate/corpus`. It imports many sibling modules under `packages/mcp-server/src`, including `brief.ts`, `service.ts`, `types.ts`, `redact.ts`, `railway.ts`, `guest-mcp.ts`, `session-context.ts`, `session-snapshot.ts`, and the fabric, insights, loop, planning, planes, and skills modules named in its import block. Runtime behavior is delegated primarily through the `Substrate` interface from `packages/mcp-server/src/service.ts`.

## Review notes

Check any change to precedence in `memoryToolWriter`, `attributedSurface`, `claimAttribution`, or `bridgeBlock` inside `createMcpServer`, since token, supplied, and default surfaces interact differently per tool. Check operator handling: a guest surface clears the operator claim. Verify config-gated registrations still match their `substrate.config` flags. For `RagStateMachine`, check transition legality, probe exclusivity, breaker counters, and idempotency eviction together. For caches, check TTL, cap, caller scoping, and exclusion of degraded or fallback replies.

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

- `packages/mcp-server/src/mcp.ts`
