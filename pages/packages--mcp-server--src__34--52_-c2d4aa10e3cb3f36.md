<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/52)","sourcesHash":"49ecb2fd335656ea55a5471a5502323d5f586a322d8ad1b935a52bb3059d605c","sourceSha":"2583958c0de05bea6be45b6ec75cc3aa4be868cc","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP tool surface in `packages/mcp-server/src/mcp.ts`, constructing an `McpServer` whose registered tools delegate to a `Substrate` instance under caller-derived authority.

## Interface

Exported names are `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, optional `fabric` attribution (`principalId`, `credentialId`, `operations`), and optional `anonymousSteering`. `createMcpServer` also accepts a bare `Surface` or `null`, plus optional `context.preparedLiveDispatch`, and returns the configured `McpServer`; no caller of it is shown in this source.

Unconditionally registered tools in the seen code: `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `recall_phase_scoped`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`.

Conditionally registered tools: `events_emit_batch` when `substrate.config.eventBatch` is truthy; `events_ack` and `events_acks` when `eventAck`; `consumer_register`, `consumer_retire`, `consumer_checkpoint`, `consumer_resume`, `consumer_reset`, `consumer_onboard`, `consumer_lag`, and `consumer_list` when `consumers`; `events_attest` when `eventSign`; `aggregate_lease` when `aggregateLease !== "off"`; `verdict_record` and `verdict_trace` when `verdicts`; `gate_precedent` and `gate_precedent_record` when `gatePrecedent`; `diff_risk_record` and `diff_risk` when `diffRisk`; `failure_record`, `failure_preflight`, and `failure_library` when `failureModes`; `phase_entry` when `phaseEntry`; `programme_member` and `programme_frontier` when `programmeGraph`; `loop_dependency_declare` and `loop_dependencies` when `loopDependencies !== "off"`; `subgraph_publish`, `subgraph_list`, `subgraph_get`, and `subgraph_instantiate` when `subgraphLibrary`; `loop_budget_set` and `loop_budget` when `loopBudget`; `loop_replay` when `loopReplay`; and `loop_health` when `loopHealth.enabled`. The seen source ends inside the `loop_observatory` registration.

## Contracts

A bare-surface or `null` caller is normalised to `isOperator: false` with no bridge surfaces and no fabric attribution. Effective operator status is `claimsOperator && !isGuestSurface(callerSurface)`. Instructions are omitted when `substrate.dataplane === null`, the caller is a guest, or the caller is `ANONYMOUS_SURFACE`; otherwise they come from `dataplaneInstructions`. When fabric attribution is present, `gateFabricTools(server, operations)` is applied. When a dataplane exists, `gateDataplaneCalls` is applied to the server.

Handler failure behaviour varies by tool and is visible in the code: `memory_brief` returns `refusal(...)` for an unparseable profile or a refused surface claim, returns scoped refusals as JSON with `isError: true`, and converts `LiveSessionBoundaryError` to its refusal JSON with `isError: true` while rethrowing other causes. `session_context` and `session_snapshot` check their config flags before the authenticated-surface check, return typed disabled refusals with `isError: true`, refuse a `null` caller surface, and return parser failures as `refusal(...)`. `memory_search` refuses `include_expired` for non-operators before delegating, converts `InvalidSearchError` to `refusal(cause.message)`, and rethrows other causes. `checkpoint_verify`, `memory_verify`, and `memory_provenance` convert their named verify errors to redacted refusals truncated to 400 characters and rethrow other causes. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is supplied. Reply mapping is not uniform: some substrate replies use `reply.ok`, others use `reply.status === 200`, others test `result.status === "refused"`, and several handlers return substrate output directly through `json(...)`.

Attribution is not taken from tool arguments where the code overrides it: `memory_write` strips the `surface` argument and passes `writer: memoryToolWriter(callerSurface, surface)`, `memory_feedback` uses `memoryToolWriter(callerSurface, undefined)`, and `events_emit`, `events_emit_batch`, `session_checkpoint`, `session_rollback_plan`, and `session_rollback_commit` route through `attributedSurface` and, where shown, `bridgeBlock`.

## Connections

This code depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, schemas from `zod`, `randomUUID` from `node:crypto`, and the `Substrate` type and helpers from `packages/mcp-server/src/service.ts`. It calls many `substrate` methods, including `briefConditional`, `scopedBriefRefusal`, `scopedRepoRefusal`, `scopedWriteRefusal`, `scopedDocsRefusal`, `sessionContext`, `sessionSnapshot`, `writeMemory`, `judgeRecall`, `searchMemory`, `searchMemoryPage`, `memoryReplyInGrant`, `recallAsOf`, `recallWithAnchorProof`, `recallPhaseScoped`, `governanceQueue`, `checkpointVerify`, `memoryVerify`, `memoryReceiptVerify`, `memoryProvenance`, `sessionCheckpoint`, `sessionRollbackPlan`, `sessionRollbackCommit`, `emit`, `emitBatch`, `emitFenceCheck`, and numerous `*Reply` methods.

It also imports helpers and constants from `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/memory-verify.ts`, `packages/mcp-server/src/mcp-attribution.ts`, `packages/mcp-server/src/mcp-fabric-grants.ts`, `packages/mcp-server/src/guest-mcp.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/reserved-actions.ts`, `packages/mcp-server/src/session-context.ts`, `packages/mcp-server/src/session-snapshot.ts`, `packages/mcp-server/src/types.ts`, and many feature modules under `packages/mcp-server/src/fabric/`, `packages/mcp-server/src/dataplane/`, `packages/mcp-server/src/insights/`, `packages/mcp-server/src/planning/`, and `packages/mcp-server/src/skills/`.

## Review notes

Check any change to caller normalisation, guest handling, or `isOperator` derivation, since several gates read those values before arguments are processed. Check that new tools use underscore names, bounded `zod` inputs, and the same refusal and `isError` conventions as neighbouring tools. Check config-gated registrations for both the gate condition and the disabled or absent behaviour. Check that handlers do not let a `surface` argument replace `callerSurface` where the existing code derives attribution from the caller. Check redaction on verify and rollback error paths, scoped-refusal checks before substrate reads or writes, and batch handlers so one refused item prevents the substrate batch call.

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
