<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/50)","sourcesHash":"f644bdd68101bd630de45a6afe01556404b6ed5ee9aa89837f7a49caaf071b5a","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (32/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop planning and truth helpers, transition idempotency, workbook storage, write-back redaction, and MCP attribution, granting, and HTTP dispatch.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor`, and `createFencedTransitionExecutor`; the fenced executor internally calls the unfenced executor.
- `packages/mcp-server/src/loop-truth.ts` exports `FrontierLike`, `FrontierCacheHint`, `ResolveFrontierInput`, `ResolveFrontierResult`, `resolveFrontier`, `GateState`, `SteeringActionGateInput`, `SteeringActionGateResult`, `steeringActionGate`, `FallbackSource`, `FallbackResult`, and `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `driftFindingToBrief`, `UltrathinkTransitionInput`, `InferredLoopTransition`, and `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `WaveNode`, `WaveEdge`, `WavePlanResult`, `planWaves`, `FrontierPosition`, `frontierPosition`, `RecordedPhaseDuration`, `DurationHistory`, `NodeCostEstimate`, `estimateNodeCost`, `estimateErrorMs`, `WaveEstimate`, `WaveMakespanEstimate`, `WaveEstimateOptions`, and `predictedMakespan`; `frontierPosition` and `predictedMakespan` internally reuse `planWaves`.
- `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveNode` and `WaveEdge` and exports `isLoopWavesEnabled`, `LoopWaveWireDeps`, `PlanWavesGatedResult`, and `planWavesGated`, which calls `planWaves`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookRule`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `RedactionScan`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with camel-case and snake-case `put`, `get`, and `list` operations.
- `packages/mcp-server/src/loop-writeback.ts` exports `GateEvidence`, `WritebackInput`, `LessonWriteback`, `buildWriteback`, `ShipChecklistInput`, `ShipChecklist`, and `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `refusal`, `Attribution`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, and `swarmSessionRefusal`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts` exports `handleMcp`; its batch-fault helpers and `StatelessHttpTransport` are internal. No external callers are shown in the provided sources.

## Contracts

- `createTransitionExecutor` uses a closure `Map`: a hit returns without calling `fn` or refreshing order, a miss calls `fn` before storing, and a throw therefore stores nothing. After insertion it evicts oldest keys while size exceeds normalized capacity. `executeFenced` calls `fence` before dedup on every call; refusal returns `{ok:false, refusal}` without invoking the executor, while `fn` exceptions propagate unchanged.
- `resolveFrontier` uses a hint only when present, not stale, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth for missing, negative-age, or over-age hints; string states are trimmed, lowercased, and blocked for `blocked`, `closed`, `denied`, `paused`, or `refused`, while boolean states are used directly. `fallbackChain` skips thrown, `null`, and `undefined` results; `0`, `false`, and `""` count as hits.
- `driftFindingToBrief` renders non-array findings as unknown, any malformed count as unknown, and zero total as “no drift”; views are sorted by trimmed name. `ultrathinkToLoopTransition` always sets `actor: "ultrathink-feed"`, empty `evidence_refs`, schema `"1"`, `inferred: true`, and a current ISO `wall_ts`.
- `planWaves` ignores empty or non-string node ids, edges with missing endpoints, and duplicate edges; waves and successors are sorted. Cycles return `{ok:false, cycle}` with the first node repeated, or sorted remaining ids if the internal search finds none. `frontierPosition` returns `wave: -1, waveCount: 0` for absent or cyclic nodes. Cost estimators return `costMs: null` for unusable history; any provisional wave makes the whole `predictedMakespan` provisional and null.
- `planWavesGated` returns `{planned:false, waves:[]}` when `SUBSTRATE_LOOP_WAVES` is off, never executes on a cycle, and otherwise awaits `execute` sequentially in wave order.
- `WorkbookRegistry.putWorkbook` validates digest shape, `Uint8Array`, digest equality, and `scanWorkbook` before driver storage, then re-reads and verifies the stored digest. `getWorkbook` refuses malformed, missing, or mismatched digests with typed `WorkbookError`s. Both drivers copy bytes on write and read; the Postgres driver inserts with `ON CONFLICT DO NOTHING` and wraps storage failures as `io`.
- `buildWriteback` joins outcome, optional rework causes, and gate verdict, passes the whole string through `redact`, and counts only newly introduced markers, clamped at zero. `shipChecklist` is ok only when both write-back and recall pack are present.
- `memoryToolWriter` ignores its surface argument and returns the caller surface or `"unknown"`. Swarm and `substrate` tokens cannot act as another supplied surface; other callers use supplied surface, then token surface, then `claude-code`. `claimAttribution` additionally refuses a tokened caller claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graph_id>` with exact agent and graph matches.
- `bridgeBlock` only restricts untokened callers when a bridge set is supplied; handoffs always refuse, and emit or claim cannot name a tokened bridge surface. `gateFabricTools` wraps both `registerTool` and the SDK `tool` alias, returning an `operation-not-granted` error without invoking ungranted handlers.
- `handleMcp` rejects non-POST with 405, rejects over-limit declared bodies before reading, then runs guest, repo-scope, admission, live preparation, and audit checks before creating a per-request server and transport, closing both on response close.

## Connections

`loop-transition-executor.ts` imports fence types from `loop-admission.ts`; `loop-truth.ts` imports `Frontier` from `../../graph/src/frontier.ts`; `loop-ultrathink-feed.ts` imports event types from `loop-event.ts`; `loop-wave-wire.ts` imports `env-flag.ts` and `loop-wave-plan.ts`. `loop-workbook-registry.ts` imports Bun `SQL`, `redact.ts`, and `blob-store.ts`; `loop-writeback.ts` imports only `redact.ts`. `mcp-attribution.ts` and `mcp-fabric-grants.ts` depend on `types.ts`, with the latter also using the MCP SDK server type. `mcp-http.ts` depends on the MCP SDK, `admission.ts`, `planning/steering-tools.ts`, `mcp.ts`, `observe.ts`, `route-policy.ts`, `repo-scope.ts`, `service.ts`, `types.ts`, `guest-tenants.ts`, and `http-io.ts`.

## Review notes

Check fence-before-dedup ordering, failure non-caching, and FIFO eviction when changing the executor; check inclusive stale-age boundaries and falsy fallback hits in `loop-truth.ts`; check unknown-versus-clean drift rendering and the always-`inferred` marker in `loop-ultrathink-feed.ts`; check sorting, duplicate/dangling-edge handling, cycle output, and provisional-null propagation in wave planning; check that flag-off and cyclic paths never execute waves; check digest verification, redaction-before-store, copy semantics, and absence of update or delete paths in the workbook registry; check that write-back redacts the assembled whole and counts only new markers; check refusal-not-relabel behaviour and session parsing in attribution; check both tool-registration paths in fabric grants; and check pre-dispatch refusal ordering and per-request cleanup in `mcp-http.ts`.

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
