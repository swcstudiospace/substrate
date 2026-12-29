<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/50)","sourcesHash":"3db05f4f1b9f235630476c7d7281038986cc5f4c35056800a3b55432dd067d9a","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (32/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides pure loop-planning, truth, feed, and write-back helpers plus workbook storage and the MCP attribution, grant-gating, and HTTP entry points.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor`, and `createFencedTransitionExecutor`; within the given source, `createFencedTransitionExecutor` calls `createTransitionExecutor`, and its `executeFenced` calls the supplied `fence` before delegating to `execute`.
- `packages/mcp-server/src/loop-truth.ts` exports `FrontierLike`, `FrontierCacheHint`, `FrontierSource`, `ResolveFrontierInput`, `ResolveFrontierResult`, `resolveFrontier`, `GateState`, `SteeringGateReason`, `SteeringActionGateInput`, `SteeringActionGateResult`, `steeringActionGate`, `FallbackSource`, `FallbackResult`, and `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `driftFindingToBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition`, and `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `WaveNode`, `WaveEdge`, `WavePlanResult`, `planWaves`, `FrontierPosition`, `frontierPosition`, `RecordedPhaseDuration`, `DurationHistory`, `NodeCostEstimate`, `WaveEstimate`, `WaveMakespanEstimate`, `WaveEstimateOptions`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`; `frontierPosition` and `predictedMakespan` call `planWaves`, and `predictedMakespan` calls `estimateNodeCost` and `estimateErrorMs`.
- `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveEdge` and `WaveNode` and exports `isLoopWavesEnabled`, `LoopWaveWireDeps`, `PlanWavesGatedResult`, and `planWavesGated`, which calls `isLoopWavesEnabled`, `planWaves`, and, when supplied, `deps.execute`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookRule`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `RedactionScan`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with `putWorkbook`/`getWorkbook`/`listWorkbooks` and `put_workbook`/`get_workbook`/`list_workbooks` aliases.
- `packages/mcp-server/src/loop-writeback.ts` exports `GateEvidence`, `WritebackInput`, `LessonWriteback`, `buildWriteback`, `ShipChecklistInput`, `ShipChecklist`, and `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `Attribution`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, and `refusal`; `claimAttribution` calls `attributedSurface`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and `handleMcp`, which calls `createMcpServer` and the imported admission, preparation, audit, and dispatch helpers.

## Contracts

- `execute` returns a stored result without re-running `fn` when the key exists; a throw from `fn` propagates and stores nothing. Insertion evicts oldest keys while size exceeds capacity. `executeFenced` evaluates `fence()` on every call, returns `{ ok: false, refusal }` without running `fn` when refused, and otherwise returns `{ ok: true, value }`.
- `resolveFrontier` uses the cache only when it is non-null, not stale, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth for missing hint state/age and for age outside that range, otherwise uses the hinted state; `gateAllows` passes booleans through and rejects trimmed lower-case `blocked`, `closed`, `denied`, `paused`, and `refused`. `fallbackChain` skips throwing or null/undefined sources and returns the first other value, including falsy values, or `null`.
- `driftFindingToBrief` renders unknown for non-array or malformed-count findings, an explicit no-drift line only when total count is zero, and sorts views by normalized name. `ultrathinkToLoopTransition` stamps actor `ultrathink-feed`, empty `evidence_refs`, schema version `"1"`, and `inferred: true`.
- `planWaves` ignores non-string or unknown endpoints, collapses duplicate nodes/edges, sorts each wave, and returns `{ ok: false, cycle }` when nodes remain unplaced. `estimateNodeCost` returns `costMs: null` and `provisional: true` without a usable recorded `p50Ms`; `predictedMakespan` makes the whole result provisional when any wave is provisional, cyclic, or empty, uses per-wave maxima, and computes errors only as `predicted - actual` when both sides are finite numbers.
- `planWavesGated` returns `{ planned: false, waves: [] }` when the flag is off, `{ planned: false, cycle }` for a cycle, and awaits `execute` once per wave in order when supplied.
- `WorkbookRegistry.putWorkbook` rejects a malformed digest, a digest that is not the SHA-256 of the bytes, or a scan that would alter the decoded text, then verifies stored bytes after `putIfAbsent`. `getWorkbook` rejects malformed, missing, or digest-mismatching stored bytes. Drivers copy bytes in and out; the Postgres driver inserts with `ON CONFLICT DO NOTHING` and contains no update or delete statement in the given source.
- `buildWriteback` joins outcome, optional rework causes, and gate verdict, passes the joined text through `redact`, and counts only markers added beyond those already in the raw text. `shipChecklist` is `ok` only when both flags are present.
- `memoryToolWriter` ignores its second argument and returns `callerSurface ?? "unknown"`. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` callers, otherwise prefers supplied, then caller, then `claude-code`. `claimAttribution` additionally refuses claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>` matching the surface-derived agent and the claim graph. `bridgeBlock` only restricts untokened callers when `bridgeSurfaces` is defined. `gateFabricTools` wraps both `registerTool` and `tool` handlers and returns an `operation-not-granted` error reply for ungranted names.
- `handleMcp` accepts only `POST`, rejects an over-limit declared body before reading it, then applies guest, repo-scope, budget, tenant-meter, live-preparation, and audit checks before creating a per-request server and transport.

## Connections

- `packages/mcp-server/src/loop-transition-executor.ts` imports fence types from `packages/mcp-server/src/loop-admission.ts`; `packages/mcp-server/src/loop-truth.ts` imports `Frontier` from `packages/graph/src/frontier.ts`; `packages/mcp-server/src/loop-ultrathink-feed.ts` imports types from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-wave-wire.ts` depends on `packages/mcp-server/src/env-flag.ts` and `packages/mcp-server/src/loop-wave-plan.ts`. `packages/mcp-server/src/loop-workbook-registry.ts` depends on Bun `SQL`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/blob-store.ts`. `packages/mcp-server/src/loop-writeback.ts` depends only on `packages/mcp-server/src/redact.ts` in the given source.
- `packages/mcp-server/src/mcp-attribution.ts` and `packages/mcp-server/src/mcp-fabric-grants.ts` depend on `packages/mcp-server/src/types.ts`, with the latter also using the MCP SDK server type. `packages/mcp-server/src/mcp-http.ts` depends on the MCP SDK transports/types, `node:crypto`, `node:http`, `zod`, and sibling admission, steering, server, observability, route-policy, repo-scope, service, guest, dataplane, and HTTP I/O modules.

## Review notes

- Check that failure, refusal, and provisional paths still store or return nothing precise-looking: executor throws, fence refusals, fallback misses, drift unknowns, wave cycles, cost `null`s, and workbook typed errors.
- Check boundary comparisons in `resolveFrontier`, `steeringActionGate`, capacity eviction, digest/format validation, and session parsing.
- Check ordering changes in `handleMcp` and `gateFabricTools`, especially anything moved after dispatch, audit, or handler registration.
- Check that sorting, copying, and immutability are preserved in wave planning, workbook drivers, and feed rendering.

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

- `packages/mcp-server/src/loop-transition-executor.ts`
- `packages/mcp-server/src/loop-truth.ts`
- `packages/mcp-server/src/loop-ultrathink-feed.ts`
- `packages/mcp-server/src/loop-wave-plan.ts`
- `packages/mcp-server/src/loop-wave-wire.ts`
- `packages/mcp-server/src/loop-workbook-registry.ts`
- `packages/mcp-server/src/loop-writeback.ts`
- `packages/mcp-server/src/mcp-attribution.ts`
- `packages/mcp-server/src/mcp-fabric-grants.ts`
- `packages/mcp-server/src/mcp-http.ts`
