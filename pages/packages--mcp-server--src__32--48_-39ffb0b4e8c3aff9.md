<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/48)","sourcesHash":"6395ca1b0af50cb1ae03f7c56f86e6a47cff4cf19885c96dbe16a684d361268f","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP tool surface and shared RAG state handling in `packages/mcp-server/src/mcp.ts`.

## Interface

Exported from `packages/mcp-server/src/mcp.ts` are `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, `RagStateMachine`, `RagReport`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, `McpCaller`, and `createMcpServer`.

`createMcpServer(substrate, caller, context?)` accepts a `Substrate` and an `McpCaller`, bare `Surface`, or `null`, creates an `McpServer` named `substrate`, and registers tools visible in this part including `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Additional registrations are gated on `substrate.config`, including `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `aggregate_lease`, verdict, gate-precedent, diff-risk, and failure tools. Handlers call methods on the supplied `substrate` object and return text content containing JSON, with `isError: true` for refusals.

## Contracts

`memoryToolWriter` ignores the supplied surface and returns `callerSurface ?? "unknown"`. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` callers, otherwise prefers supplied, then caller, then `claude-code`. `claimAttribution` additionally refuses an authenticated non-swarm caller claiming as a swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graph_id>` matching the surface-derived agent and claim graph, with replica matching `SWARM_REPLICA_PATTERN`.

`createMcpServer` derives `isOperator` only when the caller claims it and is not a guest surface. When `fabric` attribution is present, registered handlers return `operation-not-granted` unless the tool name is in `fabric.operations`; both `registerTool` and the `tool` alias are wrapped. When the anonymous bridge is active, `bridgeBlock` restricts emit, claim, and handoff naming.

`RagStateMachine` logs and ignores illegal transitions, deduplicates by `operationKey` using a map capped at 200 entries, and recomputes `stateHash` in each snapshot. `recordSuccess` and `recordFailure` are suppressed in `ERROR` state or during a non-probe report while probing. `admitQuery` returns `serve`, `probe`, or `refuse`, setting `probing` only for a single half-open probe. `setCachedRagResult` does not cache degraded or fallback results, expires entries after five minutes, and caps the cache at 200 entries. `lightragReplayKey` scopes keys by caller surface. `hindsightRagFallback` returns a degraded Hindsight result and only transitions or reads the shared machine state.

Handlers enforce further checks shown here, including operator-only `include_expired` in `memory_search`, config-disabled refusals for `session_context` and `session_snapshot`, and refusal when those tools lack an authenticated surface.

## Connections

`packages/mcp-server/src/mcp.ts` depends on `node:crypto`, `@​modelcontextprotocol/sdk/server/mcp.js`, `zod`, `@​substrate/observability`, `@​substrate/corpus`, and the `Substrate` interface and constants from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`. It imports helpers from many sibling modules under `packages/mcp-server/src`, including `brief.ts`, `brief-profile.ts`, `checkpoint-verify.ts`, `drift.ts`, `fabric/*`, `greptime.ts`, `lease.ts`, `loop-*.ts`, `memory-*.ts`, `planning/steering-tools.ts`, `railway.ts`, `redact.ts`, `docs-search.ts`, `session-context.ts`, `session-snapshot.ts`, `skills/*`, `guest-mcp.ts`, `worktree-registry.ts`, `planes/lightrag.ts`, and `insights/*`. It reads `substrate.config` flags and delegates persistence and queries to `substrate` methods.

## Review notes

Check any change to attribution helpers against `memory_write`, `events_emit`, claim, rollback, and brief handlers, since they apply the helpers differently. Verify swarm, `substrate`, guest, anonymous, and bridge cases separately. Check that fabric gating covers every registration path added. For `RagStateMachine`, test illegal transitions, duplicate operation keys, breaker threshold, cooling, single-probe admission, and probe versus non-probe reports. For caching, test caller scoping, degraded-result exclusion, expiry, and eviction. Confirm config-gated tools remain unregistered when disabled and that refusals write nothing where handlers rely on that ordering.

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
