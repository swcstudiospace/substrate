<!-- openwiki:v1 {"module":"packages","sourcesHash":"190e1a9fff76c296b086dff1c4287e15f23ad34b03275c80ef13c08505fff461","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/continuum-kernel/src/dispatch.machine.ts","packages/continuum-kernel/src/driver.ts","packages/continuum-kernel/src/index.ts","packages/continuum-kernel/src/phase-state.machine.ts","packages/graph/src/frontier.ts"]} -->
# packages

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This code provides XState lifecycle machines for continuum phases and dispatches, a driver wrapping the phase machine, and pure functions classifying nodes in a projected loop graph.

## Interface

- `packages/continuum-kernel/src/index.ts` re-exports `phaseStateMachine`, `PHASE_MACHINE_VERSION`, `PhaseContext`, `PhaseEvent`, and `PhaseTransitionRecord` from `packages/continuum-kernel/src/phase-state.machine.ts`; `dispatchMachine`, `DISPATCH_MACHINE_VERSION`, `DispatchContext`, and `DispatchEvent` from `packages/continuum-kernel/src/dispatch.machine.ts`; and `createPhaseNode`, `PhaseNode`, and `PhaseState` from `packages/continuum-kernel/src/driver.ts`. It also exports `KERNEL_VERSION = '1.0.0'`.
- `phaseStateMachine` (`PHASE_MACHINE_VERSION = '1.1.0'`) takes input `{nodeId, title, owner}` and accepts `ACTIVATE`, `GATE`, `GATE_APPROVE`, `GATE_REJECT`, `LAND`, `HOLD`, `BLOCK`, `RESUME`, and `REPROPOSE`, each carrying `at`.
- `dispatchMachine` (`DISPATCH_MACHINE_VERSION = '1.0.0'`) takes input `{dispatchId}` and accepts `CLAIM`, `START`, `HITL_ASK`, `HITL_ANSWER`, `COMPLETE`, `FAIL`, and `CANCEL`.
- `createPhaseNode({nodeId, title, owner})` in `packages/continuum-kernel/src/driver.ts` returns `state()`, `holdOrigin()`, `gateQuestion()`, `holdReason()`, and `send(event)`. It is the only caller of `createActor(phaseStateMachine, ...)` shown.
- `packages/graph/src/frontier.ts` exports `TERMINAL_STATES`, types `NodeId`, `FrontierGraph`, `Blocker`, `BlockedNode`, `Frontier`, `LoopBack`, and `GraphHealth`, and functions `frontier(graph, nowMs)`, `loopBacks(graph)`, and `graphHealth(graph)`. Internally, `frontier` and `graphHealth` call `partition`; `graphHealth` also calls `loopBacks`. No other callers are shown.

## Contracts

- Phase states are `proposed`, `active`, `gated`, `held`, and `landed`; `landed` is `final` and defines no outgoing transitions. Dispatch states are `queued`, `claimed`, `running`, `hitl_wait`, and final `completed`, `failed`, and `cancelled`.
- The phase machine permits `LAND` only from `active` and only when guard `hasEvidence` sees a non-empty string `evidenceRef`. Every handled phase transition appends a `PhaseTransitionRecord` to `context.history`; actions do not remove prior entries.
- `HOLD`, `BLOCK`, and `GATE_REJECT` set `holdOrigin` to `active` or `gated` according to the source state and record that value as `origin` on the transition into `held`. In `held`, `RESUME` targets `gated` when `holdOrigin === 'gated'`, otherwise `active`; both resume actions clear `holdReason` and `holdOrigin`. Holds from `gated` and `GATE_REJECT` do not clear `gateQuestion`; `GATE_APPROVE` and `REPROPOSE` clear it.
- The dispatch machine permits `CLAIM` and `CANCEL` from `queued`, `START` and `CANCEL` from `claimed`, and `HITL_ASK`, `COMPLETE`, `FAIL`, and `CANCEL` from `running`. From `hitl_wait`, only `HITL_ANSWER` (to `running`, clearing `hitlQuestion`), `FAIL`, and `CANCEL` are defined. `setOutcome` stores the completion summary, failure reason, or cancel reason, defaulting a missing cancel reason to `'cancelled'`.
- `PhaseNode.send` returns `null` without calling `actor.send` when `actor.getSnapshot().can(event)` is false; otherwise it sends the event and returns the last entry of `context.history`, or `null` if that list is empty.
- In `packages/graph/src/frontier.ts`, a node is terminal only if its state, trimmed and lowercased, is in `TERMINAL_STATES`; a missing state is never terminal. `partition` classifies each iterated node as terminal, ready (no non-terminal direct dependencies), or blocked, and sorts output by node id. Only `depends` edges whose `from` and `to` both exist in the graph contribute dependencies. `frontier` reports each direct blocker with its state (or `null`) and `ageMs`: time from the latest `stateHistory` entry, chosen by highest `seq` then highest `wall_ts`, clamped at `0`, and `0` when no entry exists or its timestamp does not parse.
- `loopBacks` counts only `loopback` edges, summing counts per pair and treating a non-finite or non-positive `count` as `1`; results are sorted by `from` then `to`. `graphHealth` returns `total` as `graph.nodes.length` and counts from the same partition, plus the summed loopback count.

## Connections

- `packages/continuum-kernel/src/phase-state.machine.ts` and `packages/continuum-kernel/src/dispatch.machine.ts` import `assign` and `setup` from `xstate`. `packages/continuum-kernel/src/driver.ts` imports `createActor` from `xstate` and the phase machine and its types from `packages/continuum-kernel/src/phase-state.machine.ts`.
- `packages/graph/src/frontier.ts` imports only types (`LoopGraphDelta`, `LoopGraphNode`, `LoopStateHistoryEntry`) from `../../mcp-server/src/loop-graph.ts`, relative to that file. `FrontierGraph` is `Pick<​LoopGraphDelta, "nodes" | "edges">`.

## Review notes

- Check that any new phase or dispatch event is handled in every state where it should be legal, and that state names hardcoded as `from`/`to` in the phase machine's record actions still match the machine's actual source and target states.
- Check clearing behaviour for `gateQuestion`, `holdReason`, `holdOrigin`, and `hitlQuestion` on each new transition, especially paths through `held` and `hitl_wait`.
- Check that `LAND`'s evidence guard and the `RESUME` guard ordering remain as intended if `holdOrigin` can be unset or take new values.
- Check whether duplicate node ids matter for `packages/graph/src/frontier.ts`: `partition` and `frontier` build `byId` maps that keep the last node per id while iterating all entries in `graph.nodes`.
- Check version constants against any behavioural change: `KERNEL_VERSION`, `PHASE_MACHINE_VERSION`, and `DISPATCH_MACHINE_VERSION` are exported separately and are not derived from each other.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/brief-loop-frontier.ts`
- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-corpus.ts`
- `packages/mcp-server/src/loop-frontier-incr.ts`
- `packages/mcp-server/src/loop-graph-query.ts`
- `packages/mcp-server/src/loop-hotstate.ts`
- `packages/mcp-server/src/loop-projection.ts`
- `packages/mcp-server/src/loop-replay-uniform.ts`
- `packages/mcp-server/src/loop-truth.ts`
- `packages/mcp-server/src/mcp.ts`
- `scripts/gspl-canary.ts`
- `scripts/loop-bench.ts`
- `scripts/loop-load-harness.ts`

## Files

- `packages/continuum-kernel/src/dispatch.machine.ts`
- `packages/continuum-kernel/src/driver.ts`
- `packages/continuum-kernel/src/index.ts`
- `packages/continuum-kernel/src/phase-state.machine.ts`
- `packages/graph/src/frontier.ts`
