<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/52)","sourcesHash":"51c5ea79a6248703350044ed79d9cf03a72b1f58b34a1be8f19b8318b837e5c4","sourceSha":"e08d23b963498fbd672d976f2fc377982b5c45b5","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/mcp.ts` defines the MCP server factory and the first portion of its registered tool surface.

## Interface

The shown portion exports `McpCaller` and `createMcpServer(substrate, caller, context?)`, which constructs an `McpServer` named `substrate` and returns it after registering tools; no call site for `createMcpServer` appears in the shown portion.

`McpCaller` carries a transport-established `surface`, `isOperator`, optional `tokenedSurfaces`, optional fabric attribution (`principalId`, `credentialId`, `operations`), and optional `anonymousSteering`. `createMcpServer` also accepts a bare `Surface` or `null`, plus optional `context.preparedLiveDispatch`.

Tools registered unconditionally in this portion include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `recall_phase_scoped`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`. Conditionally registered groups include `events_emit_batch`, `events_ack`/`events_acks`, consumer tools, `events_attest`, `aggregate_lease`, verdict, gate-precedent, diff-risk, failure, phase-entry, programme, loop-dependency, subgraph, loop-budget, `loop_replay`, and `loop_health`. Registration of `loop_observatory` begins at the end of the shown portion.

## Contracts

A bare surface or `null` caller is normalised to `isOperator: false` with no bridge surfaces or fabric attribution. For object callers, operator status is `claimsOperator && !isGuestSurface(callerSurface)`.

When fabric attribution is present, `gateFabricTools(server, operations)` runs before tool registration. When `substrate.dataplane` is non-null, `gateDataplaneCalls` also runs, using `callerSurface ?? "unattributed"`. Dataplane instructions are supplied only when a dataplane exists and the surface is neither guest nor anonymous.

Handlers derive identity from `callerSurface`, `isOperator`, bridge surfaces, and fabric attribution rather than from a caller-supplied `surface` argument alone; several handlers apply claim, bridge, repository-scope, write-scope, or docs-scope refusal checks before calling `Substrate` methods. Refusal-shaped results are generally returned through `json(...)` or `refusal(...)` with `isError: true`, while unhandled exceptions propagate except where a handler catches a named error type.

Specific enforced branches include: unknown brief profiles are refused; `memory_search` refuses `include_expired` for non-operators; `memory_receipt_verify` requires exactly one of `receipt_id` or `memory_id`; `session_context` and `session_snapshot` return typed disabled refusals when their config flags are off and refuse a `null` caller surface; `checkpoint_verify`, `memory_verify`, and `memory_provenance` convert `CheckpointVerifyError` or `MemoryVerifyError` into redacted, length-limited refusals; live brief handling strips trace fields from the arguments passed onward and converts `LiveSessionBoundaryError` into its embedded refusal. Several conditional tools exist only when the corresponding `substrate.config` flag enables them.

## Connections

This portion depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, schema validation from `zod`, `randomUUID` from `node:crypto`, vocabulary from `@​substrate/observability` and `@​substrate/corpus`, and the `Substrate` type and helpers from sibling modules under `packages/mcp-server/src`. At runtime, handlers delegate to methods on the supplied `substrate` object, including brief, session-context, session-snapshot, memory, recall, checkpoint, rollback, event, consumer, verdict, programme, loop, and fabric-related operations.

## Review notes

Check that new tools use underscore names consistent with the existing registrations, derive writer and surface from the caller rather than arguments, and preserve the ordering of config, authentication, scope, and operator gates. Verify that refusal results keep their `isError` shaping, named errors remain converted only where intended, redaction still wraps verification replies, and conditional registration follows the exact config predicate. For brief changes, confirm trace chaining, conditional `since_trace_id` schema inclusion, and exclusion of trace fields from live arguments remain intact.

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
