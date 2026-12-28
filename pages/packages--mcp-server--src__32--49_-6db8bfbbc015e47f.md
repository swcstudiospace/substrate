<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/49)","sourcesHash":"7cec30b142e9ebd0fba6429fd7b9558b5fbe133ab837c844648dc7d151f7f358","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP server factory, caller-attribution and RAG-state helpers, and the first set of registered substrate tools.

## Interface

Exported helpers in this part include `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `swarmSessionRefusal`, and `SWARM_REPLICA_PATTERN` for attribution; `RagStateMachine`, `ragMachine`, `resetRagMachine`, and `RagReport` for LightRAG state; `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback` for RAG replies; and `McpCaller`, `Attribution`, and `createMcpServer`.

`createMcpServer(substrate, caller, context?)` returns an `McpServer` named `substrate` and registers tools including `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Conditional registrations visible here cover `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict tools, gate-precedent tools, and diff-risk tools.

Tool handlers call methods on the supplied `Substrate`, including `briefConditional`, `writeMemory`, `searchMemory`, `searchMemoryPage`, `recallWithAnchorProof`, `emit`, `emitBatch`, and many feature-specific reply methods.

## Contracts

`memoryToolWriter` ignores its supplied surface argument and returns the caller surface, or `"unknown"` when the caller surface is null. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` callers; otherwise it prefers the supplied value, then caller surface, then `"claude-code"`. `claimAttribution` additionally refuses any authenticated caller claiming as a different swarm surface. `surfaceClaimRefusal` returns null for unauthenticated, absent, or matching claims, and a refusal string otherwise. `swarmSessionRefusal` requires a session id of the form `<​AGENT>@​<​replica>:<​graph_id>`, with the agent derived from the surface, the replica matching `SWARM_REPLICA_PATTERN`, and the graph equal to the claim's `graph_id`.

`createMcpServer` accepts a bare surface as a non-operator caller. Operator status is cleared for guest surfaces. When fabric attribution is present, registered tool handlers are wrapped so ungranted tool names return an `operation-not-granted` error; both `registerTool` and the `tool` alias are wrapped. The anonymous-bridge check in `bridgeBlock` applies only when there is no caller surface and `tokenedSurfaces` is set.

`RagStateMachine.transition` returns the stored snapshot for a repeated operation key, returns the current snapshot for a transition rejected by `canTransitionRagState`, and otherwise updates state, timestamps, reason, and breaker bookkeeping. Its idempotency map evicts the oldest entry at 200 entries. `enterRefresh` does nothing in `ERROR`. `recordSuccess` and `recordFailure` are suppressed while `ERROR`, and while a probe is in flight unless the report is marked as the probe's. `admitQuery` returns `refuse`, `serve`, or `probe`, setting the probing flag for a single admitted probe; `settleProbe` clears it.

The RAG result cache expires entries after five minutes, caps at 200 entries with oldest-first eviction, clones results on store and retrieval, and does not store results marked degraded or carrying a fallback. `lightragReplayKey` scopes keys by caller surface or `"unattributed"`, using either the supplied idempotency key or a SHA-256 hash of the normalized request. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is given. `memory_search` refuses `include_expired` for non-operators.

## Connections

This part depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, Node `createHash`, vocabulary and types from `./types.ts` and `./service.ts`, brief helpers from `./brief.ts` and `./brief-profile.ts`, steering inputs from `./planning/steering-tools.ts`, redaction from `./redact.ts`, guest confinement types from `./guest-mcp.ts`, LightRAG constants from `./planes/lightrag.ts`, and numerous feature modules for loop graphs, fabric status, drift, migration health, memory banks, recall provenance, worktrees, and verification errors. Handlers depend heavily on `substrate.config` flags to decide registration and refusal behaviour.

## Review notes

Check any change to precedence among token surface, supplied surface, and defaults, especially for `memory_write`, claims, emits, handoffs, and rollback tools. Check operator gating decided from the caller object rather than tool arguments. Check fabric gating covers every registration path. Check `RagStateMachine` probe ownership, breaker thresholds, idempotency replay, and illegal-transition handling. Check cache changes preserve deep cloning, expiry, eviction, and exclusion of degraded or fallback replies. Check conditional tool registration against the corresponding `substrate.config` flags, and scoped refusals before reads or writes.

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
