<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/51)","sourcesHash":"5fa6ed1549d4d6791b0b9713c2baca53317faf305b7a3699294c28245f1ca7ff","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/mcp.ts` (part 1) defines the MCP server factory that registers substrate-backed tools on an `McpServer` for a caller whose surface and operator status were established before tool arguments are handled.

## Interface

Exports in this part are `McpCaller` and `createMcpServer(substrate, caller, context?)` in `packages/mcp-server/src/mcp.ts`; no call site for `createMcpServer` is shown here. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, and optional `fabric` attribution (`principalId`, `credentialId`, `operations`). `caller` may also be a bare `Surface` or `null`, and `context` may carry `preparedLiveDispatch`.

`createMcpServer` returns an `McpServer` named `substrate` version `0.1.0` with tools registered via `server.registerTool`. Unconditional registrations seen include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, and `actions_work_order_claim`; `capability_route` registration begins at the end of this part and its handler is not shown. Further tools are registered only under config checks, including `events_emit_batch`, `events_ack`/`events_acks`, `consumer_*`, `events_attest`, `aggregate_lease`, `verdict_*`, `gate_precedent*`, `diff_risk*`, `failure_*`, `phase_entry`, `programme_*`, `loop_dependency*`/`loop_dependencies`, `subgraph_*`, `loop_budget*`, `loop_replay`, `loop_health`/`loop_observatory`, `retention_plan`, `events_stream_read`, and `events_outbox_*`.

## Contracts

A bare-surface or `null` caller is normalised to `isOperator: false` with no bridge surfaces and no fabric attribution; an `McpCaller` keeps its fields, but `isOperator` is recomputed as `claimsOperator && !isGuestSurface(callerSurface)`. If `fabric` attribution is present, `gateFabricTools(server, fabricAttribution.operations)` is applied before tool registration continues; if `substrate.dataplane !== null`, `gateDataplaneCalls` is applied with `callerSurface ?? "unattributed"`.

Handlers repeatedly map refusals to `{ ...json(...), isError: true }` through helpers such as `refusal`, `json`, `text`, and local `*Reply` wrappers that treat non-200 substrate replies as errors. `liveReply` converts a resolved `{status: "refused"}` result and a thrown `LiveSessionBoundaryError` into error replies and rethrows other causes; the `memory_brief` handler catches the same boundary error the same way.

`memory_brief` refuses an unparsable profile via `parseBriefProfile`, refuses a `surface` argument naming another surface via `surfaceClaimRefusal`, returns `scopedBriefRefusal` bodies as errors, strips trace fields from live invocation args, and returns `not_modified: true` without brief text when `briefConditional` reports a match. `session_context` and `session_snapshot` check their config flags before the anonymous-caller refusal, then refuse `callerSurface === null`, then parse arguments. `memory_write` and `memory_feedback` derive the writer with `memoryToolWriter(callerSurface, ...)` rather than from a caller-supplied surface. `memory_search` refuses `include_expired` when `!isOperator`, applies `scopedRepoRefusal`, branches to paged search when `isPagedSearch(request)`, and refuses a non-paged request with neither `query` nor `subject_prefix`. `memory_receipt_verify` refuses unless exactly one of `receipt_id`/`memory_id` is present.

`events_emit` and `events_emit_batch` run, per event, `attributedSurface`, `bridgeBlock`, `reservedEmitRefusal`, `scopedWriteRefusal`, and `emitFenceCheck` before calling `substrate.emit`/`emitBatch`; a batch refusal names `failed_index`. Operator-only behaviour in this part is explicit: dead-letter list/replay return `DEAD_LETTER_REFUSED` when `!isOperator`, `events_outbox_reconcile` and `drill_run` return `operator-required` errors, and `htil_sweep` refuses non-operators after its config check. Index-backed tools (`train_citation`, `contract_registry`, HTIL, actions queue) return a plain `text(...)` “not configured” answer when `substrate.index` is absent. Graph tools gate through `scopedGraphRefusal` and answer `No graph … in the index.` when `getGraph` returns null.

## Connections

This part depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, `randomUUID` from `node:crypto` (imported here), enums from `@​substrate/observability` and `@​substrate/corpus`, the `Substrate` type and helpers from sibling modules under `packages/mcp-server/src`, frontier/health functions from `packages/graph/src/frontier.ts`, and many substrate methods called on the injected `substrate` object (brief, memory, ledger, graph, HTIL, actions-queue, drills, outbox, and loop-reply families). It also imports registration helpers `registerContextWindowTools` and `registerDataplaneTools`, though their invocation is not shown in this part.

## Review notes

Check caller normalisation first: bare-surface compatibility, guest stripping of operator rights, fabric gating, dataplane gating, and bridge blocking are order-sensitive. Check that every new handler preserves the refusal shape (`isError: true` where neighbouring handlers set it), applies the same surface/scope gates as its REST or sibling-tool counterpart, and does not let a caller-supplied `surface`, `writer`, `claimed_by`, `requester`, or `answered_by` override token-derived identity where the shown code forbids it. Check config-gated registrations against the exact predicate used (`!== "off"`, `.enabled`, or boolean flag), index-absent fallbacks, operator checks, and input limits in the zod schemas. For graph and loop tools, check the shared fetch discipline (`loopTransitionsFor`/`loopRowsFor`, `MAX_QUERY_LIMIT`, refusal propagation) and that unknown graph/node cases still return the plain-text answers shown.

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
