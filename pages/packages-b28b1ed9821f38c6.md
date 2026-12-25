<!-- openwiki:v1 {"module":"packages","sourcesHash":"2793541e32d0a6d92260a8194e1ae17dcbc242ada5a85a5b64eb43da13d0c7a3","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/continuum-kernel/src/dispatch.machine.ts","packages/continuum-kernel/src/driver.ts","packages/continuum-kernel/src/index.ts","packages/continuum-kernel/src/phase-state.machine.ts","packages/graph/src/frontier.ts","packages/miner/hermes/substrate-skill-miner-monitor.sh","packages/miner/src/substrate_miner/__init__.py","packages/miner/src/substrate_miner/__main__.py","packages/miner/src/substrate_miner/bridge.py","packages/miner/src/substrate_miner/monitor.py","packages/miner/src/substrate_miner/token.py"]} -->
# packages

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides shared continuum lifecycle machines, graph frontier calculations, and the Hermes skill-miner bridge under `packages`.

## Interface

`packages/continuum-kernel/src/index.ts` exports `phaseStateMachine`, `PHASE_MACHINE_VERSION`, `PhaseContext`, `PhaseEvent`, and `PhaseTransitionRecord` from `packages/continuum-kernel/src/phase-state.machine.ts`; `dispatchMachine`, `DISPATCH_MACHINE_VERSION`, `DispatchContext`, and `DispatchEvent` from `packages/continuum-kernel/src/dispatch.machine.ts`; `KERNEL_VERSION`; and `createPhaseNode`, `PhaseNode`, and `PhaseState` from `packages/continuum-kernel/src/driver.ts`.

`createPhaseNode({ nodeId, title, owner })` returns `state()`, `holdOrigin()`, `gateQuestion()`, `holdReason()`, and `send(event)`. `send` returns `PhaseTransitionRecord | null`.

`packages/graph/src/frontier.ts` exports `TERMINAL_STATES`, `frontier(graph, nowMs)`, `loopBacks(graph)`, and `graphHealth(graph)`, plus `NodeId`, `FrontierGraph`, `Blocker`, `BlockedNode`, `Frontier`, `LoopBack`, and `GraphHealth`.

`packages/miner/src/substrate_miner/__main__.py` provides `main()` with required `bridge --once` and `monitor` subcommands. The bridge command calls `run_once` and `drain_queue` from `packages/miner/src/substrate_miner/bridge.py`; monitor calls `monitor_output` from `packages/miner/src/substrate_miner/monitor.py`. `packages/miner/hermes/substrate-skill-miner-monitor.sh` executes `substrate_miner monitor` with a fixed `PYTHONPATH`.

`packages/miner/src/substrate_miner/token.py` exports `first_line`, `resolve`, and `single_token_refusal`. No shown file imports it.

## Contracts

`phaseStateMachine` starts in `proposed`; paths reach final `landed` only from `active` via `LAND` guarded by `hasEvidence`, requiring a non-empty string `evidenceRef`. `GATE_REJECT`, `HOLD`, and `BLOCK` enter non-final `held` and set `holdOrigin` to `gated` or `active`. `RESUME` returns to `gated` when `holdOriginIsGated`, otherwise to `active`; `REPROPOSE` is the only transition from `held` back to `proposed`. Each accepted phase event appends a `PhaseTransitionRecord` with `from`, `to`, `event`, host-supplied `at`, optional `note`, and `origin` on entry to `held`. `recordGateReject` and `recordHoldFromGated` do not clear `gateQuestion`; `recordResumeToGated` does not clear it either.

`dispatchMachine` starts in `queued` and reaches final `completed`, `failed`, or `cancelled`. `COMPLETE` is accepted only in `running`; `HITL_ASK` moves `running` to `hitl_wait`, and `HITL_ANSWER` returns to `running` and clears `hitlQuestion`. `CANCEL` is accepted in `queued`, `claimed`, `running`, and `hitl_wait`. Actions set `claimedBy`, `hitlQuestion`, and `outcome`; the `CANCEL` outcome defaults to `cancelled` when no reason is supplied.

`createPhaseNode.send` returns `null` without sending when `actor.getSnapshot().can(event)` is false; otherwise it returns the last context history entry, or `null` if there is none.

In `packages/graph/src/frontier.ts`, every node is classified exactly once, sorted by node id. A node is terminal when its trimmed, lowercased state is in `TERMINAL_STATES`; missing state is never terminal. Only `depends` edges whose endpoints both exist affect readiness. A non-terminal node with no non-terminal dependencies is `ready`, otherwise `blocked` with its direct blockers. Blocker age uses the latest history entry by `seq`, then `wall_ts`, clamped at zero, with zero for unusable timestamps. `loopBacks` sums repeated `loopback` pairs and treats non-finite or non-positive counts as `1`. `graphHealth` counts derive from the same partition.

In `packages/miner/src/substrate_miner/bridge.py`, `load_pending` skips unreadable, non-`skills`, or malformed-payload records and returns nothing under `pending/memory`. Groups become ready after the newest record is `QUIET_S` old. `classify` holds multi-skill batches, invalid names, Hermes-local skills, non-foreground creations, and groups with no base. `replay` raises `Skip` for deletes, missing content, invalid paths, compiled files, and patches whose `old_string` does not occur exactly. `proposal_for` requires `SKILL.md`, always includes it in `files`, and lists base paths missing from the replay in sorted `remove`.

`run_once` returns `ok=False` and keeps records when no bearer is available. It unlinks a group only on a `200` reply with a status in `FINAL_STATUSES`, or on `400`; it holds `413` and over-cap bodies as oversize, keeps records on other statuses and transport errors, and stops the remaining groups after `401`. `drain_queue` moves unreadable, surface-mismatched, and over-cap queue files to `rejected/`, unlinks on final `200`, moves `400`/`413` to `rejected/`, and keeps remaining files after `401`.

`monitor_output` selects the newest `100` transcript stems by mtime, sorts those ids ascending, and appends `day <​today>`.

## Connections

Both continuum machines depend on `assign` and `setup` from `xstate`; `packages/continuum-kernel/src/driver.ts` also uses `createActor`. No shown caller outside `packages/continuum-kernel/src/driver.ts` constructs a dispatch actor.

`packages/graph/src/frontier.ts` imports types from `packages/mcp-server/src/loop-graph.ts` via the relative path `../../mcp-server/src/loop-graph.ts` and performs no I/O.

The miner uses Python standard library modules and `httpx`. `packages/miner/src/substrate_miner/bridge.py` reads fixed paths under `/root/.hermes`, `/root/agent-skills`, `/var/lib/substrate/miner`, and queue directories, and posts to `${SUBSTRATE_URL}/skills/propose`, defaulting `SUBSTRATE_URL` to `[link removed]`. It resolves bearers through `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, or per-surface files under `SUBSTRATE_TOKENS_DIR` or its default. `packages/miner/src/substrate_miner/monitor.py` reads `/var/lib/substrate/transcripts/cursor`.

## Review notes

Check any added phase or dispatch event against every state's `on` table, its history or context action, and both machine versions exported through `packages/continuum-kernel/src/index.ts`. For phase changes, verify `holdOrigin`, preserved `gateQuestion`, resume target, and the `LAND` evidence guard. For frontier changes, verify dependency direction `from` depends on `to`, unknown-endpoint skipping, terminal-state matching, and sorted output. For miner changes, verify status-specific unlink, hold, reject, and keep behaviour; recheck the divergent bearer logic in `packages/miner/src/substrate_miner/bridge.py` and `packages/miner/src/substrate_miner/token.py`, including `single_token_refusal`, which no shown caller invokes.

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
- `packages/miner/hermes/substrate-skill-miner-monitor.sh`
- `packages/miner/src/substrate_miner/__init__.py`
- `packages/miner/src/substrate_miner/__main__.py`
- `packages/miner/src/substrate_miner/bridge.py`
- `packages/miner/src/substrate_miner/monitor.py`
- `packages/miner/src/substrate_miner/token.py`
