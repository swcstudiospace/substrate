<!-- openwiki:v1 {"module":"packages/dispatcher","sourcesHash":"86773f19b1f643c4c13ffa8160846af2145deac0ad7b7fd271ac3dce5c5f385f","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/dispatcher/src/substrate_dispatcher/__init__.py","packages/dispatcher/src/substrate_dispatcher/__main__.py","packages/dispatcher/src/substrate_dispatcher/dispatch.py","packages/dispatcher/src/substrate_dispatcher/handoff.py","packages/dispatcher/src/substrate_dispatcher/host.py","packages/dispatcher/src/substrate_dispatcher/launcher.py","packages/dispatcher/src/substrate_dispatcher/linear.py","packages/dispatcher/src/substrate_dispatcher/mcp.py","packages/dispatcher/src/substrate_dispatcher/quota.py","packages/dispatcher/src/substrate_dispatcher/sessions.py","packages/dispatcher/src/substrate_dispatcher/worktree.py"]} -->
# packages/dispatcher

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module polls Linear for `dispatch:<​surface>` issues, resolves each to a substrate graph node, prepares a git worktree, and launches and watches the corresponding agent session.

## Interface

- `packages/dispatcher/src/substrate_dispatcher/__init__.py` exports only `__version__`.
- `packages/dispatcher/src/substrate_dispatcher/__main__.py`: `main()` parses `--once`/`--dry-run`, acquires the dispatcher flock, builds clients and calls `run_loop()`; `run_loop()` repeatedly calls `registry.readopt()`, `registry.reap()` and `dispatch.tick()`. `make_log()` and `acquire_lock()` are its helpers.
- `packages/dispatcher/src/substrate_dispatcher/dispatch.py`: `tick()` is the per-poll entry point called by `run_loop()`; `decide()` returns a `Decision`; `make_launch_fn()` composes checkout, worktree, prelaunch and launch; `validate_ids()`, `dispatch_disabled()`, `stormbreak_disabled()`, `comment_body()`, `tag()` and the `emit_*` functions are used by `tick()` and `packages/dispatcher/src/substrate_dispatcher/sessions.py`.
- `packages/dispatcher/src/substrate_dispatcher/linear.py`: `LinearClient` (`dispatch_candidates()`, `comment_bodies()`, `comment()`, `remove_label()`) and the frozen `Candidate` dataclass, consumed by `tick()` and `SessionRegistry.reap()`.
- `packages/dispatcher/src/substrate_dispatcher/mcp.py`: `McpClient.call()`, `graph_find()` and `graph_get()`, plus `resolve_substrate_bearer()`, consumed by `tick()`, `reap()`, `packages/dispatcher/src/substrate_dispatcher/handoff.py` and `packages/dispatcher/src/substrate_dispatcher/quota.py`.
- `packages/dispatcher/src/substrate_dispatcher/host.py`: `HostClient.launch()`/`open_task()`/`status()`/`terminate()`/`kill()` and `RemoteTask.poll()`/`terminate()`/`kill()`, used as `open_task` in `make_launch_fn()` and as `proc` values in `sessions.py`.
- `packages/dispatcher/src/substrate_dispatcher/launcher.py`: `launch()`, `render_prompt()`, `build_argv()`, `child_env()` and `Launched`, used by `make_launch_fn()` and `host.py`.
- `packages/dispatcher/src/substrate_dispatcher/worktree.py`: `repo_checkout()`, `ensure_worktree()` and `validate_graph_id()`, used by `make_launch_fn()`, `launcher.py` and `dispatch.validate_ids()`.
- `packages/dispatcher/src/substrate_dispatcher/sessions.py`: `SessionRegistry` (`add()`, `reap()`, `readopt()`, `give_up()`, `note_vm_launch()`, `capacity_left()`, `active_issue_ids()`, `active_graph_ids()`), `Session` and `landed_claim()`/`claim_comment_sessions()`, used by `tick()` and `run_loop()`.
- `packages/dispatcher/src/substrate_dispatcher/handoff.py`: `make_prelaunch()` is injected into `make_launch_fn()` by `__main__.py`; `prelaunch()`, `packet_arguments()`, `goal_line()`, `drift_findings()`, `post_handoff()`, `context_from_packet()` and `replay()` are its other exports.
- `packages/dispatcher/src/substrate_dispatcher/quota.py`: `make_slo_fetcher()` is built in `__main__.py` and passed through `run_loop()` to `tick()`; `burn_breaches()`, `slo_url()` and `fetch_slo_snapshot()` support it.

## Contracts

- `__main__.py`: `--once` without `--dry-run` calls `parser.error()`; non-dry-run mode returns `3` when `acquire_lock()` gets `BlockingIOError`, and `2` when `LinearClient.from_env()` raises `RuntimeError`. `run_loop()` catches and logs exceptions from `readopt()`, `reap()` and `tick()` separately and continues; it restores prior `SIGTERM`/`SIGINT` handlers on exit.
- `dispatch.py`: `decide()` checks surface membership, `given_up`, active issue, missing node, active graph, held lease and capacity in that order. `tick()` returns `[]` before any Linear call when `dispatch_disabled()` is true; `_env_switch()` uses the last matching line in the env file, falling back to the process environment, and is on only for the exact value `1`. Per-candidate exceptions are logged and do not stop the tick.
- `dispatch.py`: `_comment_once()` posts only when none of the last 50 comment bodies contains the marker tag; `_maybe_emit_failed()` skips markers in `EVENT_RETRYABLE_MARKERS`. `stormbreak_breaches()` returns `[]` when there is no fetcher, the override is on, the fetch raises, or `burn_breaches()` raises. On `InvalidIds`, `tick()` comments once, calls `registry.give_up()` and does not retry that candidate in the same tick; on `WorktreeRefused`/`HostRefused` it comments once with the exception's marker.
- `dispatch.py` and `sessions.py`: `SessionRegistry.add()` raises `ValueError` on a duplicate issue or when `_held_slots()` reaches `max_sessions` (default `2`). `reap()` drops a claimed session only after `poll()` returns a code, terminates an unclaimed session at `CLAIM_TIMEOUT_SECONDS`, then kills after `TERMINATE_GRACE_SECONDS` if it is still running.
- `sessions.py`: `give_up()` removes the VM record before persisting `given_up.json`; both JSON files are written via a `0600` temporary file and `os.replace()`. Corrupt or unreadable persisted files log a message and start empty.
- `worktree.py`: `validate_graph_id()` rejects values failing `GRAPH_ID_RE`, containing `..`, or ending `.lock`/`.`; `ensure_worktree()` refuses before any git call when free space is below `min_free_bytes()`, and refuses a path that exists but is not git-registered.
- `launcher.py`: `render_prompt()` raises `ValueError` for identifiers, node ids, graph ids, repo slugs or worktree paths failing its checks; the prompt file is opened `0600`; `child_env()` copies only the allowlisted keys plus `SUBSTRATE_TOKENS_DIR` when present.

## Connections

- Linear GraphQL over `httpx` in `linear.py`; substrate-mcp JSON-RPC over `httpx` in `mcp.py` (tools include `graph_find`, `graph_get`, `events_emit`, `coord_drift_scan`, `coord_handoff`, `coord_handoff_list`); the `/slo` endpoint derived from the MCP URL in `quota.py`; substrate-host HTTP in `host.py`.
- Local state under `launcher.STATE_DIR` and `sessions.py` paths (`given_up.json`, `vm_tasks.json`), worktrees under `worktree.worktree_root()`, and `TASKS_DIR` in `host.py`.
- `git` subprocesses in `worktree.py` and the Hermes subprocess in `launcher.py`; environment variables read at import or call time across `__main__.py`, `launcher.py`, `mcp.py`, `host.py`, `quota.py` and `worktree.py`.

## Review notes

- Check any change to `decide()` ordering, `EVENT_RETRYABLE_MARKERS`, `MARKERS` or `_comment_once()` against the once-only and no-retry behaviour in `tick()`.
- Check changes to `SessionRegistry._held_slots()`, `note_vm_launch()`/`forget_vm_launch()` ordering in `dispatch._launch_recorded()`, and `_load_vm_tasks()` validation, since pending VM records affect capacity and re-adoption.
- Check `landed_claim()` and `_claim_is_fresh()` together with `reap()`'s deferred-decision branches when claim evidence changes.
- Check that new launch paths still call `validate_ids()` before `repo_checkout()`/`ensure_worktree()`, and that exceptions in `prelaunch`, `_emit`, drift scan and SLO fetch remain caught at their current call sites.
- Check error-text paths in `host.py` and `linear.py`/`mcp.py` for the existing truncation behaviour when adding new fields.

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
