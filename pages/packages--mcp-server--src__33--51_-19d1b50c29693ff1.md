<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/51)","sourcesHash":"6072be7c04bbfbe139e4a23c8d1677597e8a0ed18a64bf896ef15cf12cd36253","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop-planning, caching and rendering helpers together with the MCP HTTP entry point, caller attribution and tool gating.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts`: `createTransitionExecutor` returns a `TransitionExecutor.execute(key, fn)`; `createFencedTransitionExecutor` returns `executeFenced(key, fence, fn)` returning `FencedTransitionResult`. Types: `TransitionExecutorOptions`, `TransitionExecutor`, `FencedTransitionExecutor`.
- `packages/mcp-server/src/loop-truth.ts`: `resolveFrontier`, `steeringActionGate`, `fallbackChain`, with `FrontierCacheHint`, `ResolveFrontierInput`/`Result`, `SteeringActionGateInput`/`Result`, `FallbackSource`/`Result`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts`: `driftFindingToBrief` and `ultrathinkToLoopTransition`, with `DriftBriefInput`/`DriftBrief`, `DriftFindingInput`, `UltrathinkTransitionInput`, `InferredLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts`: `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, `predictedMakespan`, with `WaveNode`, `WaveEdge`, `WavePlanResult`, `FrontierPosition`, `DurationHistory` and estimate result types.
- `packages/mcp-server/src/loop-wave-wire.ts`: `isLoopWavesEnabled`, `planWavesGated`, `LoopWaveWireDeps`, `PlanWavesGatedResult`; re-exports `WaveNode`/`WaveEdge`.
- `packages/mcp-server/src/loop-workbook-registry.ts`: `WorkbookRegistry` with `putWorkbook`/`getWorkbook`/`listWorkbooks` and `put_workbook`/`get_workbook`/`list_workbooks` aliases, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, `WorkbookError`, `WORKBOOK_DIGEST_RE`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`.
- `packages/mcp-server/src/loop-writeback.ts`: `buildWriteback`, `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts`: `memoryToolWriter`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `swarmSessionRefusal`, `text`, `json`, `refusal`, `SWARM_REPLICA_PATTERN`.
- `packages/mcp-server/src/mcp-fabric-grants.ts`: `bridgeBlock`, `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts`: `handleMcp`, `elevationOperation`. Within the shown code, `planWavesGated`, `frontierPosition` and `predictedMakespan` call `planWaves`; `predictedMakespan` calls `estimateNodeCost` and `estimateErrorMs`; `createFencedTransitionExecutor` wraps `createTransitionExecutor`. No other callers are shown.

## Contracts

- `execute` returns a stored result without re-running `fn`; if `fn` throws, nothing is stored. Insertion evicts oldest entries while size exceeds the normalised capacity; a hit does not change `Map` order. `executeFenced` calls `fence()` before lookup on every call; a refusal returns `{ok:false, refusal}` and runs and stores nothing.
- `resolveFrontier` uses the hint only when non-null, not `stale`, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth for missing or out-of-range hints; `gateAllows` returns booleans directly and rejects strings trimming/case-folding to `blocked`, `closed`, `denied`, `paused` or `refused`. `fallbackChain` awaits sources in order, skips throws and `null`/`undefined`, returns the first other value including falsy values, else `null`.
- `driftFindingToBrief` sorts by trimmed view name; non-array findings and any non-finite/negative count produce `unknown` wording, zero total produces a no-drift line. `ultrathinkToLoopTransition` always sets `inferred: true`, actor `ultrathink-feed`, empty `evidence_refs`, and a sanitised key truncated to 128 characters.
- `planWaves` ignores non-string or unknown endpoints, collapses duplicate nodes/edges, sorts each wave, and returns `{ok:false, cycle}` with the first id repeated when nodes remain unplaced. `frontierPosition` gives `wave:-1, waveCount:0` for absent or cyclic cases. Estimators return `costMs:null` with `provisional:true` for missing/unusable history, cyclic or empty plans; a wave prediction is the maximum node cost and the makespan is the wave sum.
- `planWavesGated` returns `{planned:false, waves:[]}` when the flag is off without calling `execute`; on a cycle it returns `{planned:false, cycle}`; otherwise it awaits `execute` once per wave in order.
- `WorkbookRegistry.putWorkbook` validates digest format and equality with the SHA-256 of the bytes, refuses when `scanWorkbook` would change the decoded text, then re-reads and re-checks the stored digest. `getWorkbook` throws `not_found` for absence and `corrupt` on digest mismatch. Both drivers copy bytes on put and read; `PostgresWorkbookDriver` inserts with `ON CONFLICT DO NOTHING` and wraps driver failures as `WorkbookError` rule `io`.
- `buildWriteback` joins node/outcome, optional rework causes and gate verdict, passes the whole string through `redact`, and reports the increase in redaction markers. `shipChecklist` is `ok` only when both inputs are true.
- `memoryToolWriter` ignores its second argument and falls back to `"unknown"`. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` tokens; otherwise supplied, token, then `claude-code` wins. `claimAttribution` additionally refuses claiming as another swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>` with replica matching `SWARM_REPLICA_PATTERN`.
- `bridgeBlock` applies only to untokened callers when `bridgeSurfaces` is given; handoffs are always refused for such callers. `gateFabricTools` wraps both `registerTool` and the `tool` alias, returning an `operation-not-granted` error result without invoking the handler for ungranted names.
- `handleMcp` rejects non-POST with 405, rejects a declared body over the limit with 413 before reading, then in order: guest refusal, undeclared-tool refusal under repo scope, `admitBatch`, guest meter, live-batch preparation, audit, operator elevation, and dispatch via a fresh server and `StatelessHttpTransport` per request. Live preparation/audit failures are converted per batch element by `liveBatchRefusal`/`sendLiveFault`.

## Connections

`loop-transition-executor.ts` imports fence types from `loop-admission.ts`. `loop-truth.ts` imports `Frontier` from `../../graph/src/frontier.ts`. `loop-ultrathink-feed.ts` imports types from `loop-event.ts`. `loop-wave-wire.ts` depends on `env-flag.ts` and `loop-wave-plan.ts`. `loop-workbook-registry.ts` uses `bun` `SQL`, `redact.ts` and `blob-store.ts`. `loop-writeback.ts` uses `redact.ts`. `mcp-attribution.ts` and `mcp-fabric-grants.ts` use `types.ts` and the MCP SDK server type. `mcp-http.ts` depends on the MCP SDK transport, `admission.ts`, `planning/steering-tools.ts`, `mcp.ts`, `observe.ts`, `route-policy.ts`, `repo-scope.ts`, `service.ts`, `guest-tenants.ts`, `dataplane/hooks/identity.ts`, `dataplane/features/identity/index.ts`, `http-io.ts` and `dataplane/server-receipts.ts`.

## Review notes

Check fence-before-cache ordering and that failures remain uncached; hint age boundaries and the blocked-state list; drift `unknown` versus zero-count rendering; deterministic sorting and cycle output in `planWaves`; provisional `null` propagation in estimators; digest, redaction and post-put verification in the workbook path; both registration paths in `gateFabricTools`; and refusal ordering, batch reply ids and per-request transport closure in `handleMcp`.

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
