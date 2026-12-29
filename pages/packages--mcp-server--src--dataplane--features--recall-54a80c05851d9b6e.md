<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/recall","sourcesHash":"d1844aa65e44fd22114daa03ac2aac47059e53a92bc9ed5074e4a2e7a5c40130","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/dataplane/features/recall/decisions.ts","packages/mcp-server/src/dataplane/features/recall/golden.ts","packages/mcp-server/src/dataplane/features/recall/index.ts","packages/mcp-server/src/dataplane/features/recall/memory.ts","packages/mcp-server/src/dataplane/features/recall/mix.ts","packages/mcp-server/src/dataplane/features/recall/nexus.ts","packages/mcp-server/src/dataplane/features/recall/pack.ts","packages/mcp-server/src/dataplane/features/recall/planes.ts","packages/mcp-server/src/dataplane/features/recall/prefetch.ts","packages/mcp-server/src/dataplane/features/recall/served.ts","packages/mcp-server/src/dataplane/features/recall/shared.ts","packages/mcp-server/src/dataplane/features/recall/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/recall

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the recall dataplane features CF-RECALL-01 to CF-RECALL-17, recording served recalls and driving verdict learning, golden-question regression checks, source-mix and embedding management, memory reverification and reinforcement, prefetch and fallback, phase packs, Nexus capability and attention handling, and deferred ledger decisions.

## Interface

`packages/mcp-server/src/dataplane/features/recall/index.ts` exports `RECALL_MODULES`, an ordered list of 17 feature modules, and re-exports helpers from its sibling files. `packages/mcp-server/src/dataplane/features/recall/served.ts` exports `recordServedSet`, `repeatedVerdict`, and `servedSets`. `packages/mcp-server/src/dataplane/features/recall/golden.ts` exports `runGolden`. `packages/mcp-server/src/dataplane/features/recall/mix.ts` exports `promotedMix` and `rebuiltArms`. `packages/mcp-server/src/dataplane/features/recall/memory.ts` exports `reinforcementLines`. `packages/mcp-server/src/dataplane/features/recall/prefetch.ts` exports `consumeWarm` and `composeFallback`. `packages/mcp-server/src/dataplane/features/recall/pack.ts` exports `packForBrief`. `packages/mcp-server/src/dataplane/features/recall/planes.ts` exports `planeLags`, `peerAdmitted`, and `currentGeneration`. `packages/mcp-server/src/dataplane/features/recall/nexus.ts` exports `nexusGate`, `syncAttention`, and `attentionForSteering`. `packages/mcp-server/src/dataplane/features/recall/shared.ts` exports `ports`, `digest`, `msSince`, `recallVisibility`, `announce`, and the `RecallPorts` type. `packages/mcp-server/src/dataplane/features/recall/testkit.ts` exports test actors, `clock`, `fakeIndex`, `rig`, and `serve`.

## Contracts

Each feature in `packages/mcp-server/src/dataplane/features/recall/served.ts`, `packages/mcp-server/src/dataplane/features/recall/golden.ts`, `packages/mcp-server/src/dataplane/features/recall/mix.ts`, `packages/mcp-server/src/dataplane/features/recall/memory.ts`, `packages/mcp-server/src/dataplane/features/recall/prefetch.ts`, `packages/mcp-server/src/dataplane/features/recall/pack.ts`, `packages/mcp-server/src/dataplane/features/recall/planes.ts`, `packages/mcp-server/src/dataplane/features/recall/nexus.ts`, and `packages/mcp-server/src/dataplane/features/recall/decisions.ts` is a state machine built with `creation` and `action`; actions list their `from` states, `role`, Zod input, optional `guard`, `lock`, `data`, `effect`, and `event`. A guard returning a string leaves the transition unperformed in the code paths shown.

In `packages/mcp-server/src/dataplane/features/recall/served.ts`, only the caller surface may judge, only a served item may be judged, an item accepts one verdict, and judging stops after `VERDICT_WINDOW_MS`; `seal` first retries `applyVerdict` for every stored verdict. In `packages/mcp-server/src/dataplane/features/recall/golden.ts`, creation requires supporting recalls for the same normalized query and scope with at least one helpful or used item, approval and replacement re-read every expected plane live, and episode `resolve` re-reads the plane. In `packages/mcp-server/src/dataplane/features/recall/mix.ts`, `promote` requires candidate hit rate above baseline, no already promoted mix for the intent, and no open or acknowledged episode; checkpoint `apply` requires the rebuilt arms to be written and read back within `1e-6`.

In `packages/mcp-server/src/dataplane/features/recall/memory.ts`, the writer cannot claim or settle its own reverification, settlement requires the lease holder or an operator plus evidence newer than the deadline, and reinforcement creation requires utility at least `REINFORCE_MIN_UTILITY` with decay factor between `REINFORCE_FLOOR` and `REINFORCE_DUE_BELOW`. In `packages/mcp-server/src/dataplane/features/recall/decisions.ts`, `claim` requires an enforcing ledger port and a devnet RPC URL, `SEND_DEADLINE_MS` moves `submitting` to `unknown`, and `absent` requires the blockhash window to have passed and `findMemo` to return `null`. In `packages/mcp-server/src/dataplane/features/recall/prefetch.ts`, warm consumption requires the same caller and epoch within `WARM_TTL_MS`, and fallback serving requires the forgotten and visibility checks to pass within the configured TTL.

## Connections

The features depend on `feature`, `action`, `creation`, `walkRecords`, and related types from the dataplane engine, on catalogue types, and on `ServerContext` dependencies including `substrate`, `config`, `sql`, and `now`. `packages/mcp-server/src/dataplane/features/recall/shared.ts` casts `context.deps.substrate` to `RecallPorts`; every port is optional, and call sites check for `undefined` before use. Other dependencies include the substrate index and `andaPort`, ledger decision helpers, memory scope and repo authorization, recall decay utilities, replay logic, and `zod` schemas for inputs.

## Review notes

Check key construction when changing any `key` function, since records are looked up by those keys across files. Check `lock` values where concurrent writes share state, including `recall-weights:`, `recall-mix:`, and generation locks. Check guards that read external state twice, such as approval, `found`, and mix evaluation, for changes between the guard and `data` or `effect`. Check sweep intervals and their repeated `act` and `create` calls for records that remain in a swept state. Check `read` visibility functions whenever record data gains a field.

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
