<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/52)","sourcesHash":"38f75297ce5cba02571a34c0b9f4acda52acb4bf00c4700f033dc4f78a25fd18","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/mcp.ts"]} -->
# packages/mcp-server/src (34/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/mcp.ts` creates an MCP server whose registered tools delegate caller-attributed operations to a `Substrate` instance.

## Interface

Exported names in this portion are `McpCaller` and `createMcpServer(substrate, caller, context?)`, which returns an `McpServer`. `McpCaller` carries `surface`, `isOperator`, optional `tokenedSurfaces`, optional `fabric` attribution (`principalId`, `credentialId`, `operations`), and optional `anonymousSteering` (`"confined"` or `"steering-calls"`). `caller` may also be a bare `Surface` or `null`; `context` may carry `preparedLiveDispatch`. No caller of `createMcpServer` is shown in this portion.

Unconditionally registered tools include `memory_brief`, `session_context`, `session_snapshot`, `memory_write`, `memory_feedback`, `memory_search`, `memory_bank_link`, `memory_bank_list`, `memory_recall`, `recall_phase_scoped`, `memory_pending`, `checkpoint_verify`, `memory_verify`, `memory_receipt_verify`, `memory_provenance`, `session_checkpoint`, `session_rollback_plan`, `session_rollback_commit`, and `events_emit`.

Further tools are registered only under substrate config gates: `events_emit_batch` (`eventBatch`); `events_ack`/`events_acks` (`eventAck`); consumer tools (`consumers`); `events_attest` (`eventSign`); `aggregate_lease` (`aggregateLease !== "off"`); verdict, gate-precedent, diff-risk, failure-mode, phase-entry, programme, loop-dependency, subgraph, loop-budget, loop-replay, and loop-health tools under their corresponding flags.

## Contracts

A bare-surface or `null` caller is normalised to `isOperator: false`. For object callers, `isOperator` is forced false when `isGuestSurface(callerSurface)` holds. Server instructions are set only when `substrate.dataplane` is non-null and the caller is neither guest nor `ANONYMOUS_SURFACE`. When `fabric` attribution is present, `gateFabricTools(server, operations)` runs; when the dataplane exists, `gateDataplaneCalls` runs for every registration.

Handlers commonly map failures to `refusal(...)` or to `{ ...json(body), isError: true }`; `liveReply` also maps results with `status === "refused"` and `LiveSessionBoundaryError` to error replies, and rethrows other exceptions. `memory_brief` refuses unknown profiles via `parseBriefProfile`, refuses cross-surface claims via `surfaceClaimRefusal`, applies `scopedBriefRefusal`, strips trace fields from live invocation args, and returns `not_modified` structured content when `briefConditional` reports a match. `session_context` and `session_snapshot` answer their disabled-config refusal before the null-caller refusal, then parse arguments and apply scope checks. `memory_search` refuses `include_expired` for non-operators before searching, refuses a missing `query` when neither paged search nor `subject_prefix` applies, and converts `InvalidSearchError` to a refusal. `checkpoint_verify`, `memory_verify`, and `memory_provenance` redact results with `redactValue` and truncate redacted typed errors to 400 characters. `memory_receipt_verify` refuses unless exactly one of `receipt_id`/`memory_id` is given. The rollback tools share `rollbackCaller()`, which can refuse via `attributedSurface` or `bridgeBlock`. `events_emit` checks attribution, bridge blocking, `reservedEmitRefusal`, scoped write refusal, and the lease-fence check before calling `substrate.emit`; batch emit repeats those checks per event and returns `failed_index` on the first failure before calling `emitBatch`.

## Connections

This portion depends on `McpServer` from the MCP SDK, `zod` schemas, and the injected `Substrate`, whose methods provide briefs, memory operations, checkpoint/rollback operations, event emission, and numerous `*Reply` handlers. It also uses local helpers including `parseBriefProfile`, `chainBriefTrace`, `surfaceClaimRefusal`, `memoryToolWriter`, `attributedSurface`, `bridgeBlock`, `gateFabricTools`, `gateDataplaneCalls`, `dataplaneInstructions`, `redact`, `redactValue`, `isPagedSearch`, and the steering live-dispatch helpers.

## Review notes

Check caller normalisation first, especially guest operator stripping and null-surface behaviour per tool. Verify the ordering of config gates, auth refusals, parsing, surface-claim checks, scoped refusals, and substrate calls. Confirm conditional registrations match their config flags, refusal bodies consistently set `isError` where expected, redaction is applied to verify/rollback outputs, `memory_brief` keeps trace data out of live args and the etag text, and batch emit cannot reach `emitBatch` after any per-event refusal.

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
