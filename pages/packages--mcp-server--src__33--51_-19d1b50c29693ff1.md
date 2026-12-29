<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/51)","sourcesHash":"3db05f4f1b9f235630476c7d7281038986cc5f4c35056800a3b55432dd067d9a","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides loop planning, idempotency, truth-resolution and rendering helpers, a digest-addressed workbook store, and MCP attribution, gating and HTTP dispatch.

## Interface

No external callers are shown in the supplied sources; the relationships below are internal calls visible in the code.

- `packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor` and `createFencedTransitionExecutor`; the fenced executor wraps the plain executor.
- `packages/mcp-server/src/loop-truth.ts` exports `FrontierLike`, `FrontierCacheHint`, `FrontierSource`, `ResolveFrontierInput`, `ResolveFrontierResult`, `resolveFrontier`, `GateState`, `SteeringGateReason`, `SteeringActionGateInput`, `SteeringActionGateResult`, `steeringActionGate`, `FallbackSource`, `FallbackResult` and `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `driftFindingToBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition` and `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `WaveNode`, `WaveEdge`, `WavePlanResult`, `planWaves`, `FrontierPosition`, `frontierPosition`, `RecordedPhaseDuration`, `DurationHistory`, `NodeCostEstimate`, `WaveEstimate`, `WaveMakespanEstimate`, `WaveEstimateOptions`, `estimateNodeCost`, `estimateErrorMs` and `predictedMakespan`; `frontierPosition` and `predictedMakespan` call `planWaves`.
- `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveEdge` and `WaveNode`, and exports `isLoopWavesEnabled`, `LoopWaveWireDeps`, `PlanWavesGatedResult` and `planWavesGated`, which calls `planWaves` and an optional injected `execute`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookRule`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `RedactionScan`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver` and `WorkbookRegistry` with camel-case and snake-case put/get/list methods.
- `packages/mcp-server/src/loop-writeback.ts` exports `GateEvidence`, `WritebackInput`, `LessonWriteback`, `buildWriteback`, `ShipChecklistInput`, `ShipChecklist` and `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `Attribution`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal` and `refusal`; `claimAttribution` calls `attributedSurface`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and `handleMcp`, and contains the non-exported `StatelessHttpTransport`.

## Contracts

- `execute` in `packages/mcp-server/src/loop-transition-executor.ts` returns a stored result without calling `fn` when the key exists; otherwise it calls `fn`, stores the result, then evicts oldest `Map` entries while size exceeds the normalized capacity. If `fn` throws, no store occurs. `executeFenced` calls `fence()` before delegating; a non-ok decision returns `{ ok: false, refusal }` without calling the executor.
- `resolveFrontier` in `packages/mcp-server/src/loop-truth.ts` uses the cache only when it is non-null, not stale, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth for missing or out-of-range hints and the hint otherwise, applying `gateAllows` to the effective state; boolean states pass through and strings are blocked when their trimmed lowercase form is `blocked`, `closed`, `denied`, `paused` or `refused`. `fallbackChain` awaits sources in order, skips throws and `null`/`undefined`, and otherwise returns the first value, including falsy values.
- `driftFindingToBrief` in `packages/mcp-server/src/loop-ultrathink-feed.ts` returns an unknown section for non-array findings or any malformed count, an explicit no-drift section when total count is zero, and otherwise sorted per-view lines. `ultrathinkToLoopTransition` constructs an event with actor `ultrathink-feed`, empty `evidence_refs`, schema version `"1"`, current ISO time, `inferred: true`, and a derived key truncated to 128 characters.
- `planWaves` in `packages/mcp-server/src/loop-wave-plan.ts` ignores non-string or unknown endpoints, collapses duplicate nodes and edges, sorts waves and successors, returns Kahn layers, or returns one cycle with the first node repeated. `frontierPosition` returns `wave: -1` and `waveCount: 0` for absent or cyclic cases while still computing dependency and global done/pending counts. Estimators return `costMs: null` and provisional labels for missing or unusable history; any provisional wave makes `predictedMakespanMs` null.
- `putWorkbook` in `packages/mcp-server/src/loop-workbook-registry.ts` rejects malformed digests, non-`Uint8Array` input, digest mismatch and a redaction scan that would change the decoded text, then verifies stored bytes after `putIfAbsent`. `getWorkbook` throws typed errors for malformed digest, absence and digest mismatch. Both drivers copy bytes on put and read; the Postgres driver uses `ON CONFLICT DO NOTHING` and exposes no update or delete method.
- `memoryToolWriter` in `packages/mcp-server/src/mcp-attribution.ts` ignores its second argument and returns the caller surface or `"unknown"`. `attributedSurface` refuses differing supplied surfaces for swarm and `substrate` callers; other callers use supplied, then caller, then `claude-code`. `claimAttribution` additionally refuses claiming as a different swarm surface. `swarmSessionRefusal` validates agent, replica pattern and graph suffix separately.
- `gateFabricTools` in `packages/mcp-server/src/mcp-fabric-grants.ts` replaces `registerTool` and `tool` handlers so ungranted names return an `operation-not-granted` error object without invoking the original handler.
- `handleMcp` in `packages/mcp-server/src/mcp-http.ts` rejects non-POST with 405, rejects declared bodies over the imported limit with 413, and sequentially applies guest, repo-scope, admission, guest-meter, live-preparation and audit checks before creating a fresh server and transport for dispatch.

## Connections

- `packages/mcp-server/src/loop-transition-executor.ts` imports fence types from `packages/mcp-server/src/loop-admission.ts`.
- `packages/mcp-server/src/loop-truth.ts` imports `Frontier` from `packages/graph/src/frontier.ts`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` imports types from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-wave-wire.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and the planner from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` imports `SQL` from `bun`, redaction helpers from `packages/mcp-server/src/redact.ts`, and `sha256Digest` from `packages/mcp-server/src/blob-store.ts`.
- `packages/mcp-server/src/loop-writeback.ts` imports `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/mcp-attribution.ts` imports surface helpers from `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/mcp-fabric-grants.ts` imports MCP and surface types.
- `packages/mcp-server/src/mcp-http.ts` imports the streamable HTTP transport and types from the MCP SDK, `ZodError` from `zod`, and helpers from `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/mcp.ts`, `packages/mcp-server/src/observe.ts`, `packages/mcp-server/src/route-policy.ts`, `packages/mcp-server/src/repo-scope.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/http-io.ts`, plus dataplane identity modules and steering-tool types.

## Review notes

- Check eviction and capacity normalization, fence-before-dedup ordering, freshness boundary comparisons, cycle determinism, provisional-cost propagation, post-put verification, attribution precedence, wrapper coverage for both registration paths, and the ordering of every refusal check before transport dispatch.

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
