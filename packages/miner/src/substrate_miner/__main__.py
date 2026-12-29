"""python3 -m substrate_miner bridge --once | monitor

bridge --once   one tick of the Hermes pending-skill bridge, then the Omp and Grok queue drains;
                prints one summary line; exits 1 when the bearer is missing or refused (401), and
                without running when SUBSTRATE_TOKEN or SUBSTRATE_TOKEN_FILE is set or
                SUBSTRATE_URL would expose the bearer
monitor         the substrate-skill-miner cron precheck (stable output; no timestamps)
mined | skip    record the result of a transcript the precheck claimed
"""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, datetime


def _bridge() -> int:
    from . import bridge, token

    variable = token.single_token_refusal()
    if variable:
        print(f"[skills-bridge] refused: {variable} is set, but one run serves three surfaces; "
              "unset it (bearers come from the tokens dir)", file=sys.stderr)
        return 1
    try:
        return _tick()
    except bridge.UnsafeURL as error:
        print(f"[skills-bridge] refused: {error}", file=sys.stderr)
        return 1


def _tick() -> int:
    from . import bridge, dataplane

    with bridge.ProposeClient() as hermes_client:
        plane = dataplane.DataplaneClient(hermes_client) if dataplane.enabled() else None
        tick = bridge.run_once(hermes_client, plane=plane)
    # Drains post queued bodies unchanged, so each drain authenticates as the
    # body's surface: the route refuses a mismatched body surface with 403.
    with bridge.ProposeClient(surface="omp") as omp_client:
        omp = bridge.drain_queue(bridge.OMP_QUEUE, "omp", omp_client)
    with bridge.ProposeClient(surface="grok-build") as grok_client:
        grok = bridge.drain_queue(bridge.GROK_QUEUE, "grok-build", grok_client)
    ok = tick.ok and omp.ok and grok.ok
    print(
        f"[skills-bridge] proposed={tick.proposed} rejected={tick.rejected} held={tick.held} "
        f"kept={tick.kept} waiting={tick.waiting} "
        f"queue_proposed={omp.proposed + grok.proposed} queue_rejected={omp.rejected + grok.rejected} "
        f"queue_kept={omp.kept + grok.kept} bearer={'ok' if ok else 'missing-or-refused'}",
        flush=True,
    )
    return 0 if ok else 1


def _monitor() -> int:
    from . import bridge, dataplane
    from .monitor import TRANSCRIPTS, claimed_output, monitor_output

    today = datetime.now(UTC).strftime("%Y-%m-%d")
    output = None
    if dataplane.enabled():
        try:
            with bridge.ProposeClient() as client:
                output = claimed_output(dataplane.DataplaneClient(client), TRANSCRIPTS, today)
        except bridge.UnsafeURL as error:
            print(f"[skills-miner] no claims: {error}", file=sys.stderr)
    sys.stdout.write(monitor_output(TRANSCRIPTS, today) if output is None else output)
    return 0


def _result(conversation_id: str, action: str, data: dict[str, object]) -> int:
    from . import bridge, dataplane, monitor

    with bridge.ProposeClient() as client:
        outcome = dataplane.DataplaneClient(client).act(
            monitor.MINING, f"{bridge.SURFACE}|{conversation_id}", action, data)
    if outcome and outcome.get("ok") is True:
        return 0
    print(f"[skills-miner] result not recorded: {(outcome or {}).get('error', 'no answer')}",
          file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python3 -m substrate_miner")
    sub = parser.add_subparsers(dest="command", required=True)
    bridge_parser = sub.add_parser("bridge", help="one bridge tick")
    bridge_parser.add_argument("--once", action="store_true", required=True, help="run one tick and exit")
    sub.add_parser("monitor", help="the substrate-skill-miner cron precheck")
    mined = sub.add_parser("mined", help="record a claimed transcript as mined")
    mined.add_argument("conversation_id")
    mined.add_argument("--pr", type=int, action="append", default=[])
    skipped = sub.add_parser("skip", help="record a claimed transcript as skipped")
    skipped.add_argument("conversation_id")
    skipped.add_argument("--reason", choices=["nothing_reusable", "unreadable"], required=True)
    args = parser.parse_args(argv)
    if args.command == "mined":
        return _result(args.conversation_id, "mine", {"prNumbers": args.pr})
    if args.command == "skip":
        return _result(args.conversation_id, "skip", {"reason": args.reason})
    return _bridge() if args.command == "bridge" else _monitor()


if __name__ == "__main__":
    sys.exit(main())
