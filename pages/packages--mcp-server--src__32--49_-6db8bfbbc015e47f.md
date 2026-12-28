<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/49)","sourcesHash":"6395ca1b0af50cb1ae03f7c56f86e6a47cff4cf19885c96dbe16a684d361268f","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines caller attribution, the process-wide RAG state machine and result cache, and the first tranche of MCP tools registered by `createMcpServer`.

## Interface

Exported helpers in `packages/mcp-server/src/mcp.ts`: `memoryToolWriter`, `attributedSurface` (returning `Attribution`), `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, `RagStateMachine`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, plus the `RagReport` and `McpCaller` types. Within this part, `memoryToolWriter` is called by the `memory_write` and `memory_feedback` handlers, `attributedSurface` by `events_emit`, `events_emit_batch` and the internal `rollbackCaller`, and `claimAttribution` is exported but not called here. `createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller | Surface | null`, and an optional `preparedLiveDispatch`, builds an `McpServer` named `substrate`, and registers tools for MCP clients: `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Further tools are registered only when config flags are set: `events_emit_batch`, `events_ack`/`events_acks`, the `consumer_*` set, `events_attest`, `aggregate_lease`, `verdict_record`/`verdict_trace`, `gate_precedent`/`gate_precedent_record`, `diff_risk_record`/`diff_risk`, and `failure_record`/`failure_preflight`; registration is cut off mid-call at the end of this part.

## Contracts

`memoryToolWriter` ignores its surface argument and returns the token surface or `unknown`. `attributedSurface` refuses a differing supplied surface for swarm and `substrate` tokens, otherwise prefers supplied, then token, then `claude-code`. `claimAttribution` additionally refuses a non-swarm token claiming as a swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graph_id>` with the agent derived from the surface, the replica matching `SWARM_REPLICA_PATTERN`, and the graph equal to the claim's `graph_id`. In `createMcpServer`, `isOperator` is forced false for guest surfaces, and an untokened caller under the anonymous bridge is blocked by `bridgeBlock` from emitting or claiming as a tokened surface and from handoffs. A fabric-attributed caller has both `registerTool` and the `tool()` alias wrapped so ungranted tool names return an `operation-not-granted` error without invoking the handler. `RagStateMachine.transition` replays a stored snapshot for a repeated operation key, logs and ignores illegal transitions without changing state, caps stored keys at 200 with oldest-first eviction, and stamps `openedAt` on entering `ERROR`. `recordSuccess`/`recordFailure` are no-ops while `ERROR` or while a non-probe report arrives during probing; `admitQuery` admits at most one half-open probe. The RAG result cache expires entries after 5 minutes, caps at 200, and never stores degraded or fallback results; `lightragReplayKey` scopes keys by caller surface. Handlers convert known refusals to `isError` JSON via `refusal` and rethrow unrecognised errors.

## Connections

`packages/mcp-server/src/mcp.ts` depends on `node:crypto`, `zod`, `@​modelcontextprotocol/sdk/server/mcp.js`, `@​substrate/observability`, and `@​substrate/corpus`, plus many sibling modules including `packages/mcp-server/src/service.ts` (`Substrate` and error types), `packages/mcp-server/src/types.ts` (surface, event, memory and graph enums), `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/guest-mcp.ts`, and the fabric, loop, planning, skills, insights and worktree modules in its import block. Tool handlers delegate nearly all work to methods on the injected `substrate` object and read feature flags from `substrate.config`.

## Review notes

Check any change to the attribution functions against every handler that passes a caller-supplied surface, since the branches differ per tool. Check that new tool registrations go through the wrapped `registerTool`/`tool` path so the fabric gate cannot be bypassed. Check `RagStateMachine` changes for probe ownership, breaker thresholds, and the shared singleton's effect across requests, and cache changes for caller scoping and the degraded/fallback exclusion. Check config-gated registrations and refusal ordering in `session_context` and `session_snapshot`, where the disabled-flag reply precedes the authentication refusal.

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
