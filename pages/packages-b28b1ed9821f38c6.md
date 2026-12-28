<!-- openwiki:v1 {"module":"packages","sourcesHash":"b5d8ac7c5e5376d5f29bbe852dc6fc3e95227b9bfcdef3874807654379bb4632","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/continuum-kernel/src/dispatch.machine.ts","packages/continuum-kernel/src/driver.ts","packages/continuum-kernel/src/index.ts","packages/continuum-kernel/src/phase-state.machine.ts","packages/graph/src/frontier.ts","packages/miner/hermes/substrate-skill-miner-monitor.sh","packages/miner/src/substrate_miner/__init__.py","packages/miner/src/substrate_miner/__main__.py","packages/miner/src/substrate_miner/bridge.py","packages/miner/src/substrate_miner/monitor.py","packages/miner/src/substrate_miner/token.py"]} -->
# packages

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides shared continuum state machines, projected-graph frontier classification, and the substrate miner's bridge and cron precheck.

## Interface

- `packages/continuum-kernel/src/index.ts` re-exports `phaseStateMachine`, `PHASE_MACHINE_VERSION`, `PhaseContext`, `PhaseEvent`, and `PhaseTransitionRecord` from `packages/continuum-kernel/src/phase-state.machine.ts`; `dispatchMachine`, `DISPATCH_MACHINE_VERSION`, `DispatchContext`, and `DispatchEvent` from `packages/continuum-kernel/src/dispatch.machine.ts`; `createPhaseNode`, `PhaseNode`, and `PhaseState` from `packages/continuum-kernel/src/driver.ts`; and defines `KERNEL_VERSION`.
- `packages/continuum-kernel/src/driver.ts` exports `createPhaseNode({nodeId, title, owner})`, returning `state()`, `holdOrigin()`, `gateQuestion()`, `holdReason()`, and `send(event)`.
- `packages/graph/src/frontier.ts` exports `TERMINAL_STATES`, `frontier(graph, nowMs)`, `loopBacks(graph)`, `graphHealth(graph)`, and the types `NodeId`, `FrontierGraph`, `Blocker`, `BlockedNode`, `Frontier`, `LoopBack`, and `GraphHealth`.
- `packages/miner/src/substrate_miner/__main__.py` provides `main(argv=None)` with required `bridge --once` and `monitor` subcommands. `packages/miner/hermes/substrate-skill-miner-monitor.sh` sets `PYTHONPATH` and execs `python3 -m substrate_miner monitor`.
- `packages/miner/src/substrate_miner/bridge.py` exports, among others, `load_pending`, `group_by_name`, `replay`, `classify`, `ProposeClient`, `run_once`, and `drain_queue`. `packages/miner/src/substrate_miner/monitor.py` exports `monitor_output`; `packages/miner/src/substrate_miner/token.py` exports `first_line`, `resolve`, and `single_token_refusal`.

## Contracts

- `packages/continuum-kernel/src/phase-state.machine.ts` starts at `proposed`; only the listed transitions apply. `LAND` requires guard `hasEvidence` (non-empty string `evidenceRef`). `held` resumes to `gated` when `holdOrigin === 'gated'`, otherwise to `active`; `REPROPOSE` returns `held` to `proposed`. `landed` is final. Each accepted transition appends a `PhaseTransitionRecord` to `history`; hold entries record `origin`, and resume/repropose clear `holdReason` and `holdOrigin`.
- `packages/continuum-kernel/src/dispatch.machine.ts` starts at `queued` and allows `queued→claimed→running`, `running↔hitl_wait`, and terminal `completed`, `failed`, or `cancelled`. `CLAIM` sets `claimedBy`; `HITL_ASK` sets `hitlQuestion`; `HITL_ANSWER` clears it; terminal events set `outcome`, defaulting cancelled outcome to `"cancelled"`.
- `packages/continuum-kernel/src/driver.ts` `send` returns `null` and changes nothing when `actor.getSnapshot().can(event)` is false; otherwise it sends and returns the last `history` entry or `null`.
- `packages/graph/src/frontier.ts` classifies each node once as terminal, ready, or blocked, sorted by node id. Terminal means state trimmed/lowercased is in `TERMINAL_STATES`; missing state is non-terminal. Only `depends` edges between present nodes count, directed dependent→dependency. Unknown blockers are skipped in `partition`; blocker `ageMs` is `0` when no usable timestamp exists and is clamped at `0`. `loopBacks` sums duplicate `loopback` pairs and treats non-positive/non-finite counts as `1`.
- `packages/miner/src/substrate_miner/bridge.py` `load_pending` returns `[]` for `pending/memory` or a non-directory, skips unreadable/non-`skills`/non-dict-payload records, and never deletes held records in the shown code. `run_once` waits until a group's newest record is `QUIET_S` old, holds invalid/multi-skill/non-library/non-foreground groups, and unlinks only on HTTP 200 with a final status or on 400; 413/oversize holds, while 401, 5xx, and transport errors keep records. `drain_queue` posts queued bodies unchanged, unlinks on final 200, moves 400/413 to `rejected/`, and keeps other failures.
- `packages/miner/src/substrate_miner/token.py` `resolve` validates the surface against its regex before path joining and returns `None` on any unusable token file; `first_line` returns `None` for missing, non-file, empty, oversize, unreadable, or undecodable files.

## Connections

- `packages/continuum-kernel/src/phase-state.machine.ts` and `packages/continuum-kernel/src/dispatch.machine.ts` depend only on `xstate` (`assign`, `setup`); `packages/continuum-kernel/src/driver.ts` depends on `xstate` `createActor` and the phase machine.
- `packages/graph/src/frontier.ts` type-imports from `packages/mcp-server/src/loop-graph.ts` and otherwise uses no I/O.
- `packages/miner/src/substrate_miner/bridge.py` depends on `httpx`, the standard library, and `token.py`; `__main__.py` lazily imports `bridge`, `token`, and `monitor`. File-system paths and `SUBSTRATE_URL` are module-level constants/environment reads in `bridge.py`.

## Review notes

- Check version constants (`KERNEL_VERSION`, `PHASE_MACHINE_VERSION`, `DISPATCH_MACHINE_VERSION`) against any transition or context change, and check hardcoded `from` values in history actions against the actual source states.
- Check new phase/dispatch events against every state's `on` map, guards, and terminal states; in `driver.ts`, check `can` gating if event shapes change.
- Check `frontier.ts` changes for edge direction, `TERMINAL_STATES` membership, sorting, duplicate-node handling in `byId`, and the `ready + blocked + terminal` partition.
- Check `bridge.py` changes for path allowlists in `_target`, `_checked_url` scheme/host rules, bearer resolution order, held-state persistence, and which HTTP statuses unlink, reject, hold, or keep records; check `token.py` surface validation and `monitor.py` output stability (no timestamps beyond the passed-in `today`).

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
