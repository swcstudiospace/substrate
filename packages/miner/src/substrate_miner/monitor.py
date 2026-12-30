"""Precheck for the Hermes cron job substrate-skill-miner (D-13).

Hermes runs the job's --monitor-script before every tick and suppresses the agent run when the
script's stdout is byte-identical to the previous tick's. So the output carries no timestamps: the
newest 100 captured Cursor transcripts (by mtime, listed sorted by id) and today's UTC date, which
changes once a day and so gives the miner its daily pass over other surfaces' sessions.
"""

from __future__ import annotations

import hashlib
import json
import socket
from pathlib import Path
from typing import Any

TRANSCRIPTS = Path("/var/lib/substrate/transcripts/cursor")
NEWEST = 100
MINING = "CF-SKILLS-12"
# Transcripts already settled, by id: [mtime, size], so a tick does not ask about them again.
SETTLED = Path("/var/lib/substrate/miner/mined-seen.json")


def claimed_output(plane: Any, directory: Path | str = TRANSCRIPTS, today: str = "",
                   settled_path: Path | str = SETTLED) -> str | None:
    """Claim up to NEWEST unmined transcripts, oldest first; None when the server does not answer."""
    root, settled_path = Path(directory), Path(settled_path)
    try:
        settled = json.loads(settled_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        settled = {}
    entries: list[tuple[float, str, int, Path]] = []
    if root.is_dir():
        for path in root.glob("*.jsonl"):
            try:
                info = path.stat()
            except OSError:
                continue
            entries.append((info.st_mtime, path.stem, info.st_size, path))
    claimed: list[str] = []
    session = f"monitor-{socket.gethostname()}"[:128]
    for mtime, conversation_id, size, path in sorted(entries):
        if len(claimed) == NEWEST:
            break
        if settled.get(conversation_id) == [mtime, size]:
            continue
        try:
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError:
            continue
        outcome = plane.create(MINING, {"transcriptId": conversation_id, "contentSha256": sha})
        if outcome is None or outcome.get("code") == "dataplane.disabled":
            return None
        if outcome.get("ok") is not True:
            continue
        record = outcome["record"]
        key, state = record["key"], record["state"]
        if state in ("mined", "skipped"):
            if record["data"]["contentSha256"] == sha:
                settled[conversation_id] = [mtime, size]
                continue
            changed = plane.act(MINING, key, "changed", {"contentSha256": sha})
            state = "available" if changed and changed.get("ok") is True else state
        if state != "available":
            continue
        taken = plane.act(MINING, key, "claim", {"session": session})
        if taken and taken.get("ok") is True:
            claimed.append(conversation_id)
    try:
        settled_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        settled_path.write_text(json.dumps(settled), encoding="utf-8")
    except OSError:
        pass
    lines = [f"transcript {conversation_id}" for conversation_id in sorted(claimed)]
    lines.append(f"day {today}")
    return "\n".join(lines) + "\n"


def monitor_output(directory: Path | str = TRANSCRIPTS, today: str = "") -> str:
    root = Path(directory)
    entries: list[tuple[float, str]] = []
    if root.is_dir():
        for path in root.glob("*.jsonl"):
            try:
                if path.is_file():
                    entries.append((path.stat().st_mtime, path.stem))
            except OSError:
                continue
    newest = sorted(entries, key=lambda e: (e[0], e[1]), reverse=True)[:NEWEST]
    lines = [f"transcript {conversation_id}" for conversation_id in sorted(cid for _, cid in newest)]
    lines.append(f"day {today}")
    return "\n".join(lines) + "\n"
