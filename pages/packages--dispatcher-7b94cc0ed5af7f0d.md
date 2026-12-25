<!-- openwiki:v1 {"module":"packages/dispatcher","sourcesHash":"1465a97d60856fa1988e237b0467ac5450ba348ba5a7f35609df4659c3dc3d3f","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["packages/dispatcher/src/substrate_dispatcher/__init__.py","packages/dispatcher/src/substrate_dispatcher/__main__.py","packages/dispatcher/src/substrate_dispatcher/dispatch.py","packages/dispatcher/src/substrate_dispatcher/handoff.py","packages/dispatcher/src/substrate_dispatcher/host.py","packages/dispatcher/src/substrate_dispatcher/launcher.py","packages/dispatcher/src/substrate_dispatcher/linear.py","packages/dispatcher/src/substrate_dispatcher/mcp.py","packages/dispatcher/src/substrate_dispatcher/quota.py","packages/dispatcher/src/substrate_dispatcher/sessions.py","packages/dispatcher/src/substrate_dispatcher/worktree.py"]} -->
# packages/dispatcher

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module polls Linear for unstarted `dispatch:<​surface>` issues, resolves each to a substrate graph node, prepares a per-graph worktree, and launches and watches a Hermes or substrate-host session for it.

## Interface

- `packages/dispatcher/src/substrate_dispatcher/__init__.py` exports only `__version__`.
- `packages/dispatcher/src/substrate_dispatcher/__main__.py`: `main()` is the `python3 -m substrate_dispatcher` entry point; it parses `--once`, `--dry-run`, and `resume <​issue>`. `run_loop()` repeatedly calls `SessionRegistry.apply_resumes()`, `readopt()`, `hold_orphans()`, `reap()`, then `dispatch.tick()`. `resume()` calls `sessions.read_held()`, `find_held()`, and `request_resume()`; `acquire_lock()` and `make_log()` are used only by `main()`/`run_loop()`.
- `packages/dispatcher/src/substrate_dispatcher/dispatch.py`: `tick()` is called by `run_loop()`; `decide()`, `validate_ids()`, `make_launch_fn()`, `dispatch_disabled()`, `stormbreak_disabled()`, `comment_body()`, `tag()`, and `emit_launched()`/`emit_failed()`/`emit_transition()`/`emit_stormbreak()` are called by `tick()`, `sessions.py`, and `handoff.py`. `LaunchFn`, `PrelaunchFn`, and `Log` are the injected callable types.
- `packages/dispatcher/src/substrate_dispatcher/sessions.py`: `SessionRegistry` (`add()`, `note_launch()`, `forget_launch()`, `reap()`, `readopt()`, `hold_orphans()`, `hold()`, `apply_resumes()`, `capacity_left()`, `active_issue_ids()`, `active_graph_ids()`) and `Session` are used by `dispatch.tick()` and `__main__.py`; `landed_claim()`, `claim_comment_sessions()`, `read_held()`, `find_held()`, `request_resume()` are used by `tick()` and `__main__.py`.
- `packages/dispatcher/src/substrate_dispatcher/launcher.py`: `launch()`, `render_prompt()`, `build_argv()`, `child_env()`, and `Launched` are called via `dispatch.make_launch_fn()`; `IDENTIFIER_RE` and `NODE_ID_RE` are reused by `dispatch.validate_ids()` and `dispatch._safe_node()`.
- `packages/dispatcher/src/substrate_dispatcher/host.py`: `HostClient.launch()` is passed as `open_task` to `make_launch_fn()`; `RemoteTask` supplies `poll()`/`terminate()`/`kill()` to `SessionRegistry`; `HostRefused` is caught in `dispatch.py` and `sessions.py`.
- `packages/dispatcher/src/substrate_dispatcher/linear.py`: `LinearClient.dispatch_candidates()`, `comment_bodies()`, `comment()`, `remove_label()`, and `Candidate` are called by `tick()` and `SessionRegistry`.
- `packages/dispatcher/src/substrate_dispatcher/mcp.py`: `McpClient.call()`, `graph_find()`, and `graph_get()` are called by `tick()`, `sessions.py`, and `handoff.py`; `resolve_substrate_bearer()` is also used by `quota.py`.
- `packages/dispatcher/src/substrate_dispatcher/worktree.py`: `repo_checkout()`, `ensure_worktree()`, `validate_graph_id()`, `WorktreeRefused`, `BRANCH_PREFIX`, and `REPO_SLUG_RE` are called by `dispatch.py`, `launcher.py`, and `handoff.py`.
- `packages/dispatcher/src/substrate_dispatcher/handoff.py`: `make_prelaunch()` is injected into `make_launch_fn()` by `main()`; `prelaunch()`, `packet_arguments()`, `drift_findings()`, `post_handoff()`, `replay()`, and `context_from_packet()` call MCP tools `coord_drift_scan`, `coord_handoff`, and `coord_handoff_list`.
- `packages/dispatcher/src/substrate_dispatcher/quota.py`: `make_slo_fetcher()` is built in `main()` and passed as `slo` through `run_loop()` to `tick()`; `burn_breaches()` is called by `dispatch.stormbreak_breaches()`.

## Contracts

- `main()` refuses `--once` without `--dry-run` via `parser.error()`; non-dry-run mode takes an exclusive non-blocking `flock` on `dispatcher.lock` and returns `3` if held, and returns `2` if `LinearClient.from_env()` raises `RuntimeError`.
- `run_loop()` installs `SIGTERM`/`SIGINT` handlers only on the main thread, finishes the current iteration, restores prior handlers, and isolates exceptions from `apply_resumes()`, `readopt()`, `hold_orphans()`, `reap()`, and `tick()` by logging and continuing.
- `dispatch.decide()` only launches surfaces `hermes` and `claude-code`, skips held issues, and returns `comment` decisions for already-running, graph-busy, already-claimed (subject to `_lease_is_held()`), no-node, not-dispatchable, and at-capacity cases; `tick()` re-checks held/active state before calling `graph_find`.
- `SessionRegistry` defaults to `max_sessions=2`; `add()` raises `ValueError` on a duplicate issue or when `_held_slots()` reaches the cap, and `capacity_left()` counts live sessions plus pending `vm_tasks.json` records.
- `sessions.py` enforces `CLAIM_TIMEOUT_SECONDS=900` and `TERMINATE_GRACE_SECONDS=10` in `_reap_one()`: unclaimed exit or timeout posts a once-only comment, holds the issue, emits `dispatch.failed`, and terminates then kills; a terminated session keeps its slot until `poll()` returns non-`None`.
- Held state persists in `held.json` via `_write_private_json()` (atomic replace, `0600` file, `0700` directory); `read_held()` falls back to legacy `given_up.json` only when `held.json` does not exist, and returns `{}` on unreadable or corrupt data.
- `dispatch._comment_once()` and `sessions._comment_once()` suppress a marker comment if any of the last 50 Linear comment bodies contains `[<​marker>]`; `_maybe_emit_failed()` suppresses `dispatch.failed` for markers in `EVENT_RETRYABLE_MARKERS`.
- `validate_ids()` and `launcher.render_prompt()` reject identifiers not matching `IDENTIFIER_RE`, node ids not matching `NODE_ID_RE`, graph ids rejected by `worktree.validate_graph_id()`, and repo slugs not matching `REPO_SLUG_RE`; `tick()` holds the issue on `InvalidIds` with origin `proposed`.
- `worktree.ensure_worktree()` refuses with `WorktreeRefused` markers `invalid-graph-id`, `low-disk`, `path-conflict`, `no-checkout`, or `git-failed`; it checks free disk before any git call, reuses a git-registered worktree, and never deletes a directory. `repo_checkout()` refuses slugs whose checkout is under no configured root or whose origin does not match.
- `quota.stormbreak_breaches()`, `handoff.prelaunch()`, and `dispatch._emit()` are fail-open: exceptions, malformed replies, or `stored is False` are logged and do not raise into `tick()` or the launch path. `dispatch_disabled()` and `stormbreak_disabled()` read the last matching `KEY=[redacted] line in the env file, falling back to the process environment, on every tick.
- `host.HostClient.open_task()` raises `HostRefused` with `may_be_open=False` only for connect errors, `400`/`409`/`502`, and `401`/`403`; `RemoteTask.poll()` returns `2` after `UNREACHABLE_LIMIT=3` consecutive status failures or on `404`.
- `launcher.launch()` writes the prompt with `0600`, builds argv as a list, and passes only `CHILD_ENV_ALLOW` plus `SUBSTRATE_TOKENS_DIR` to the child; `child_env()` sets `TERM=dumb` and defaults `HOME=/root`.

## Connections

- Linear GraphQL at `[link removed]` (overridable via `SUBSTRATE_LINEAR_URL`) through `httpx`, in `packages/dispatcher/src/substrate_dispatcher/linear.py`.
- substrate-mcp JSON-RPC over HTTP at `[link removed]` (overridable via `SUBSTRATE_MCP_URL`), tools `graph_find`, `graph_get`, `events_emit`, `events_query`, `coord_drift_scan`, `coord_handoff`, `coord_handoff_list`, in `packages/dispatcher/src/substrate_dispatcher/mcp.py`.
- The `/slo` route on the same origin as the MCP URL, in `packages/dispatcher/src/substrate_dispatcher/quota.py`.
- substrate-host HTTP at `[link removed]` (overridable via `SUBSTRATE_HOST_URL`), endpoints `POST /tasks`, `GET /tasks/<​graph>/<​node>`, `POST .../terminate`, `POST .../kill`, in `packages/dispatcher/src/substrate_dispatcher/host.py`.
- Local `git` via `subprocess` argv lists, and the `hermes` binary (default `/usr/local/bin/hermes`, overridable via `SUBSTRATE_HERMES_BIN`), in `packages/dispatcher/src/substrate_dispatcher/worktree.py` and `launcher.py`.
- Filesystem state under `STATE_DIR` (default `/var/lib/substrate/dispatcher`): `held.json`, `vm_tasks.json`, `resume/`, `prompts/`, `sessions/`, `dispatcher.lock`; worktrees under `/var/lib/substrate/worktrees` or `SUBSTRATE_WORKTREE_ROOTS`; host task files under `/var/lib/substrate/agentos/tasks`.

## Review notes

- Check any change to `decide()` ordering against `tick()`'s pre-filter: `graph_find` is skipped for held, active, or non-dispatchable candidates, so `found` can be `None` for reasons other than no-node.
- Check `note_launch()`/`forget_launch()` pairing in `_launch_recorded()`: `WorktreeRefused` always forgets, `HostRefused` forgets only when `may_be_open` is false, and other exceptions forget only for non-`claude-code` surfaces.
- Check `emit_transition()` sequence handling: it reads up to `TRANSITION_READ_LIMIT=500` events descending, refuses to guess `seq` when the node's last transition is outside a truncated read, and skips already-held or non-held nodes.
- Check `_reap_one()` evidence order: claim decisions are deferred when `graph_get` or `comment_bodies` fails, and `landed_claim()` treats `claimed_by`, landed state transitions, and new claim-comment session ids as independent evidence.
- Check env-file parsing in `_env_switch()`: only the last matching line decides, and no other line is logged; the same parser backs both kill switches.
- Check `worktree` root handling: `repo_roots()` always includes `REPOS_ROOT`, and `ensure_worktree()` probes disk on `/` when no roots are configured but on the nearest existing root ancestor when they are.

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
