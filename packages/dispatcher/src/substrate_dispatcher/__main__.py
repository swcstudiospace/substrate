"""``python3 -m substrate_dispatcher``: the supervised dispatch loop (D-10, D-14, D-15).

Default mode runs reap → tick every POLL_INTERVAL_SECONDS until SIGTERM/SIGINT. ``--once --dry-run``
runs one reap and one tick. ``--dry-run`` logs decisions and writes nothing. ``resume <issue>``
asks the running loop to release one held issue (Linear identifier or issue id). ``--once`` alone is
refused: a real launch must stay under the loop's D-14 watch (claim timeout, SIGTERM→SIGKILL,
registry). The real (non-dry) mode holds an exclusive flock on LOCK_PATH, so only one dispatcher
can launch sessions; a second one
exits 3 without polling. Launches go through dispatch.make_launch_fn (D-12 worktree, then D-13
hermes chat for dispatch:hermes or a substrate-host VM task for dispatch:claude-code, D-06). Every
line goes to stderr with the ``[substrate-dispatcher]`` prefix (journal). Each tick first reads the
substrate ``/slo`` burn snapshot (quota.py) and storm-breaks every launch while either quota SLO
is breaching, unless ``SUBSTRATE_STORMBREAK_DISABLED=1``.
"""

from __future__ import annotations

import argparse
import fcntl
import os
import signal
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Mapping, TextIO

from .dispatch import LaunchFn, Log, make_launch_fn, tick
from .handoff import make_prelaunch
from .host import HostClient
from .launcher import STATE_DIR
from .linear import LinearClient
from .mcp import McpClient
from .quota import make_slo_fetcher
from .sessions import SessionRegistry, find_held, read_held, request_resume

POLL_INTERVAL_SECONDS = 30  # D-10
LOCK_PATH = STATE_DIR / "dispatcher.lock"
LOG_PREFIX = "[substrate-dispatcher]"
DEFAULT_ENV_FILE = "/etc/substrate/substrate.env"


def make_log(stream: TextIO | None = None) -> Log:
    def log(line: str) -> None:
        print(f"{LOG_PREFIX} {line}", file=stream or sys.stderr, flush=True)

    return log


def acquire_lock(path: Path) -> int | None:
    """An fd holding an exclusive flock on path, or None when another process holds it."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    return fd


def run_loop(
    *,
    linear: Any,
    mcp: Any,
    registry: SessionRegistry,
    launch_fn: LaunchFn,
    env_file: Path,
    environ: Mapping[str, str],
    sleep: Callable[[float], Any] | None = None,
    clock: Callable[[], float] = time.time,
    iterations: int | None = None,
    dry_run: bool = False,
    log: Log,
    slo: Callable[[], Any] | None = None,
) -> int:
    """resume → readopt → hold orphans → reap → tick → sleep until ``iterations`` ran or SIGTERM/SIGINT; returns iterations run.

    A signal sets the stop flag: the current iteration finishes and the loop returns. The
    default sleep waits on that flag, so a stop never waits out the poll interval.
    ``slo`` is the U4 burn probe handed to every tick.
    """
    stop = threading.Event()
    sleep = sleep or stop.wait
    previous: dict[int, Any] = {}
    if threading.current_thread() is threading.main_thread():
        for signum in (signal.SIGTERM, signal.SIGINT):
            previous[signum] = signal.signal(signum, lambda *_: stop.set())
    ran = 0
    try:
        while not stop.is_set():
            if not dry_run:
                try:
                    registry.apply_resumes(mcp=mcp, linear=linear)
                except Exception as exc:  # noqa: BLE001 — the loop outlives any one failure
                    log(f"resume failed: {type(exc).__name__}: {exc}")
                try:
                    registry.readopt()
                except Exception as exc:  # noqa: BLE001 — the loop outlives any one failure
                    log(f"readopt failed: {type(exc).__name__}: {exc}")
                try:
                    registry.hold_orphans(mcp=mcp, linear=linear, log=log)
                except Exception as exc:  # noqa: BLE001 — the loop outlives any one failure
                    log(f"restart reconcile failed: {type(exc).__name__}: {exc}")
            try:
                registry.reap(clock(), mcp=mcp, linear=linear, log=log)
            except Exception as exc:  # noqa: BLE001 — the loop outlives any one failure
                log(f"reap failed: {type(exc).__name__}: {exc}")
            try:
                tick(
                    linear=linear, mcp=mcp, registry=registry, launch_fn=launch_fn,
                    env_file=env_file, environ=environ, dry_run=dry_run, log=log, slo=slo,
                )
            except Exception as exc:  # noqa: BLE001
                log(f"tick failed: {type(exc).__name__}: {exc}")
            ran += 1
            if (iterations is not None and ran >= iterations) or stop.is_set():
                break
            sleep(POLL_INTERVAL_SECONDS)
    finally:
        for signum, handler in previous.items():
            signal.signal(signum, handler)
    if stop.is_set():
        log(f"stop signal received; exiting after {ran} iteration(s)")
    return ran


def resume(ref: str, log: Log) -> int:
    """File a resume request for a held issue; the loop applies it (it owns held.json)."""
    held = read_held(STATE_DIR, log)
    issue_id = find_held(held, ref)
    if issue_id is None:
        names = ", ".join(sorted(r.get("identifier") or i for i, r in held.items())) or "none"
        print(f"substrate_dispatcher: {ref} is not held (held: {names})", file=sys.stderr)
        return 1
    # File the request under the stored identifier/id, not the operator's spelling
    # (Linear identifiers are case-insensitive; find_held already matched loosely).
    canonical = held[issue_id].get("identifier") or issue_id
    try:
        request_resume(STATE_DIR, canonical)
    except (ValueError, OSError) as exc:
        print(f"substrate_dispatcher: resume failed: {exc}", file=sys.stderr)
        return 1
    log(f"resume requested for {ref}; re-add its dispatch label if it was removed")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="substrate_dispatcher",
        description="Supervised dispatch loop: Linear dispatch:<surface> → Hermes session.",
    )
    parser.add_argument(
        "--once", action="store_true", help="with --dry-run: run one reap and one tick, then exit"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="log decisions, write nothing (takes no lock)"
    )
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("resume", help="release a held issue").add_argument(
        "issue", help="Linear identifier or issue id"
    )
    args = parser.parse_args(argv)
    if args.command == "resume":
        return resume(args.issue, make_log())
    if args.once and not args.dry_run:
        # A real launch outlives one tick; only the loop enforces the D-14 claim timeout and kill.
        parser.error("--once requires --dry-run; real dispatch runs only as the supervised loop")
    log = make_log()

    lock_fd: int | None = None
    if not args.dry_run:
        lock_fd = acquire_lock(LOCK_PATH)
        if lock_fd is None:
            print(f"another substrate-dispatcher holds {LOCK_PATH}", file=sys.stderr)
            return 3
    try:
        try:
            linear = LinearClient.from_env()
        except RuntimeError as exc:
            print(f"substrate_dispatcher: {exc}", file=sys.stderr)
            return 2
        mcp = McpClient.from_env()
        host = HostClient.from_env()
        # U4: the burn probe rides the same base URL and bearer as the MCP client.
        slo = make_slo_fetcher()
        try:
            run_loop(
                linear=linear,
                mcp=mcp,
                # D24-05: the registry re-reads held.json before the first tick; D43-A: and
                # vm_tasks.json, whose VM tasks readopt() re-adopts from substrate-host.
                registry=SessionRegistry(state_dir=STATE_DIR, log=log, host=host),
                # U3: the launch path writes the signed handoff packet and runs the
                # pre-launch drift scan over the worktree, both fail-open.
                launch_fn=make_launch_fn(log=log, open_task=host.launch, prelaunch=make_prelaunch(mcp)),
                env_file=Path(os.environ.get("SUBSTRATE_ENV_FILE") or DEFAULT_ENV_FILE),
                environ=os.environ,
                iterations=1 if args.once else None,
                dry_run=args.dry_run,
                log=log,
                slo=slo,
            )
        finally:
            host.close()
            mcp.close()
            linear.close()
    finally:
        if lock_fd is not None:
            os.close(lock_fd)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
