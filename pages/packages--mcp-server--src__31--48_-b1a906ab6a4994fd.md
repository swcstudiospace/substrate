<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/48)","sourcesHash":"5f03374b3a5d4a99fe18bc580742f108b7714142359fae6409ab20255654c405","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts"]} -->
# packages/mcp-server/src (31/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop planning, transition deduplication, truth-resolution, feed rendering, gated execution, workbook storage, and write-back helpers.

## Interface

- `packages/mcp-server/src/loop-transition-executor.ts` exports `TransitionExecutorOptions`, `TransitionExecutor`, `createTransitionExecutor`, `FencedTransitionResult`, `FencedTransitionExecutor`, and `createFencedTransitionExecutor`. `execute(key, fn)` returns a stored or newly computed value; `executeFenced(key, fence, fn)` returns `{ok:true,value}` or `{ok:false,refusal}`.
- `packages/mcp-server/src/loop-truth.ts` exports `resolveFrontier`, `steeringActionGate`, and async `fallbackChain`, with frontier, gate, and fallback input/result types. No caller outside this file is shown.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `driftFindingToBrief`, returning `DriftBrief.section`, and `ultrathinkToLoopTransition`, returning `InferredLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`. Within the shown code, `frontierPosition` and `predictedMakespan` call `planWaves`; `predictedMakespan` also calls `estimateNodeCost` and `estimateErrorMs`.
- `packages/mcp-server/src/loop-wave-wire.ts` re-exports `WaveNode`/`WaveEdge`, and exports `isLoopWavesEnabled` and async `planWavesGated`, which calls `planWaves` from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`, `WorkbookDriver`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry` with camel-case and snake-case put/get/list methods.
- `packages/mcp-server/src/loop-writeback.ts` exports `buildWriteback` and `shipChecklist`.

## Contracts

- In `packages/mcp-server/src/loop-transition-executor.ts`, `execute` checks `results.has(key)` before calling `fn`; a throw from `fn` occurs before `results.set`, so that call stores nothing. After insertion, oldest `Map` keys are deleted while size exceeds the floored, finite-checked capacity; lookup does not reinsert the key. `executeFenced` calls `fence()` first on every call and returns its refusal without calling the inner executor when `decision.ok` is false.
- In `packages/mcp-server/src/loop-truth.ts`, `resolveFrontier` uses the cache only when it is non-null, `stale` is false, and `0 <​= ageMs <​= maxStaleMs`; otherwise it returns truth with `ageMs: 0`. `steeringActionGate` uses truth for missing hint/age or age outside that range, otherwise the hint; booleans are used directly, and trimmed lower-cased strings `blocked`, `closed`, `denied`, `paused`, and `refused` disallow. `fallbackChain` awaits sources in order, continues after a throw, skips only `null`/`undefined`, and otherwise returns the value with its source name.
- In `packages/mcp-server/src/loop-ultrathink-feed.ts`, non-array findings or any non-finite/negative count produces an `unknown` drift section; all-zero counts produce the `no drift` form. Views are sorted by trimmed name, blank names and invalid instants render as `unknown`. `ultrathinkToLoopTransition` constructs an event with actor `ultrathink-feed`, empty `evidence_refs`, `schema_version: "1"`, current ISO time, and `inferred: true`.
- In `packages/mcp-server/src/loop-wave-plan.ts`, `planWaves` ignores non-string/empty node ids and edges referencing absent nodes, collapses duplicate edges through `Set`s, sorts each wave, and returns `{ok:false,cycle}` when nodes remain unplaced. `estimateNodeCost` returns `costMs: null` and `provisional: true` without a usable recorded `p50Ms`; `predictedMakespan` makes the whole result provisional if any wave is provisional, cyclic, or empty.
- In `packages/mcp-server/src/loop-wave-wire.ts`, the flag matches `1|true|yes|on` case-insensitively after trimming. When disabled, `planWavesGated` returns `{planned:false,waves:[]}` before planning or executing; on a cycle it returns `{planned:false,cycle}`; otherwise it awaits `execute` once per wave in order.
- In `packages/mcp-server/src/loop-workbook-registry.ts`, digests must match 64 lowercase hex characters. `putWorkbook` checks `Uint8Array`, digest equality, and `scanWorkbook` before `putIfAbsent`, then reads back and rechecks the digest. `getWorkbook` throws `not_found` for absence and `corrupt` on digest mismatch. Both shown drivers copy bytes on put/read; the Postgres driver uses `ON CONFLICT (digest) DO NOTHING` and wraps SQL failures as `WorkbookError` with rule `io`.
- In `packages/mcp-server/src/loop-writeback.ts`, `buildWriteback` joins node/outcome, optional rework causes, and gate evidence, passes the joined text through `redact`, and reports the increase in redaction-marker count, clamped at zero. `shipChecklist` lists `writeback` and/or `recall-pack` as missing.

## Connections

- `packages/mcp-server/src/loop-transition-executor.ts` imports fence types from `packages/mcp-server/src/loop-admission.ts`.
- `packages/mcp-server/src/loop-truth.ts` imports the `Frontier` type from `packages/graph/src/frontier.ts`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` imports `LoopPhase` and `LoopTransitionEvent` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` imports `SQL` from `bun`, redaction helpers from `packages/mcp-server/src/redact.ts`, and `sha256Digest` from `packages/mcp-server/src/blob-store.ts`.
- `packages/mcp-server/src/loop-writeback.ts` imports `redact` from `packages/mcp-server/src/redact.ts`.

## Review notes

- Check boundary changes to age comparisons, capacity eviction order, and fence-before-dedup ordering; small changes alter replay and retry behaviour.
- Check that fallback changes preserve first-non-nullish ordering and treatment of `0`, `false`, and `""`.
- Check drift changes preserve the distinction between missing/malformed data and all-zero findings, and deterministic view sorting.
- Check wave changes preserve dangling/duplicate-edge handling, sorted output, cycle shape, and provisional `null` estimates rather than numeric substitutes.
- Check workbook changes preserve digest verification on both put and read, scan-before-store ordering, byte copying, and absence of replacement semantics in the shown driver methods.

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
