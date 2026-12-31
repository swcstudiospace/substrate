<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/52)","sourcesHash":"f607d995e4bcbcac4680a2cbea86ab936c85e3224d6991f3e6ddbb1df870daec","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":["packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop planning and reporting helpers, an immutable workbook registry, and MCP caller attribution, tool gating, and HTTP dispatch.

## Interface

- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `driftFindingToBrief` and `ultrathinkToLoopTransition`, with `DriftFindingInput`, `DriftBriefInput`, `DriftBrief`, `UltrathinkTransitionInput`, and `InferredLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`, plus graph, position, duration-history, and estimate types.
- `packages/mcp-server/src/loop-wave-wire.ts` exports `isLoopWavesEnabled`, `planWavesGated`, `LoopWaveWireDeps`, `PlanWavesGatedResult`, and re-exports `WaveNode` and `WaveEdge`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry`. The registry provides camel-case methods and snake-case aliases for put, get, and list.
- `packages/mcp-server/src/loop-writeback.ts` exports `buildWriteback` and `shipChecklist` with their input and result types.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `SWARM_REPLICA_PATTERN`, `swarmSessionRefusal`, and `refusal`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`.
- `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and `handleMcp`. No external call sites are shown in the supplied source; visible internal uses include `planWavesGated` calling `planWaves` and `WorkbookRegistry` calling its driver.

## Contracts

- `driftFindingToBrief` renders absent or non-array findings and malformed counts as unknown, never as zero drift. It sorts views by normalized name, substitutes `unknown` for blank graph or view names and invalid instants, and reports no drift only when supplied counts total zero.
- `ultrathinkToLoopTransition` always sets `actor` to `ultrathink-feed`, `schema_version` to `"1"`, `evidence_refs` to an empty array, and `inferred: true`.
- `planWaves` ignores malformed, duplicate, and dangling edges and duplicate or empty node ids. Acyclic results place each node in the earliest possible wave and sort each wave; cyclic results return `{ ok: false, cycle }`, with the cycle’s first id repeated at the end. `frontierPosition` returns wave `-1` and wave count `0` for absent nodes or cyclic graphs.
- Cost estimates require a finite positive sample count and finite non-negative `p50Ms`. Missing or unusable history produces `costMs: null` and `provisional: true`. Any provisional wave makes `predictedMakespan` entirely provisional; errors are `predicted - actual` only when both values are finite numbers.
- `planWavesGated` returns `{ planned: false, waves: [] }` without calling `execute` when the flag is off, and `{ planned: false, cycle }` without calling `execute` for a cycle. When enabled and acyclic, injected execution is awaited wave by wave.
- `WorkbookRegistry.putWorkbook` validates digest format, byte type, SHA-256 equality, and the redaction scan before storing. It re-reads and re-verifies stored bytes afterward. `getWorkbook` refuses malformed, missing, or digest-mismatching entries using typed `WorkbookError` rules.
- `buildWriteback` redacts the fully assembled lesson and counts only markers added relative to the raw text. `shipChecklist` is `ok` only when both writeback and recall pack are present.
- Swarm and `substrate` tokens cannot act as a different supplied surface; `claimAttribution` additionally prevents an authenticated non-swarm caller from claiming as a swarm surface. `memoryToolWriter` ignores its surface argument and falls back to `unknown`.

## Connections

The feed depends on types from `packages/mcp-server/src/loop-event.ts`. The wire depends on `packages/mcp-server/src/env-flag.ts` and `packages/mcp-server/src/loop-wave-plan.ts`. The workbook registry uses `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/blob-store.ts`, and Bun SQL. The writeback module uses `packages/mcp-server/src/redact.ts`. Attribution uses `packages/mcp-server/src/types.ts`; fabric grants use the MCP SDK server type. HTTP dispatch connects admission, live planning, MCP server creation, observability, route policy, repository scope, identity, guest handling, receipts, and HTTP I/O modules named in its imports.

## Review notes

Check that unknown, malformed, and provisional states never become zero or clean results; that sorting and cycle selection remain deterministic; that inferred transitions retain their marker, actor, and schema version; and that workbook verification happens on both put and read. For attribution and gating, verify token precedence, both `registerTool` and `tool` paths, and swarm session parsing. For HTTP changes, verify refusals occur before dispatch, batch replies preserve request ids, and receipts are not offered for null or guest surfaces.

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
