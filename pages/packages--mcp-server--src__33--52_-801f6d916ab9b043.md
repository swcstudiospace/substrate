<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/52)","sourcesHash":"b5f4054fe0724bd739a35ada6328a9ab9309a69054a52bcdfb37857e004b8f14","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides loop planning and drift reporting, workbook storage, write-back assembly, and MCP caller attribution and request gating in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/loop-ultrathink-feed.ts`: `driftFindingToBrief(input)` renders a drift section string; `ultrathinkToLoopTransition(input)` builds an `InferredLoopTransition`. Exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts`: `planWaves(nodes, edges)`, `frontierPosition(nodes, edges, nodeId, doneNodeIds)`, `estimateNodeCost(node, history)`, `estimateErrorMs(predicted, actual)`, and `predictedMakespan(nodes, edges, history, options)`, with `WaveNode`, `WaveEdge`, `WavePlanResult`, `FrontierPosition`, `DurationHistory`, `NodeCostEstimate`, `WaveEstimate`, and `WaveMakespanEstimate`.
- `packages/mcp-server/src/loop-wave-wire.ts`: `isLoopWavesEnabled(env)` and async `planWavesGated(nodes, edges, deps)`, re-exporting `WaveNode`/`WaveEdge`. `deps` supplies `env` and optional `execute(wave)`.
- `packages/mcp-server/src/loop-workbook-registry.ts`: `WORKBOOK_DIGEST_RE`, `WorkbookError` with `WorkbookRule`, `workbookDigest(bytes)`, `assertWorkbookDigest(digest)`, `scanWorkbook(bytes)`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with `putWorkbook`/`getWorkbook`/`listWorkbooks` plus snake-case aliases.
- `packages/mcp-server/src/loop-writeback.ts`: `buildWriteback(input)` returning `LessonWriteback`, and `shipChecklist(input)` returning missing items.
- `packages/mcp-server/src/mcp-attribution.ts`: `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `swarmSessionRefusal`, `SWARM_REPLICA_PATTERN`, and reply helpers `text`, `json`, `refusal`.
- `packages/mcp-server/src/mcp-fabric-grants.ts`: `bridgeBlock(...)` and `gateFabricTools(server, operations)`, which wraps tool registration.
- `packages/mcp-server/src/mcp-http.ts`: `handleMcp(req, res, substrate, transportCaller, observability, claim, admission)` and `elevationOperation(call)`.

## Contracts

`driftFindingToBrief` trims or replaces blank `graphId`/`view` with `unknown`, sorts views, treats non-array `findings` or any non-finite/negative count as `unknown`, and renders `no drift` only when total count is `0`. `ultrathinkToLoopTransition` always sets `actor: "ultrathink-feed"`, `schema_version: "1"`, `evidence_refs: []`, `inferred: true`, and a graph/node/seq-derived idempotency key truncated to 128 characters.

`planWaves` deduplicates node ids and edges, ignores non-string or dangling edges, sorts each wave, returns earliest-wave layering, and returns `{ok:false, cycle}` with the first id repeated on cycles. `frontierPosition` returns `wave:-1, waveCount:0` for absent or cyclic cases. Cost estimation uses only finite `count>0` entries with finite non-negative `p50Ms`; otherwise `costMs` is `null` and `provisional:true`. Any provisional node makes its wave and the makespan provisional.

`planWavesGated` returns `{planned:false, waves:[]}` when disabled without calling `execute`; on cycles it returns the cycle without calling `execute`; otherwise it awaits `execute` sequentially per wave.

`WorkbookRegistry.putWorkbook` throws `WorkbookError` for malformed digest, non-`Uint8Array` input, digest mismatch, redaction-scan alteration, or post-put stored-bytes mismatch; `getWorkbook` throws for malformed digest, absence, or digest mismatch. Drivers copy bytes on put and read. `buildWriteback` redacts the joined lesson and counts only newly introduced markers. `shipChecklist` is `ok` only when both flags are true.

`memoryToolWriter` ignores its argument surface and returns the caller surface or `unknown`. `attributedSurface` refuses differing supplied surfaces for swarm or `substrate` callers; otherwise supplied, caller, then `claude-code` wins. `claimAttribution` additionally refuses claiming as another swarm surface. `gateFabricTools` intercepts both `registerTool` and `tool`, returning `operation-not-granted` without invoking ungranted handlers. `handleMcp` accepts only `POST`, rejects declared bodies over the limit before reading, and applies guest, repo-scope, admission, guest-meter, live-preparation, and audit checks before dispatch.

## Connections

The feed imports types from `packages/mcp-server/src/loop-event.ts`. The wire imports `envFlag` and `planWaves`. The registry imports `SQL` from `bun`, `sha256Digest` from `packages/mcp-server/src/blob-store.ts`, and redaction helpers from `packages/mcp-server/src/redact.ts`; write-back also imports only `redact`. Attribution imports surface helpers from `packages/mcp-server/src/types.ts`. HTTP handling depends on admission, observability, route policy, repo scope, guest tenants, identity hooks, live steering preparation, `createMcpServer`, and the SDK streamable-HTTP transport.

## Review notes

Check deterministic sorting and cycle output in wave planning, provisional propagation in estimates, and that gated execution remains sequential and unexecuted when disabled or cyclic. Verify workbook digest, copying, conflict, and post-write/read verification paths, and that redaction scans name rules without returning altered bytes. For attribution, test swarm, `substrate`, non-swarm, anonymous, and guest precedence separately, including swarm session parsing. For HTTP and fabric gating, verify both registration entry points are gated, refusals precede dispatch and audit handling, batch replies preserve request ids, and operator elevation requires the evaluated operation for every call.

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

- `packages/mcp-server/src/loop-ultrathink-feed.ts`
- `packages/mcp-server/src/loop-wave-plan.ts`
- `packages/mcp-server/src/loop-wave-wire.ts`
- `packages/mcp-server/src/loop-workbook-registry.ts`
- `packages/mcp-server/src/loop-writeback.ts`
- `packages/mcp-server/src/mcp-attribution.ts`
- `packages/mcp-server/src/mcp-fabric-grants.ts`
- `packages/mcp-server/src/mcp-http.ts`
