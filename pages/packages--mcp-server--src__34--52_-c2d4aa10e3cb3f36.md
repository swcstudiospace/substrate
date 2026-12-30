<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/52)","sourcesHash":"287ca7f207c13677b1566e42334e1ae3a8393ad54e88a3d077d29f38a04215d0","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP server factory and registers the first portion of its tools on an `McpServer` instance.

## Interface

Exported names in the visible excerpt are `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, optional `fabric` attribution, and optional `anonymousSteering`. `createMcpServer` also accepts a bare `Surface | null` for backward compatibility. Callers outside this excerpt are not shown.

Inside `createMcpServer`, tools are registered with `server.registerTool`. Unconditionally visible tools include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `recall_phase_scoped`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Registration of `loop_observatory` begins at the end of the excerpt; its handler is not shown.

Conditionally registered tools include `events_emit_batch`, `events_ack`, `events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict tools, gate-precedent tools, diff-risk tools, failure tools, `phase_entry`, programme tools, loop-dependency tools, subgraph tools, loop-budget tools, `loop_replay`, and `loop_health`.

## Contracts

A bare surface or `null` caller is treated as non-operator. Effective operator status is `claimsOperator && !isGuestSurface(callerSurface)`. Dataplane instructions are omitted when `substrate.dataplane` is `null`, for guest surfaces, and for `ANONYMOUS_SURFACE`. When `fabric` attribution is present, `gateFabricTools` is applied; when a dataplane exists, `gateDataplaneCalls` is applied to registrations below it.

`memory_brief` refuses an unknown profile, refuses a `surface` argument that conflicts with a tokened caller surface, applies `scopedBriefRefusal`, and returns `not_modified` handling with `etag`, `state`, `surface`, `profile`, optional `age_s`, `trace_id`, and `past_trace_ids`. Trace arguments are stripped from live invocation arguments before calling `substrate.briefConditional`.

`session_context` and `session_snapshot` return their disabled refusal before the anonymous-caller refusal when the corresponding config flag is off, and refuse unauthenticated callers when enabled. `memory_search` refuses `include_expired` for non-operators before repository gating, and refuses a non-paged search without `query` or `subject_prefix`. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is given. Several verify handlers convert `CheckpointVerifyError`, `MemoryVerifyError`, and `InvalidSearchError` into refusals with redacted text truncated to 400 characters; other exceptions are rethrown. In `memory_brief` and the `liveReply` helper, `LiveSessionBoundaryError` is converted to its refusal payload with `isError: true`.

Session checkpoint and rollback tools derive their acting caller through `rollbackCaller`, which uses `attributedSurface` and `bridgeBlock` and returns `{ok:false, error:{code:"not-authorized", ...}}` on refusal. `events_emit` applies surface attribution, bridge blocking, reserved-action refusal, scoped write refusal, and fence checking before calling `substrate.emit`. `events_emit_batch` prepares each event with the same checks and refuses the whole batch with `failed_index` on the first failure.

## Connections

This file depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, schemas from `zod`, `BRIEF_PROFILES` and `BRIEF_STATES` from `@​substrate/observability`, and the `Substrate` type and many tool implementations through `substrate` methods. It imports local helpers from files including `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/mcp-attribution.ts`, `packages/mcp-server/src/mcp-fabric-grants.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and numerous feature modules under `packages/mcp-server/src`. Tool availability depends on `substrate.config` flags such as `briefSessions`, `sessionSnapshot`, `eventBatch`, `eventAck`, `consumers`, `eventSign`, `aggregateLease`, `verdicts`, `gatePrecedent`, `diffRisk`, `failureModes`, `phaseEntry`, `programmeGraph`, `loopDependencies`, `subgraphLibrary`, `loopBudget`, `loopReplay`, and `loopHealth.enabled`.

## Review notes

Check that authority continues to come from `caller` rather than tool arguments, especially for `memory_write`, rollback tools, `events_emit`, and operator-gated reads. Check gating order in `createMcpServer`: fabric gating, dataplane instruction selection, and dataplane call gating happen before tool registration. Check that refusals write nothing where handlers claim that behaviour, that redaction is applied before verify error text is returned, and that conditional tools remain behind the same config flags. Check trace handling in `memory_brief` so trace fields stay out of live invocation arguments while `etag` behaviour is unchanged. This review is limited to part 1 of 3 of `packages/mcp-server/src/mcp.ts`; behaviour in the unseen parts is not described.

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
