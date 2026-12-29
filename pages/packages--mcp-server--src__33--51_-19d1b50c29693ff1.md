<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/51)","sourcesHash":"0b0f912e11bcd0aa0a9ee10b25b8a10e7281711aa8142cad88d1df704835b53e","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These files implement loop planning, transition deduplication, truth fallback, brief and writeback rendering, workbook storage, and MCP request attribution and gating under `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor`, and `createFencedTransitionExecutor`; the fenced factory internally creates the unfenced executor. `packages/mcp-server/src/loop-truth.ts` exports `FrontierLike`, `FrontierCacheHint`, `FrontierSource`, `ResolveFrontierInput`, `ResolveFrontierResult`, `resolveFrontier`, `GateState`, `SteeringGateReason`, `SteeringActionGateInput`, `SteeringActionGateResult`, `steeringActionGate`, `FallbackSource`, `FallbackResult`, and `fallbackChain`. `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `driftFindingToBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition`, and `ultrathinkToLoopTransition`.

`packages/mcp-server/src/loop-wave-plan.ts` exports `WaveNode`, `WaveEdge`, `WavePlanResult`, `planWaves`, `FrontierPosition`, `frontierPosition`, `RecordedPhaseDuration`, `DurationHistory`, `NodeCostEstimate`, `WaveEstimate`, `WaveMakespanEstimate`, `WaveEstimateOptions`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`; `frontierPosition` and `predictedMakespan` call `planWaves`. `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveEdge` and `WaveNode` and exports `isLoopWavesEnabled`, `LoopWaveWireDeps`, `PlanWavesGatedResult`, and `planWavesGated`, which calls `planWaves`.

`packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookRule`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `RedactionScan`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with camel-case and snake-case put/get/list methods. `packages/mcp-server/src/loop-writeback.ts` exports `GateEvidence`, `WritebackInput`, `LessonWriteback`, `buildWriteback`, `ShipChecklistInput`, `ShipChecklist`, and `shipChecklist`. `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `Attribution`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, and `refusal`; `claimAttribution` calls `attributedSurface`. `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`. `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and `handleMcp`.

## Contracts

In `packages/mcp-server/src/loop-transition-executor.ts`, `execute` returns a stored result without calling `fn` again; if `fn` throws, the exception propagates and nothing is stored. Insertion evicts oldest entries while size exceeds the normalized capacity; a cache hit does not reinsert the key. `executeFenced` calls `fence` before consulting the cache on every call, returns `{ ok: false, refusal }` without calling `fn` on refusal, and otherwise delegates to `execute`.

In `packages/mcp-server/src/loop-truth.ts`, `resolveFrontier` uses the cache only when it is non-null, not stale, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. Its destructuring does not use `nowMs`. `steeringActionGate` uses truth for missing hints and for negative or over-limit ages, and otherwise uses the hint. Boolean gate states pass through; string states are blocked when the trimmed lowercase value is `blocked`, `closed`, `denied`, `paused`, or `refused`. `fallbackChain` awaits sources in order, skips thrown errors and `null`/`undefined`, returns other falsy values, and returns `null` after all misses.

In `packages/mcp-server/src/loop-ultrathink-feed.ts`, non-array findings render as unknown, any malformed count makes every listed count unknown, zero total renders a no-drift line, and views are sorted by trimmed name with blank names replaced by `unknown`. `ultrathinkToLoopTransition` copies input fields, sets actor `ultrathink-feed`, empty `evidence_refs`, schema version `"1"`, current ISO time, and `inferred: true`.

In `packages/mcp-server/src/loop-wave-plan.ts`, `planWaves` ignores non-string or empty node ids, dangling edges, and duplicate edges; it layers nodes by Kahn ordering with sorted waves and returns one cycle with the first id repeated when placement is incomplete. `frontierPosition` returns `wave: -1` and `waveCount: 0` for absent nodes or cyclic plans. `estimateNodeCost` returns `costMs: null` and `provisional: true` when no usable finite count and `p50Ms` exist. `predictedMakespan` uses the maximum node cost per wave, sums waves, and makes the whole result provisional when any wave is provisional, cyclic, or empty. `estimateErrorMs` returns `null` unless both sides are finite numbers.

In `packages/mcp-server/src/loop-wave-wire.ts`, a disabled flag returns `{ planned: false, waves: [] }` without calling `execute`; a cycle returns `{ planned: false, cycle }` without calling `execute`; otherwise waves execute sequentially when `execute` is supplied.

In `packages/mcp-server/src/loop-workbook-registry.ts`, digests must match `/^[0-9a-f]{64}$/`. `putWorkbook` rejects non-`Uint8Array` input, digest mismatch, and content altered by `scanWorkbook`, then verifies stored bytes after `putIfAbsent`. `getWorkbook` rejects malformed digests, missing entries, and stored bytes whose digest differs. `InMemoryWorkbookDriver` copies bytes on put and read. `PostgresWorkbookDriver` inserts with `ON CONFLICT DO NOTHING` and wraps driver failures as `WorkbookError` with rule `io`.

In `packages/mcp-server/src/loop-writeback.ts`, `buildWriteback` joins node outcome, optional rework causes, and gate evidence, passes the joined text through `redact`, and reports the increase in redaction-marker count, floored at zero. `shipChecklist` is `ok` only when neither `writeback` nor `recall-pack` is missing.

In `packages/mcp-server/src/mcp-attribution.ts`, `memoryToolWriter` ignores its second argument and returns the caller surface or `unknown`. `attributedSurface` refuses differing supplied surfaces for swarm callers and `substrate`, and otherwise prefers supplied, then caller, then `claude-code`. `claimAttribution` additionally refuses a non-null caller claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>` with the agent derived from the surface, replica matching `SWARM_REPLICA_PATTERN`, and exact graph equality.

In `packages/mcp-server/src/mcp-fabric-grants.ts`, `bridgeBlock` returns `null` when the caller is tokened or bridge surfaces are undefined; for untokened callers it always refuses handoffs and refuses emit/claim as tokened bridge surfaces. `gateFabricTools` wraps both `registerTool` and the `tool` alias so ungranted names return an `operation-not-granted` error without invoking the handler.

In `packages/mcp-server/src/mcp-http.ts`, `handleMcp` rejects non-POST with 405, rejects declared bodies over `DOCS_MAX_BODY_BYTES` with 413 before reading, and processes guest refusal, repo-scope declaration, batch admission, guest metering, live-batch preparation, and audit before creating a per-request server and transport. `sendLiveFault` maps `LiveSessionBoundaryError` and `ZodError` to caller-visible refusals and maps other throws to an internal-error reply with a generated correlation id written to stderr.

## Connections

`packages/mcp-server/src/loop-transition-executor.ts` imports fence types from `packages/mcp-server/src/loop-admission.ts`. `packages/mcp-server/src/loop-truth.ts` imports the `Frontier` type from `packages/graph/src/frontier.ts`. `packages/mcp-server/src/loop-ultrathink-feed.ts` imports event types from `packages/mcp-server/src/loop-event.ts`. `packages/mcp-server/src/loop-wave-wire.ts` imports `envFlag` and the planner. `packages/mcp-server/src/loop-workbook-registry.ts` imports `SQL` from `bun`, redaction helpers, and `sha256Digest`. `packages/mcp-server/src/loop-writeback.ts` imports `redact`. `packages/mcp-server/src/mcp-attribution.ts` imports surface helpers from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/mcp-http.ts` imports SDK transport types, admission, observability, route policy, repo scope, service, guest, identity, HTTP I/O, and receipt modules; imported implementations not shown here are not described.

## Review notes

Check cache-eviction order and capacity normalization when changing `packages/mcp-server/src/loop-transition-executor.ts`, especially whether hits remain non-refreshing. Check hint-age boundaries and blocked-state matching in `packages/mcp-server/src/loop-truth.ts`. Check unknown-versus-clean rendering in `packages/mcp-server/src/loop-ultrathink-feed.ts`. Check deterministic sorting, dangling-edge handling, cycle output, and provisional-cost propagation in `packages/mcp-server/src/loop-wave-plan.ts`. Check flag-off and cycle paths never execute waves in `packages/mcp-server/src/loop-wave-wire.ts`. Check digest verification after both put and read in `packages/mcp-server/src/loop-workbook-registry.ts`. Check redaction-marker counting against markers already present in raw input in `packages/mcp-server/src/loop-writeback.ts`. Check attribution precedence separately for swarm, `substrate`, other tokened, and anonymous callers in `packages/mcp-server/src/mcp-attribution.ts`. Check both registration paths remain gated in `packages/mcp-server/src/mcp-fabric-grants.ts`. Check ordering of size, guest, scope, admission, metering, audit, and dispatch steps in `packages/mcp-server/src/mcp-http.ts`.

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
