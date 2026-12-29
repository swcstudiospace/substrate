<!-- openwiki:v1 {"module":"packages","sourcesHash":"c6890208182cdf7db797b1039034c35de45327335ea472b4b480665523e2c82a","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/continuum-kernel/src/dispatch.machine.ts","packages/continuum-kernel/src/driver.ts","packages/continuum-kernel/src/index.ts","packages/continuum-kernel/src/phase-state.machine.ts","packages/continuum-kernel/src/work-item.machine.ts","packages/graph/src/frontier.ts"]} -->
# packages

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines XState lifecycle machines for continuum phases, dispatches, and work items, a phase-node driver, and pure frontier calculations over a projected loop graph.

## Interface

- `packages/continuum-kernel/src/index.ts` re-exports `phaseStateMachine`, `dispatchMachine`, and `workItemMachine`, their version constants and context/event types, `advanceWorkItem`, `createPhaseNode`, `PhaseNode`, `PhaseState`, and `KERNEL_VERSION`. No external callers are shown in the given source.
- `packages/continuum-kernel/src/phase-state.machine.ts` exports `phaseStateMachine`, `PHASE_MACHINE_VERSION`, `PhaseContext`, `PhaseEvent`, and `PhaseTransitionRecord`. Input is `{ nodeId, title, owner }`.
- `packages/continuum-kernel/src/driver.ts` exports `createPhaseNode(input)`, returning `PhaseNode` with `state()`, `holdOrigin()`, `gateQuestion()`, `holdReason()`, and `send(event)`. Internally it creates and starts one actor for `phaseStateMachine`.
- `packages/continuum-kernel/src/dispatch.machine.ts` exports `dispatchMachine`, `DISPATCH_MACHINE_VERSION`, `DispatchContext`, and `DispatchEvent`. Input is `{ dispatchId }`.
- `packages/continuum-kernel/src/work-item.machine.ts` exports `workItemMachine`, `advanceWorkItem(state, event)`, `WORK_ITEM_MACHINE_VERSION`, `WorkItemEvent`, `WorkItemState`, and `WorkItemStatus`.
- `packages/graph/src/frontier.ts` exports `TERMINAL_STATES`, `frontier(graph, nowMs)`, `loopBacks(graph)`, `graphHealth(graph)`, and the `NodeId`, `FrontierGraph`, `Blocker`, `BlockedNode`, `Frontier`, `LoopBack`, and `GraphHealth` types.

## Contracts

- `phaseStateMachine` starts in `proposed`. Only `ACTIVATE` leaves `proposed`; `active` accepts `GATE`, `HOLD`, `BLOCK`, and guarded `LAND`; `gated` accepts `GATE_APPROVE`, `GATE_REJECT`, `HOLD`, and `BLOCK`; `held` accepts `RESUME` and `REPROPOSE`; `landed` is final. `LAND` requires a non-empty string `evidenceRef`. Every accepted transition shown appends a `PhaseTransitionRecord` to `history`, using `event.at` for the event types each action handles and `''` otherwise.
- Holding from `active` sets `holdOrigin: 'active'`; holding or rejecting from `gated` sets `holdOrigin: 'gated'`. `GATE_REJECT`, `HOLD` from `gated`, and `BLOCK` from `gated` preserve `gateQuestion`. `RESUME` targets `gated` when `holdOrigin === 'gated'`, otherwise `active`, and clears `holdReason` and `holdOrigin`. `REPROPOSE` returns `held` to `proposed` and also clears `gateQuestion`. `GATE_APPROVE` clears `gateQuestion`; `LAND` stores `evidenceRef`.
- `createPhaseNode.send` returns `null` when `actor.getSnapshot().can(event)` is false; otherwise it sends the event and returns the last `history` entry, or `null` if there is none.
- `dispatchMachine` starts in `queued`: `queued` accepts `CLAIM` and `CANCEL`; `claimed` accepts `START` and `CANCEL`; `running` accepts `HITL_ASK`, `COMPLETE`, `FAIL`, and `CANCEL`; `hitl_wait` accepts `HITL_ANSWER`, `FAIL`, and `CANCEL`. `completed`, `failed`, and `cancelled` are final. `CANCEL` without `reason` stores outcome `'cancelled'`; `COMPLETE` stores `summary`, `FAIL` stores `reason`, `HITL_ASK` stores `hitlQuestion`, and `HITL_ANSWER` clears it.
- `workItemMachine` starts in `pending`. Root-level `PUBLISH` first matches `completed`, then `blocked`, then `pending`, then `changed` to `in_progress`; an unchanged `in_progress` publish matches none of these. `TICK` moves `in_progress` to `drifting` only when `stalled`, and `steered` to `drifting` only when `stalled && redirectDue`; `STEERED` moves `drifting` to `steered`. `advanceWorkItem` returns the transitioned value; states `completed` and `blocked` are not declared final.
- In `packages/graph/src/frontier.ts`, terminal means the node's state, trimmed and lower-cased, is in `TERMINAL_STATES`; `null` or missing state is never terminal. Only `depends` edges with both endpoints present affect readiness, with `from` depending on `to`. A non-terminal node is `ready` when it has no non-terminal direct dependencies, otherwise `blocked` with those blockers sorted by id. All result lists are ordered by node id. Blocker `ageMs` uses the history entry with greatest `seq`, then greatest `wall_ts`, returns `0` for missing or unparseable timestamps, and clamps negative ages to `0`. `loopBacks` counts only `loopback` edges, using `edge.count` when finite and positive and `1` otherwise, sorted by `from` then `to`. `graphHealth` returns node-bucket counts whose sum equals the processed node count, plus summed loopback counts.

## Connections

- `packages/continuum-kernel/src/phase-state.machine.ts`, `packages/continuum-kernel/src/dispatch.machine.ts`, and `packages/continuum-kernel/src/work-item.machine.ts` depend on `xstate` (`setup`, `assign`, and additionally `transition` in the work-item machine).
- `packages/continuum-kernel/src/driver.ts` depends on `createActor` from `xstate` and on `phaseStateMachine`, `PhaseEvent`, and `PhaseTransitionRecord` from `packages/continuum-kernel/src/phase-state.machine.ts`.
- `packages/graph/src/frontier.ts` type-imports `LoopGraphDelta`, `LoopGraphNode`, and `LoopStateHistoryEntry` from `packages/mcp-server/src/loop-graph.ts`; that file itself is not shown here.

## Review notes

- Check any state or event addition against every state's `on` map: unlisted events have no transition, and `landed`, `completed`, `failed`, and `cancelled` in their respective machines have no outgoing transitions shown.
- Check phase-machine history actions when changing transitions, because `from`, `to`, `origin`, and note fields are hard-coded per action rather than derived from the machine's actual previous state.
- Check field clearing on phase changes: `gateQuestion` survives holds from `gated` and resumes, but is cleared by `GATE_APPROVE` and `REPROPOSE`; `evidenceRef` is never cleared in the shown actions.
- Check dispatch context updates when changing events: `setClaimedBy`, `setHitlQuestion`, and `setOutcome` each return `undefined` for non-matching events if reused on another transition.
- Check `PUBLISH` guard order in `workItemMachine`, since status guards take precedence over the `changed` guard, and check `driver.ts` `can(event)` gating before assuming a refused event mutates history.
- Check frontier changes for duplicate node ids (the `byId` map keeps the last node with an id while iteration uses all nodes), for skipped unknown dependency endpoints, and for the case-insensitive `TERMINAL_STATES` policy.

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
- `packages/continuum-kernel/src/work-item.machine.ts`
- `packages/graph/src/frontier.ts`
