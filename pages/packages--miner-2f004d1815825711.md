<!-- openwiki:v1 {"module":"packages/miner","sourcesHash":"55a1e156758eeb918227f6634457ad2865ef07db5f57cb9d59c6f91dfda8a0f5","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/miner/hermes/substrate-skill-miner-monitor.sh","packages/miner/src/substrate_miner/__init__.py","packages/miner/src/substrate_miner/__main__.py","packages/miner/src/substrate_miner/bridge.py","packages/miner/src/substrate_miner/dataplane.py","packages/miner/src/substrate_miner/monitor.py","packages/miner/src/substrate_miner/token.py"]} -->
# packages/miner

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module bridges staged Hermes skill writes and queued proposals to substrate library proposals, and provides the cron precheck and result recording for transcript mining.

## Interface

- `packages/miner/src/substrate_miner/__main__.py`: `main(argv=None)` dispatches `bridge --once`, `monitor`, `mined <​conversation_id> [--pr N]...`, and `skip <​conversation_id> --reason {nothing_reusable,unreadable}`. `packages/miner/hermes/substrate-skill-miner-monitor.sh` sets `PYTHONPATH` and execs `python3 -m substrate_miner monitor`.
- `packages/miner/src/substrate_miner/bridge.py`: `ProposeClient` (`bearer()`, `send()`, `post()`, context manager), `run_once()`, `drain_queue()`, and helpers `load_pending()`, `group_by_name()`, `replay()`, `classify()`, `proposal_for()`, `base_tree()`, `library_names()`, `hermes_local_names()`, `settle_holds()`, `report_hold()`, `park_refused()`, `resolve_hint()`; types `Record`, `RunResult`; exceptions `Skip`, `BridgeError`, `BearerMissing`, `UnsafeURL`.
- `packages/miner/src/substrate_miner/dataplane.py`: `enabled()` and `DataplaneClient` with `create()`, `act()`, `query()`, built from a `ProposeClient`.
- `packages/miner/src/substrate_miner/monitor.py`: `claimed_output()` and `monitor_output()` over `TRANSCRIPTS`.
- `packages/miner/src/substrate_miner/token.py`: `resolve()`, `first_line()`, `single_token_refusal()`, called by `ProposeClient.bearer()` and `_bridge()` respectively.
- `packages/miner/src/substrate_miner/__init__.py`: docstring only in the source shown.

## Contracts

- `load_pending()` returns `[]` for a path under `pending/memory` or a non-directory, skips unreadable, non-`skills`, and non-dict-payload records, and groups records by normalized skill name in `created_at` order. `ready()` requires the newest record to be at least `QUIET_S = 120` seconds old.
- `classify()` proposes only library skills and new skills whose first operation is a foreground `create`; it holds `multi-skill-batch`, `invalid-name` (regex `^[a-z0-9][a-z0-9-]{0,63}$`), `hermes-local`, `new-skill-not-foreground`, and `no-base`. `replay()` rejects deletes, missing content, exact-match patch failures, unknown actions, and paths outside `SKILL.md` or `references/`, `templates/`, `scripts/`, `assets/`, including absolute, backslash, empty, `.`/`..`, `__pycache__`, and `.pyc` paths.
- `proposal_for()` requires `SKILL.md`, sends only differing files plus `SKILL.md`, and returns removed base paths sorted. `base_tree()` skips symlinked roots, `__pycache__`/`.git`, `.pyc`, symlinks, non-UTF-8, and NUL-containing files.
- `ProposeClient` accepts `https` to any host and `http` only to loopback, `localhost`, `*.ts.net`, or `100.64.0.0/10`, otherwise raising `UnsafeURL`; environment proxy handling is enabled only for `https`. `bearer()` resolves per-surface tokens only from the tokens directory and raises `BearerMissing` when absent.
- `run_once()` unlinks records only on `200` with status in `opened|existing|unchanged|declined`, or on `400` after refusal parking succeeds; `413` or bodies over `ROUTE_MAX_BYTES = 1_000_000` hold as `oversize`; `401`/`BearerMissing` stop and keep the remainder; transport and other statuses keep the group. `drain_queue()` posts queued bodies unchanged, requires `body.surface == expected_surface`, and moves `400`/`413`, oversize, unreadable, or mismatched files to `rejected/`.
- `token.resolve()` validates the surface with the same regex shape before joining it to the tokens directory; `first_line()` returns `None` for missing, non-regular, empty, oversize, unreadable, or undecodable files. `single_token_refusal()` returns only the variable name when a single-token variable is set.
- `DataplaneClient._call()` returns the decoded outcome dict or `None` on HTTP, bridge, JSON, or shape errors. `claimed_output()` claims at most `NEWEST = 100` transcripts oldest-first, skips settled `[mtime, size]` entries, and returns `None` when the plane does not answer or reports `dataplane.disabled`. `monitor_output()` lists the newest 100 by mtime sorted by id plus a `day` line.

## Connections

Code in these files depends on `httpx` and the Python standard library, on `SUBSTRATE_URL` and `SUBSTRATE_DATAPLANE` environment values, on fixed paths under `/root/.hermes`, `/root/.omp`, `/root/.grok`, `/root/agent-skills`, and `/var/lib/substrate`, on `POST /skills/propose` and the `/mcp` endpoint derived from it, and on feature keys `CF-SKILLS-04`, `CF-SKILLS-06`, and `CF-SKILLS-12` in `packages/miner/src/substrate_miner/bridge.py` and `packages/miner/src/substrate_miner/monitor.py`.

## Review notes

Check any change to unlink, hold, or `rejected/` paths against every status branch, since kept versus deleted records turn on them. Check changes to `SKILL_NAME_RE`, the surface literals `hermes`/`omp`/`grok-build`, `_checked_url()`, `first_line()`, or the tokens-directory resolution for bearer leakage or cross-surface attribution. Check `QUIET_S`, grouping of batch records, `_target()`/`_apply()` replay rules, and `proposal_for()` diff/remove computation for partial-skill proposals. Check `monitor.py` settled-cache updates, SHA comparison, claim ordering, and the stable no-timestamp output format.

<!-- openwiki:generated -->

## Files

- `packages/miner/hermes/substrate-skill-miner-monitor.sh`
- `packages/miner/src/substrate_miner/__init__.py`
- `packages/miner/src/substrate_miner/__main__.py`
- `packages/miner/src/substrate_miner/bridge.py`
- `packages/miner/src/substrate_miner/dataplane.py`
- `packages/miner/src/substrate_miner/monitor.py`
- `packages/miner/src/substrate_miner/token.py`
