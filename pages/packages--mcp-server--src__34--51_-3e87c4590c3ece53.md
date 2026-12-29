<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/51)","sourcesHash":"6ff4bdda2112227e48b404fd792a13b2207b68037fa63adc1494ef09cdbfadd4","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file defines the MCP tool surface in `packages/mcp-server/src/mcp.ts`, exposing substrate operations as tools on an `McpServer`.

## Interface

Exported names in the seen part are `McpCaller` and `createMcpServer(substrate, caller, context?)`. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, and optional `fabric` attribution with `principalId`, `credentialId`, and `operations`. `createMcpServer` accepts a caller object, a bare `Surface`, or `null`, constructs `McpServer({ name: "substrate", version: "0.1.0" })`, registers tools, and returns it. What calls `createMcpServer` is not in the seen source.

Unconditionally registered tools include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, `events_emit`, `events_schemas`, `drill_status`, `drill_run`, `events_dead_letter_list`, `events_dead_letter_replay`, `events_query`, `events_verify`, `graph_get`, `graph_state_as_of`, `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`, `graph_trace`, `graph_node_trace`, `graph_replay`, `train_citation`, `contract_registry`, `htil_ask`, `htil_answer`, `htil_escalate`, `htil_sweep`, `htil_queue`, `actions_work_order_open`, and `actions_work_order_claim`. Further tools are registered only under config checks, including batch events, event acks, consumer tools, event attestation, aggregate lease, verdicts, gate precedent, diff risk, failure modes, phase entry, programme tools, loop dependencies, subgraphs, loop budgets, replay, health, retention, event stream, and outbox tools. The seen source ends inside the `capability_route` registration, so its handler and later registrations are not described here.

## Contracts

A bare surface or `null` caller is normalised to `isOperator: false`. For object callers, `isOperator` is `claimsOperator && !isGuestSurface(callerSurface)`. If `caller.fabric` is present, `gateFabricTools(server, fabricAttribution.operations)` is called; if `substrate.dataplane !== null`, `gateDataplaneCalls(server, substrate.dataplane, callerSurface ?? "unattributed")` is called before the tool registrations shown.

Handlers derive writer and surface values from `callerSurface`, `isOperator`, and helper results rather than accepting caller arguments as authority where the code overrides them, for example `memory_write` passes `writer: memoryToolWriter(callerSurface, surface)` and `events_emit` passes `surface: attribution.surface`. Multiple handlers return `refusal(...)`, `{ ...json(body), isError: true }`, or tool-specific refusal objects for invalid profiles, claimed surfaces outside the token surface, repo or graph scope refusals, missing index configuration, disabled config flags, operator-only actions, reserved emit payloads, bridge blocks, fence refusals, and boundary errors. `memory_search` refuses `include_expired` when `!isOperator`. `memory_receipt_verify` refuses unless exactly one of `receipt_id` or `memory_id` is supplied. `checkpoint_verify`, `memory_verify`, and `memory_provenance` catch `CheckpointVerifyError` or `MemoryVerifyError`, redact the message, truncate it to 400 characters, and return a refusal; other errors are rethrown. Several graph handlers call `substrate.scopedGraphRefusal` before `substrate.getGraph`, and return `text("No graph ...")` when no graph is found.

Some tools are registered but answer typed disabled refusals in the handler, such as `session_context` when `!substrate.config.briefSessions` and `session_snapshot` when `!substrate.config.sessionSnapshot`; others are only registered when their config gate passes. `events_dead_letter_list` and `events_dead_letter_replay` return `json(DEAD_LETTER_REFUSED)` for non-operators without `isError` in the seen code.

## Connections

The file depends on `McpServer` from `@​modelcontextprotocol/sdk/server/mcp.js`, `z` from `zod`, `randomUUID` from `node:crypto`, constants from `@​substrate/observability` and `@​substrate/corpus`, the injected `Substrate` service from `packages/mcp-server/src/service.ts`, and many sibling modules under `packages/mcp-server/src` for briefs, steering, loop graphs, fabric, dataplane hooks, memory, redaction, session context, session snapshots, railway types, skills, worktrees, recall, huddles, consumer lag, and loop state. It also imports frontier and health functions from `packages/graph/src/frontier.ts`.

## Review notes

Check that new tools are registered after the fabric and dataplane gate calls, use underscore tool names, and receive caller identity from `callerSurface` or `memoryToolWriter` rather than from arguments. Check whether a feature should be conditionally registered or registered with a disabled refusal, since both patterns appear. Check every refusal branch for the intended shape and `isError` flag, especially the dead-letter operator refusal. Check redaction on verify-style replies, scope refusal ordering before data reads, operator checks before writes or reads of parked events, and config checks inside handlers such as `graph_state_as_of`, `htil_ask`, `htil_answer`, `htil_escalate`, and `htil_sweep`.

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
