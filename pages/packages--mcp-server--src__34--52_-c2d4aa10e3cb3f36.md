<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/52)","sourcesHash":"0fd97d95ee0e61b7a91def04a02e30cef9c453699fb83baa81656e78444c809a","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/mcp.ts` defines the MCP server factory that registers the substrate's tool surface on an `McpServer` instance.

## Interface

Exported names in the seen portion are `McpCaller` and `createMcpServer(substrate, caller, context?)` in `packages/mcp-server/src/mcp.ts`. `createMcpServer` accepts a `Substrate`, a caller as `McpCaller | Surface | null`, and an optional `preparedLiveDispatch`, and returns an `McpServer` named `substrate` version `0.1.0`. No external caller of `createMcpServer` is shown in this part.

Tools registered unconditionally include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `recall_phase_scoped`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Conditionally registered groups include `events_emit_batch`, `events_ack`/`events_acks`, `consumer_*`, `events_attest`, `aggregate_lease`, `verdict_*`, `gate_precedent*`, `diff_risk*`, `failure_*`, `phase_entry`, `programme_*`, `loop_dependency*`/`loop_dependencies`, `subgraph_*`, `loop_budget*`, `loop_replay`, `loop_health`, and `loop_observatory`, whose registration is cut off mid-definition at the end of this part. Each handler is a callback passed to `server.registerTool` and delegates to a `substrate.*` method.

## Contracts

A bare `Surface` or `null` caller is normalised to `isOperator: false` with no fabric or bridge surfaces. Operator authority is computed as `claimsOperator && !isGuestSurface(callerSurface)`. If `caller.fabric` is present, `gateFabricTools(server, fabricAttribution.operations)` runs before tool registration; if `substrate.dataplane !== null`, `gateDataplaneCalls` also runs before registration. The `memory_brief` input and output schemas gain `since_trace_id`, `completeness`, and `brief_mode` fields only when `substrate.dataplane !== null`.

Several tools are registered but answer typed refusals when disabled: `session_context` checks `substrate.config.briefSessions` and `session_snapshot` checks `substrate.config.sessionSnapshot` before checking for a null caller surface. Other groups are not registered at all unless their config flag allows it, for example `substrate.config.eventBatch`, `eventAck`, `consumers`, `eventSign`, `verdicts`, `gatePrecedent`, `diffRisk`, `failureModes`, `phaseEntry`, `programmeGraph`, `subgraphLibrary`, `loopBudget`, `loopReplay`, and `loopHealth.enabled`; `aggregate_lease` requires `aggregateLease !== "off"` and `loop_dependency*` requires `loopDependencies !== "off"`.

Failure behaviour is explicit per handler: `parseBriefProfile` failure, `surfaceClaimRefusal`, and `scopedBriefRefusal`/`scopedRepoRefusal`/`scopedWriteRefusal` results become error replies (`isError: true`) or `refusal(...)` values. `memory_search` refuses `include_expired` when `!isOperator`, refuses a missing `query` without `subject_prefix`, and converts `InvalidSearchError` to a refusal. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is given. `checkpoint_verify`, `memory_verify`, and `memory_provenance` convert `CheckpointVerifyError`/`MemoryVerifyError` to a refusal whose message is redacted and sliced to 400 characters. `session_checkpoint`, `session_rollback_plan`, and `session_rollback_commit` first resolve the acting surface through `rollbackCaller()`, which combines `attributedSurface` and `bridgeBlock`. `events_emit` applies, in order, `attributedSurface`, `bridgeBlock`, `reservedEmitRefusal`, `scopedWriteRefusal`, and `emitFenceCheck` before calling `substrate.emit`. `events_emit_batch` prepares and checks every event first, returning `failed_index` on the first refusal, and only then calls `substrate.emitBatch`. `memory_write` and `memory_feedback` derive the writer from `memoryToolWriter(callerSurface, ...)`, ignoring any caller-supplied `surface` for attribution. `liveReply` maps results with `status === "refused"` and `LiveSessionBoundaryError` to error JSON; `memory_brief` maps the same error type locally.

## Connections

This part depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, and `randomUUID` from `node:crypto`. It imports constants and helpers from sibling modules including `brief.ts`, `brief-profile.ts`, `checkpoint-verify.ts`, `memory-verify.ts`, `memory-banks.ts`, `redact.ts`, `service.ts`, `types.ts`, `guest-mcp.ts`, `mcp-attribution.ts`, `mcp-fabric-grants.ts`, `reserved-actions.ts`, `session-context.ts`, `session-snapshot.ts`, `loop-graph-query.ts`, `loop-trace.ts`, `fabric/*`, `dataplane/*`, `planning/steering-tools.ts`, and `planning/steering-anonymous.ts`, plus `@​substrate/observability` and `@​substrate/corpus`. At runtime it calls many `Substrate` methods, including `briefConditional`, `sessionContext`, `sessionSnapshot`, `writeMemory`, `judgeRecall`, `searchMemory`, `searchMemoryPage`, `memoryReplyInGrant`, `recallWithAnchorProof`, `recallAsOf`, `recallPhaseScoped`, `checkpointVerify`, `memoryVerify`, `memoryReceiptVerify`, `memoryProvenance`, `sessionCheckpoint`, `sessionRollbackPlan`, `sessionRollbackCommit`, `emit`, `emitBatch`, and numerous `*Reply` methods.

## Review notes

Check caller normalisation and the guest-operator strip when `McpCaller` or `createMcpServer` changes. Check that fabric and dataplane gating still run before any `registerTool` call. Check that tool names remain underscore-separated and schemas keep their bounds, such as the 50-event batch limit. Check attribution paths so no handler trusts an argument-supplied surface where `callerSurface` is required. Check config-gated tools for the distinction between not-registered and registered-but-refusing. Check error mapping preserves `isError: true`, redaction, and the 400-character truncation where present. Check conditional `memory_brief` schema fields stay tied to `substrate.dataplane !== null`. Nothing is said here about parts of `packages/mcp-server/src/mcp.ts` beyond part 1, including the remainder of `loop_observatory` and any tools registered after it.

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
