<!-- openwiki:v1 {"module":"packages/dispatcher","sourcesHash":"eacc831f657a64db8cdd943699a43ef654f832c27e305230ccae225fb01883af","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/dispatcher/src/substrate_dispatcher/__init__.py","packages/dispatcher/src/substrate_dispatcher/__main__.py","packages/dispatcher/src/substrate_dispatcher/dispatch.py","packages/dispatcher/src/substrate_dispatcher/handoff.py","packages/dispatcher/src/substrate_dispatcher/host.py","packages/dispatcher/src/substrate_dispatcher/launcher.py","packages/dispatcher/src/substrate_dispatcher/linear.py","packages/dispatcher/src/substrate_dispatcher/mcp.py","packages/dispatcher/src/substrate_dispatcher/quota.py","packages/dispatcher/src/substrate_dispatcher/sessions.py","packages/dispatcher/src/substrate_dispatcher/worktree.py"]} -->
# packages/dispatcher

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module polls Linear for unstarted issues carrying a `dispatch:<​surface>` label, resolves each to a registered graph node, prepares a per-graph git worktree, and launches a watched agent session for it.

## Interface

- `packages/dispatcher/src/substrate_dispatcher/__init__.py` exports only `__version__`.
- `packages/dispatcher/src/substrate_dispatcher/__main__.py` provides `main()` for `python3 -m substrate_dispatcher`, `run_loop()` (the supervised reap → tick loop), `resume()` and `acquire_lock()`. `main()` wires together the Linear, MCP and host clients, the session registry and the launch function, and handles `--once`, `--dry-run` and the `resume <​issue>` subcommand.
- `packages/dispatcher/src/substrate_dispatcher/dispatch.py` provides one tick: `tick()`, the pure `decide()` decision function, `make_launch_fn()` composing worktree preparation with the surface-specific launch, `validate_ids()`, the `Decision` dataclass, `MARKERS`, and the fail-open event emitters `emit_launched()`, `emit_failed()`, `emit_transition()` and `emit_stormbreak()`.
- `packages/dispatcher/src/substrate_dispatcher/sessions.py` provides `SessionRegistry` (capacity, reaping, holding, re-adoption), the `Session` dataclass, `landed_claim()`, and the held-state helpers `read_held()`, `find_held()` and `request_resume()`.
- `packages/dispatcher/src/substrate_dispatcher/launcher.py` provides `render_prompt()`, `build_argv()`, `child_env()`, `launch()` and `GroupProcess` for direct Hermes sessions; `packages/dispatcher/src/substrate_dispatcher/host.py` provides `HostClient.launch()` and `RemoteTask` for `claude-code` VM tasks; `packages/dispatcher/src/substrate_dispatcher/handoff.py` provides `make_prelaunch()`, `packet_arguments()` and `replay()`.

## Contracts

- At most 2 concurrent sessions and one per issue; a graph with a live session or pending record is not launched again, and held issues are skipped until resumed.
- In non-dry-run mode the loop holds an exclusive flock and a second instance exits 3; `--once` without `--dry-run` is refused. `SUBSTRATE_DISPATCH_DISABLED=1` stops every tick before any call.
- A session with no landed claim within 900s, or that exits unclaimed, is commented once, loses its dispatch label, and its issue is held persistently across restarts. Terminated sessions get SIGTERM then SIGKILL after 10s; claimed sessions are capped at 4 hours.
- Launch records are written to disk before the launch call and dropped only when the failure proves no task was opened; invalid ids hold the issue instead of retrying.
- Worktree creation refuses unsafe graph ids, repos outside the configured roots, path conflicts, git failures, and free disk below the floor (default 5GiB). The Hermes child environment is allowlisted and the prompt contains validated ids only, never issue prose.
- Event emission, the `/slo` storm-breaker, and the pre-launch drift scan and handoff post are all fail-open: their failures are logged and never block a launch.

## Connections

- Linear GraphQL via `packages/dispatcher/src/substrate_dispatcher/linear.py` (poll, last-50 comments, comment creation, additive label removal); substrate-mcp over JSON-RPC/HTTP via `packages/dispatcher/src/substrate_dispatcher/mcp.py` (`graph_find`, `graph_get`, `events_*`, `coord_*`); the `/slo` probe in `packages/dispatcher/src/substrate_dispatcher/quota.py` reuses the MCP origin and bearer.
- substrate-host over loopback HTTP via `packages/dispatcher/src/substrate_dispatcher/host.py`; the `hermes` binary via `packages/dispatcher/src/substrate_dispatcher/launcher.py`; git worktrees via `packages/dispatcher/src/substrate_dispatcher/worktree.py`.
- Local state under the dispatcher state dir (`held.json`, `vm_tasks.json`, resume requests, prompts, session logs) and worktrees under the configured roots.

## Review notes

- Check any change to `decide()` ordering against held, already-running, claimed, graph-busy and capacity precedence, and that once-only comments stay gated on the last-50-comments tag scan.
- Check `SessionRegistry` changes preserve record-before-launch ordering, the pending-record slot accounting, and that reaping never declares a claim missing on unread evidence.
- Check id validation in `dispatch.py`, `launcher.py` and `worktree.py` stays consistent, since a mismatch either strands worktrees or holds issues permanently.
- Check secret handling: bearers and the Linear key must never reach logs, prompts, the child environment, or error text beyond the capped, redacted forms shown.

<!-- openwiki:generated -->

## Files

- `packages/dispatcher/src/substrate_dispatcher/__init__.py`
- `packages/dispatcher/src/substrate_dispatcher/__main__.py`
- `packages/dispatcher/src/substrate_dispatcher/dispatch.py`
- `packages/dispatcher/src/substrate_dispatcher/handoff.py`
- `packages/dispatcher/src/substrate_dispatcher/host.py`
- `packages/dispatcher/src/substrate_dispatcher/launcher.py`
- `packages/dispatcher/src/substrate_dispatcher/linear.py`
- `packages/dispatcher/src/substrate_dispatcher/mcp.py`
- `packages/dispatcher/src/substrate_dispatcher/quota.py`
- `packages/dispatcher/src/substrate_dispatcher/sessions.py`
- `packages/dispatcher/src/substrate_dispatcher/worktree.py`
