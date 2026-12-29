<!-- openwiki:v1 {"module":"packages/mcp-server/src (33/51)","sourcesHash":"70a9b5037084913d64c18b5d09712e44d41e9ba8ff4962117af6cfef8f76c089","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts","packages/mcp-server/src/mcp-attribution.ts","packages/mcp-server/src/mcp-fabric-grants.ts","packages/mcp-server/src/mcp-http.ts"]} -->
# packages/mcp-server/src (33/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides loop planning, caching, and write-back helpers plus MCP attribution, grant, and HTTP dispatch enforcement in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts` exports `createTransitionExecutor` returning `TransitionExecutor.execute(key, fn)`, and `createFencedTransitionExecutor` returning `executeFenced(key, fence, fn)` with `FencedTransitionResult<​T>`; the fenced executor internally calls the unfenced one.
- `packages/mcp-server/src/loop-truth.ts` exports `resolveFrontier`, `steeringActionGate`, and async `fallbackChain`, with `FrontierCacheHint`, `ResolveFrontierInput/Result`, `SteeringActionGateInput/Result`, and `FallbackSource/Result` types.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `driftFindingToBrief` and `ultrathinkToLoopTransition`, returning `DriftBrief` and `InferredLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`; `frontierPosition` and `predictedMakespan` internally call `planWaves`.
- `packages/mcp-server/src/loop-wave-wire.ts` exports `isLoopWavesEnabled` and async `planWavesGated`, re-exporting `WaveNode/WaveEdge`; it calls `planWaves` from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with `putWorkbook/getWorkbook/listWorkbooks` and `put_workbook/get_workbook/list_workbooks` aliases delegating to them.
- `packages/mcp-server/src/loop-writeback.ts` exports `buildWriteback` and `shipChecklist`.
- `packages/mcp-server/src/mcp-attribution.ts` exports `memoryToolWriter`, `text`, `json`, `refusal`, `attributedSurface`, `surfaceClaimRefusal`, `claimAttribution`, `swarmSessionRefusal`, `Attribution`, and `SWARM_REPLICA_PATTERN`; `claimAttribution` calls `attributedSurface`.
- `packages/mcp-server/src/mcp-fabric-grants.ts` exports `bridgeBlock` and `gateFabricTools`, the latter wrapping a server's `registerTool` and `tool` methods.
- `packages/mcp-server/src/mcp-http.ts` exports `elevationOperation` and async `handleMcp`, which creates a server via `createMcpServer` and dispatches through an internal `StatelessHttpTransport`.

## Contracts

- `execute` returns a cached result for a repeated key without re-running `fn`; a throwing `fn` stores nothing. Capacity is floored, clamped at `0`, and non-finite values fall back to the module constant; insertion evicts oldest `Map` entries while size exceeds capacity, and replay does not reorder entries. `executeFenced` calls `fence()` before lookup, returns `{ ok: false, refusal }` without running or caching on refusal, otherwise returns `{ ok: true, value }`.
- `resolveFrontier` uses the hint only when non-null, `stale` is false, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0` (`nowMs` is unused). `steeringActionGate` treats null/undefined hint or age as missing, negative or over-limit age as stale, both deciding on `truthGateState`; `gateAllows` returns booleans directly and rejects strings trimming/case-folding to `blocked`, `closed`, `denied`, `paused`, or `refused`. `fallbackChain` awaits sources in order, skips throws and `null`/`undefined`, and returns the first other value, including `0`, `false`, and `""`, or `null`.
- `driftFindingToBrief` renders non-array or malformed-count findings as `unknown`, zero total as `no drift`, and sorts views by normalized name, substituting `unknown` for blank views, invalid instants, and invalid lag. `ultrathinkToLoopTransition` always sets `actor: "ultrathink-feed"`, `evidence_refs: []`, `inferred: true`, the module schema constant, and a key built from graph/node/seq with disallowed characters replaced and truncation to 128 characters.
- `planWaves` ignores non-string or unknown endpoints, duplicate edges, and empty/non-string node ids, sorts each wave, and returns `{ ok: false, cycle }` with the start id repeated when unplaced nodes remain. `estimateNodeCost` returns `costMs: null` and `provisional: true` for missing/unusable history (non-object entry, `count <​= 0`, or invalid/negative `p50Ms`); `predictedMakespan` makes any provisional wave make the whole makespan `null`, and `estimateErrorMs` returns `null` if either side is missing or non-finite.
- `planWavesGated` returns `{ planned: false, waves: [] }` without planning or executing when `envFlag` is false, returns `{ planned: false, cycle }` without executing on a cycle, otherwise awaits `execute` per wave in order and collects `executed`.
- `WorkbookRegistry.putWorkbook` throws `WorkbookError` with rule `bad_digest`, `io` (non-`Uint8Array`), `digest_mismatch`, or `redaction_refused` before storing, then re-reads and throws `corrupt` if stored bytes do not hash to the digest. `getWorkbook` throws `bad_digest`, `not_found`, or `corrupt` instead of returning mismatched bytes. Drivers copy bytes on put and read; the Postgres driver shown uses `ON CONFLICT DO NOTHING` and contains no update or delete statement.
- `buildWriteback` joins node/outcome, optional rework causes, and gate lines, passes the whole string through `redact`, and counts only markers added relative to the raw text. `shipChecklist` lists `writeback` and/or `recall-pack` in `missing` and sets `ok` only when empty.
- `memoryToolWriter` ignores its second argument, returning `callerSurface ?? "unknown"`. `attributedSurface` refuses a differing supplied surface for swarm or `substrate` callers, otherwise prefers supplied, then caller, then `claude-code`. `claimAttribution` additionally refuses an authenticated caller claiming as a different swarm surface. `swarmSessionRefusal` requires `<​AGENT>@​<​replica>:<​graphId>` matching the surface-derived agent and the claim's graph, with the replica matching `SWARM_REPLICA_PATTERN`. `bridgeBlock` acts only for untokened callers with `bridgeSurfaces` defined, always refusing untokened handoffs. `gateFabricTools` returns an `operation-not-granted` error result without invoking handlers for ungranted names.
- `handleMcp` returns `405` for non-`POST`, `413` when declared length exceeds `DOCS_MAX_BODY_BYTES`, and applies guest, repo-scope, admission, guest-meter, live-preparation, and audit checks before `transport.inner.handleRequest`; audit denial returns `200` with `auditRefusal` and dispatches nothing.

## Connections

- `packages/mcp-server/src/loop-transition-executor.ts` imports types from `packages/mcp-server/src/loop-admission.ts`; `packages/mcp-server/src/loop-truth.ts` imports `Frontier` from `packages/graph/src/frontier.ts`; `packages/mcp-server/src/loop-ultrathink-feed.ts` imports types from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-wave-wire.ts` depends on `packages/mcp-server/src/env-flag.ts` and `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` depends on `bun` `SQL`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/blob-store.ts`; `packages/mcp-server/src/loop-writeback.ts` depends only on `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/mcp-attribution.ts` and `packages/mcp-server/src/mcp-fabric-grants.ts` depend on `packages/mcp-server/src/types.ts`, the latter also on the MCP SDK server type. `packages/mcp-server/src/mcp-http.ts` depends on the MCP SDK, `zod`, Node `crypto`/`http`, and internal admission, observability, routing, service, identity, and HTTP helpers.

## Review notes

- Check eviction, capacity normalization, fence-before-dedup ordering, and that new failure paths still cache nothing in both executors.
- Check boundary ages (`-1`, `0`, `maxStaleMs`, `maxStaleMs + 1`), blocked-state spellings, and that falsy fallback values remain hits.
- Check malformed drift inputs still render `unknown`, sorting stays deterministic, and inferred events never lose `inferred: true`.
- Check dangling/duplicate/self edges, deterministic cycle output, provisional propagation, and that gated execution stays off for disabled flags and cycles.
- Check digest verification after put and on read, redaction rule reporting, byte copying, and that no update/delete path appears.
- Check attribution precedence for swarm, `substrate`, other tokened, and anonymous callers, plus session-id parsing at `@​`/`:` boundaries.
- Check that grant gating covers both `registerTool` and `tool`, and that every `handleMcp` refusal occurs before transport dispatch.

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
