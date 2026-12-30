<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/52)","sourcesHash":"70a9b5037084913d64c18b5d09712e44d41e9ba8ff4962117af6cfef8f76c089","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop planning, truth-resolution, idempotency and rendering helpers, a digest-addressed workbook store, and the attribution, grant-gating and HTTP entry logic for MCP tool calls.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor` and `createFencedTransitionExecutor`; the fenced factory internally calls the unfenced one.
- `packages/mcp-server/src/loop-truth.ts` exports `FrontierLike`, `FrontierCacheHint`, `FrontierSource`, `ResolveFrontierInput`, `ResolveFrontierResult`, `resolveFrontier`, `GateState`, `SteeringGateReason`, `SteeringActionGateInput`, `SteeringActionGateResult`, `steeringActionGate`, `FallbackSource`, `FallbackResult` and `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `driftFindingToBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition` and `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `WaveNode`, `WaveEdge`, `WavePlanResult`, `planWaves`, `FrontierPosition`, `frontierPosition`, `RecordedPhaseDuration`, `DurationHistory`, `NodeCostEstimate`, `WaveEstimate`, `WaveMakespanEstimate`, `WaveEstimateOptions`, `estimateNodeCost`, `estimateErrorMs` and `predictedMakespan`; `frontierPosition` and `predictedMakespan` call `planWaves`.
- `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveEdge`/`WaveNode` and exports `isLoopWavesEnabled`, `LoopWaveWireDeps`, `PlanWavesGatedResult` and `planWavesGated`, which calls `planWaves` from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookRule`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `RedactionScan`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver` and `WorkbookRegistry` with `putWorkbook`/`getWorkbook`/`listWorkbooks` plus `put_workbook`/`get_workbook`/`list_workbooks` aliases delegating to them.
- `packages/mcp-server/src/loop-writeback.ts` exports `GateEvidence`, `WritebackInput`, `LessonWriteback`, `buildWriteback`, `ShipChecklistInput`, `ShipChecklist` and `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `Attribution`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal` and `refusal`; `claimAttribution` calls `attributedSurface`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and `handleMcp`, and defines the non-exported `StatelessHttpTransport`.

## Contracts

- In `packages/mcp-server/src/loop-transition-executor.ts`, `execute` returns the stored value when the key exists, otherwise calls `fn`, stores and returns its result; an exception from `fn` propagates before anything is stored. Capacity is normalised to a floored non-negative finite value or the default, and insertion evicts oldest `Map` keys while size exceeds capacity. `executeFenced` calls `fence()` before delegating to the executor on every call; a non-ok decision returns `{ ok: false, refusal }` without calling `fn`.
- In `packages/mcp-server/src/loop-truth.ts`, `resolveFrontier` uses the cache only when it is non-null, `stale` is false and `0 <​= ageMs <​= maxStaleMs`, otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth when the hinted state or age is nullish, or the age is negative or above `maxStaleMs`; string states `blocked`, `closed`, `denied`, `paused` and `refused` (trimmed, lowercased) disallow, and boolean states pass through as the allowed flag. `fallbackChain` awaits sources in order, skips thrown errors and `null`/`undefined`, returns the first remaining value (including `0`, `false` or `""`), and returns `null` when none remain.
- In `packages/mcp-server/src/loop-ultrathink-feed.ts`, `driftFindingToBrief` renders `unknown` when findings are not an array or any count fails the finite non-negative check; a zero total renders a no-drift line; otherwise it emits per-view lines sorted by trimmed view name. `ultrathinkToLoopTransition` always sets `inferred: true`, actor `ultrathink-feed`, empty `evidence_refs`, schema version `"1"` and a current ISO `wall_ts`.
- In `packages/mcp-server/src/loop-wave-plan.ts`, `planWaves` ignores non-string or empty node ids, duplicate ids/edges and edges whose endpoints are not both known nodes, sorts each wave and successors lexicographically, and returns `{ ok: false, cycle }` when nodes remain unplaced. `frontierPosition` returns `wave: -1, waveCount: 0` when planning fails or the node is absent, excludes self-edges and unknown predecessors from dependency counts, and counts `done`/`pending` over all known nodes. `estimateNodeCost` requires a positive finite count and finite non-negative `p50Ms`; otherwise the estimate is provisional with `costMs: null`. `predictedMakespan` makes the whole result provisional with null makespan when the graph is cyclic, empty, or any node is provisional; otherwise each wave cost is the maximum node cost and the makespan is the wave sum.
- In `packages/mcp-server/src/loop-wave-wire.ts`, when the flag is off `planWavesGated` returns `{ planned: false, waves: [] }` without planning or calling `execute`; when on, a cycle returns `{ planned: false, cycle }` without calling `execute`; otherwise waves are returned, and `execute` is awaited once per wave in order when supplied.
- In `packages/mcp-server/src/loop-workbook-registry.ts`, digests must match 64 lowercase hex characters. `putWorkbook` rejects non-`Uint8Array` input, digest/byte mismatch and redaction-scan alteration before storing, then re-reads and re-verifies the stored digest, throwing `WorkbookError` with rule `corrupt` on mismatch. `getWorkbook` throws `not_found` for missing bytes and `corrupt` when stored bytes do not hash to the digest, returning bytes only after verification. `PostgresWorkbookDriver` wraps driver failures as `WorkbookError` rule `io` and inserts with `ON CONFLICT DO NOTHING`; both drivers copy bytes on put and read.
- In `packages/mcp-server/src/loop-writeback.ts`, `buildWriteback` joins outcome, optional rework causes and gate verdict, passes the joined text through `redact`, and reports the increase in redaction markers over the raw text. `shipChecklist` is ok only when both flags are true.
- In `packages/mcp-server/src/mcp-attribution.ts`, `memoryToolWriter` ignores its second argument and returns the caller surface or `"unknown"`. `attributedSurface` refuses when a swarm or `substrate` caller supplies a different surface, and otherwise prefers supplied, then caller, then `"claude-code"`. `claimAttribution` additionally refuses a tokened caller claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>` with the agent derived from the surface, the replica matching `SWARM_REPLICA_PATTERN`, and the graph equal to the claim `graphId`.
- In `packages/mcp-server/src/mcp-fabric-grants.ts`, `bridgeBlock` returns null for tokened callers or when no bridge surface set is supplied, refuses every untokened handoff, and refuses untokened emit/claim naming a tokened bridge surface. `gateFabricTools` wraps both `registerTool` and `tool` so an ungranted tool name returns an `operation-not-granted` error result without invoking the handler.
- In `packages/mcp-server/src/mcp-http.ts`, `handleMcp` returns 405 for non-POST, 413 when declared content length exceeds the body limit before reading, and evaluates guest refusal, repo-scope declaration, batch admission, guest metering, live-batch preparation and audit denials in that order before dispatch; it creates a fresh server and transport per request and closes both on response close.

## Connections

- `packages/mcp-server/src/loop-transition-executor.ts` imports types from `packages/mcp-server/src/loop-admission.ts`.
- `packages/mcp-server/src/loop-truth.ts` imports `Frontier` from `packages/graph/src/frontier.ts`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` imports types from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-wave-wire.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and the planner from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` imports `SQL` from `bun`, redaction helpers from `packages/mcp-server/src/redact.ts` and `sha256Digest` from `packages/mcp-server/src/blob-store.ts`.
- `packages/mcp-server/src/loop-writeback.ts` imports `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/mcp-attribution.ts` imports surface helpers from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/mcp-http.ts` imports the MCP SDK transport, Node `crypto`/`http`, `zod`, and helpers from `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/mcp.ts`, `packages/mcp-server/src/observe.ts`, `packages/mcp-server/src/route-policy.ts`, `packages/mcp-server/src/repo-scope.ts`, `packages/mcp-server/src/guest-tenants.ts`, `packages/mcp-server/src/http-io.ts` and several dataplane/planning modules.

## Review notes

- Check that eviction, fence-before-dedup ordering and non-caching of thrown `fn` results in `packages/mcp-server/src/loop-transition-executor.ts` are preserved for both executor factories.
- Check boundary ages (`0`, `maxStaleMs`, above, negative) and blocked-state casing in `packages/mcp-server/src/loop-truth.ts`, and that falsy-but-present fallback values still win.
- Check that missing or malformed drift input in `packages/mcp-server/src/loop-ultrathink-feed.ts` never renders as clean, and that inferred events keep `inferred: true`.
- Check sorting, dangling/duplicate edge handling and cycle shape in `packages/mcp-server/src/loop-wave-plan.ts`, plus provisional-null (never zero-cost) behaviour in the estimators.
- Check flag-off and cycle paths in `packages/mcp-server/src/loop-wave-wire.ts` never invoke `execute`.
- Check digest verification on both put and read, redaction refusal before storage, and copy-on-read/write semantics in `packages/mcp-server/src/loop-workbook-registry.ts`.
- Check swarm/`substrate` attribution refusals and session-id parsing in `packages/mcp-server/src/mcp-attribution.ts`, both registration paths in `packages/mcp-server/src/mcp-fabric-grants.ts`, and the pre-dispatch refusal ordering in `packages/mcp-server/src/mcp-http.ts`.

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
