<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/recall","sourcesHash":"5bcaf951a8d45e4f0ca4a8248541fb81ae835672e1c65b24a298d6e72e449dc5","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/recall/decisions.ts","packages/mcp-server/src/dataplane/features/recall/golden.ts","packages/mcp-server/src/dataplane/features/recall/index.ts","packages/mcp-server/src/dataplane/features/recall/memory.ts","packages/mcp-server/src/dataplane/features/recall/mix.ts","packages/mcp-server/src/dataplane/features/recall/nexus.ts","packages/mcp-server/src/dataplane/features/recall/pack.ts","packages/mcp-server/src/dataplane/features/recall/planes.ts","packages/mcp-server/src/dataplane/features/recall/prefetch.ts","packages/mcp-server/src/dataplane/features/recall/served.ts","packages/mcp-server/src/dataplane/features/recall/shared.ts","packages/mcp-server/src/dataplane/features/recall/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/recall

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the recall lifecycle in `packages/mcp-server/src/dataplane/features/recall` as state-machine features that record served recalls, curate golden questions, detect regressions, tune source weights, probe planes, and manage deferred memory work.

## Interface

`packages/mcp-server/src/dataplane/features/recall/index.ts` exports `RECALL_MODULES`, containing 17 modules from `servedModule` (`CF-RECALL-01`) through `attentionModule` (`CF-RECALL-17`), and re-exports `recordServedSet` from `packages/mcp-server/src/dataplane/features/recall/served.ts`, `runGolden` from `packages/mcp-server/src/dataplane/features/recall/golden.ts`, `promotedMix` and `rebuiltArms` logic’s module from `packages/mcp-server/src/dataplane/features/recall/mix.ts`, `reinforcementLines` from `packages/mcp-server/src/dataplane/features/recall/memory.ts`, `packForBrief` from `packages/mcp-server/src/dataplane/features/recall/pack.ts`, `planeLags`, `peerAdmitted`, and `currentGeneration` from `packages/mcp-server/src/dataplane/features/recall/planes.ts`, `consumeWarm` and `composeFallback` from `packages/mcp-server/src/dataplane/features/recall/prefetch.ts`, and `nexusGate` and `attentionForSteering` from `packages/mcp-server/src/dataplane/features/recall/nexus.ts`. Each module is built with `feature`, `creation`, and `action` from the engine and exposes create inputs, state transitions, events, and periodic `sweep` handlers. `packages/mcp-server/src/dataplane/features/recall/testkit.ts` exports test actors, `clock`, `fakeIndex`, `rig`, and `serve`.

## Contracts

In `packages/mcp-server/src/dataplane/features/recall/served.ts`, only the recorded caller may judge an item, only once, within `VERDICT_WINDOW_MS`, and `seal` waits until every verdict effect succeeds. In `packages/mcp-server/src/dataplane/features/recall/golden.ts`, approval and replacement require a live read returning every expected id; `runGolden` opens, reopens, or resolves episodes in `packages/mcp-server/src/dataplane/features/recall/golden.ts` according to missing ids. In `packages/mcp-server/src/dataplane/features/recall/mix.ts`, promotion requires candidate hit rate above baseline, at least `MIN_JUDGED_RECALLS`, no already-promoted mix for the intent, and no open episode; checkpoint `apply` succeeds only when rebuilt arms read back within `1e-6`. In `packages/mcp-server/src/dataplane/features/recall/planes.ts`, embedding checks use `COSINE_TOLERANCE` `0.999`, parity admission expires after `PARITY_VALIDITY_MS`, and generation creation requires a generation newer than the latest found. In `packages/mcp-server/src/dataplane/features/recall/prefetch.ts`, warming and consumption require matching caller and epoch, consumption within `WARM_TTL_MS`, and fallback serving re-checks entry markers and visibility. In `packages/mcp-server/src/dataplane/features/recall/memory.ts`, reverify settlement excludes the writer, enforces holder and lease checks, requires newer evidence, and reinforcement requires utility at least `REINFORCE_MIN_UTILITY` with decay between `REINFORCE_FLOOR` and `REINFORCE_DUE_BELOW`. In `packages/mcp-server/src/dataplane/features/recall/decisions.ts`, `claim` requires an enforcing devnet submitter; a `SubmitConfigError` returns to `deferred`, other send failures move to `unknown`, and `absent` requires `BLOCKHASH_WINDOW_MS` to pass before reconciliation.

## Connections

All modules depend on `ServerContext`, `context.features`, `context.lock`, `context.deps.now`, and catalogue types from `packages/mcp-server/src/dataplane/catalogue/recall.ts`. `packages/mcp-server/src/dataplane/features/recall/shared.ts` casts `context.deps.substrate` to `RecallPorts`; every port is optional, and missing ports generally make guards refuse or helpers return `null`/`false`. Other dependencies visible in the sources include the substrate index and SQL store, `andaPort`, ledger decision ports, config for Solana RPC, repo scope, brief recall intents, replay, decay, memory scope, and redaction helpers.

## Review notes

Check role, `from` states, guards, and locks together: several actions fetch the same external value in both guard and data or effect, notably golden `found`, mix `evaluate`, and parity `admit`/`quarantine`. Verify optional-port branches do not silently treat unreadable planes, indexes, or chains as absent, empty, or admitted. Check sweep intervals, key construction, digest inputs, and pagination cursors in `servedSets`, `openDue`, and `scheduleReinforcements` for duplicate or missed records. Review time comparisons against `deps.now()` for lease, TTL, deadline, and validity boundaries, and read restrictions on modules with `read: "surface"`, record-specific read functions, or no explicit read shown in the given source.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`

## Files

- `packages/mcp-server/src/dataplane/features/recall/decisions.ts`
- `packages/mcp-server/src/dataplane/features/recall/golden.ts`
- `packages/mcp-server/src/dataplane/features/recall/index.ts`
- `packages/mcp-server/src/dataplane/features/recall/memory.ts`
- `packages/mcp-server/src/dataplane/features/recall/mix.ts`
- `packages/mcp-server/src/dataplane/features/recall/nexus.ts`
- `packages/mcp-server/src/dataplane/features/recall/pack.ts`
- `packages/mcp-server/src/dataplane/features/recall/planes.ts`
- `packages/mcp-server/src/dataplane/features/recall/prefetch.ts`
- `packages/mcp-server/src/dataplane/features/recall/served.ts`
- `packages/mcp-server/src/dataplane/features/recall/shared.ts`
- `packages/mcp-server/src/dataplane/features/recall/testkit.ts`
