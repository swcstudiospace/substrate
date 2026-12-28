<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/49)","sourcesHash":"e11df55f0fa2b5a0d9a08a606be56e2c2742d2adfe895922ac672fc72590200c","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (32/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP server factory, caller-attribution rules, the process-wide RAG state machine, and the first tranche of registered MCP tools.

## Interface

Exported from `packages/mcp-server/src/mcp.ts` are `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, `RagStateMachine`, `RagReport`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `RAG_SNIPPET_CAP`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, `McpCaller`, and `createMcpServer`. `createMcpServer(substrate, caller, context?)` accepts a `Substrate`, an `McpCaller | Surface | null`, and an optional prepared live dispatch, and returns an `McpServer` named `substrate` at version `0.1.0`. In the visible portion it registers `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`, plus flag-gated tools for event batches, acknowledgements, consumers, attestations, aggregate leases, verdicts, gate precedents, diff risk, and failure modes. The visible text ends inside `failure_library` registration, so later tools are not described here.

## Contracts

`memoryToolWriter` ignores its surface argument and returns the caller surface or `"unknown"`. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` callers, otherwise uses supplied surface, then caller surface, then `claude-code`. `claimAttribution` additionally refuses any authenticated claim as a swarm surface other than the caller's own. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graph_id>`, derives the agent from the surface, validates the replica against `SWARM_REPLICA_PATTERN`, and compares the graph by equality. `surfaceClaimRefusal` returns null for anonymous callers, absent claims, or matching claims, and otherwise returns a refusal naming the claimed or unrecognised surface. In `createMcpServer`, a bare surface means non-operator, and operator status is cleared for guest surfaces. When `fabric` attribution is present, both `registerTool` and the `tool()` alias wrap handlers and return `operation-not-granted` for ungranted tool names. Anonymous-bridge restrictions apply only when the caller surface is null and `tokenedSurfaces` is set. `RagStateMachine.transition` returns the stored snapshot for a repeated operation key, returns the current snapshot for a transition `canTransitionRagState` rejects, caps stored keys at 200, and updates counters, `openedAt`, and hashes only through its methods; `admitQuery` admits at most one half-open probe while cooling or probing. The RAG result cache holds at most 200 entries for five minutes and `setCachedRagResult` skips degraded or fallback results. `lightragReplayKey` scopes keys by caller surface and hashes the normalized request when no idempotency key is given.

## Connections

`packages/mcp-server/src/mcp.ts` depends on `node:crypto`, `@​modelcontextprotocol/sdk/server/mcp.js`, `zod`, `@​substrate/observability`, and `@​substrate/corpus`, plus sibling modules for briefs, checkpoints, drift, fabric facts, lease bounds, steering tools, loop graphs and traces, memory banks and verification, redaction, docs search, session context and snapshots, railway writes, skills, worktrees, LightRAG, recall intent, feedback, and provenance export. Tool handlers delegate almost all work to the injected `Substrate` object; locally they perform attribution, config checks, argument parsing, reply shaping, and error mapping.

## Review notes

Check any change to attribution helpers against every tool that writes, claims, emits, or hands off, especially swarm, `substrate`, guest, and anonymous-bridge callers. Verify fabric gating still covers both registration paths and that `isOperator` remains false for guests. When touching `RagStateMachine`, test illegal transitions, duplicate operation keys, probe admission and settlement, failure thresholds, and cache expiry or eviction. Confirm flag-gated tools remain unregistered when their `substrate.config` flag is off, and that refusal paths return `isError: true` where the surrounding handlers do.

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
