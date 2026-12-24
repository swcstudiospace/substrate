"""D-14 session registry: the cap, the claim watch and the 15-minute claim timeout.

A dispatched Hermes session either lands its claim or ends without one. A session that ends
without a claim — its process exits first, or CLAIM_TIMEOUT_SECONDS pass — gets one Linear
comment, loses its ``dispatch:<surface>`` label and its issue is held: tick never launches a held
issue, across restarts, until an operator resumes it (``substrate_dispatcher resume <issue>``).
A Hermes session that a dispatcher restart cut off before its node landed is held the same way.

Landed-claim evidence is any of: the node's ``claimed_by`` is the session's surface; the node
reached a LANDED_STATES state it did not have at launch; or a 02-01 Mirror.claim comment
(``Claimed by <surface> — session <id> (graph <gid>, node <nid>)``) whose session id was not on
the issue before launch. 02-05's graph_complete ends in index.releaseNode, which nulls
``claimed_by``, so a claim completed (or released) between two reaps still counts as landed.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable

from . import dispatch
from .host import TASKS_DIR, HostClient, HostRefused, RemoteTask

# Must outlast one Hermes 429 rate-limit backoff (HERMES_RATE_LIMIT_BACKOFF_SECONDS) plus startup:
# in 02-08 a 600 s timeout equal to that backoff turned every first-call 429 into a certain
# [claim-timeout] before Hermes could retry (D-14 amended 2026-09-25 by the owner).
HERMES_RATE_LIMIT_BACKOFF_SECONDS = 600
CLAIM_TIMEOUT_SECONDS = 900
# Hermes was seen ignoring SIGTERM (02-09 tracer): terminate, then kill once this has passed.
TERMINATE_GRACE_SECONDS = 10
LANDED_STATES = frozenset({"started_review", "completed"})
# D43-A: a persisted VM task that substrate-host stays unreachable for is dropped after this many
# failed re-adoption attempts in a row.
READOPT_UNREACHABLE_LIMIT = 60
# The 15-minute claim timeout: a younger record's 404 means the host may still be opening the task.
PENDING_GRACE_S = 900
VM_SURFACE = "claude-code"
# Launch records of every surface; the name predates the Hermes records.
VM_TASKS_FILE = "vm_tasks.json"
HELD_FILE = "held.json"
# The pre-hold list of issue ids, read while held.json does not exist yet.
LEGACY_GIVEN_UP_FILE = "given_up.json"
RESUME_DIR = "resume"
# A Linear identifier or issue id, safe as a resume request file name.
RESUME_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")
VM_RECORD_TEXT_FIELDS = (
    "issue_id", "identifier", "graph_id", "node_id", "surface", "dispatch_label_id", "repo",
)

Log = Callable[[str], None]


@dataclass
class Session:
    issue_id: str
    identifier: str
    graph_id: str
    node_id: str
    surface: str
    dispatch_label_id: str
    proc: Any
    pid: int
    started_at: float
    log_path: Path
    claimed_at: float | None = None
    claim_session: str | None = None
    terminated_at: float | None = None
    launch_state: str | None = None
    prior_claim_sessions: frozenset[str] = frozenset()
    repo: str = ""


def _claim_comment_re(*, surface: str, graph_id: str, node_id: str) -> re.Pattern[str]:
    return re.compile(
        rf"^Claimed by {re.escape(surface)} — session (\S+) "
        rf"\(graph {re.escape(graph_id)}, node {re.escape(node_id)}\)"
    )


def _claim_ids(bodies: Iterable[str], *, surface: str, graph_id: str, node_id: str) -> list[str]:
    pattern = _claim_comment_re(surface=surface, graph_id=graph_id, node_id=node_id)
    return [m.group(1) for body in bodies if (m := pattern.match(body))]


def claim_comment_sessions(
    bodies: Iterable[str], *, surface: str, graph_id: str, node_id: str
) -> set[str]:
    """Session ids of the 02-01 claim comments for exactly this surface, graph and node."""
    return set(_claim_ids(bodies, surface=surface, graph_id=graph_id, node_id=node_id))


def _new_claim_session(session: Session, bodies: Iterable[str]) -> str | None:
    ids = _claim_ids(
        bodies, surface=session.surface, graph_id=session.graph_id, node_id=session.node_id
    )
    return next((sid for sid in ids if sid not in session.prior_claim_sessions), None)


def _claim_is_fresh(node: dict, now: float) -> bool:
    """True unless the node's ``lease_expires_at`` is present and in the past.

    A stored ``claimed_by`` outlives its lease when no reaper clears it; only
    a live claim is landed-claim evidence. Missing or unparseable expiry
    keeps the old rule (fail-open toward landed: the reap still watches).
    """
    expires_at = node.get("lease_expires_at")
    if not isinstance(expires_at, str) or not expires_at:
        return True
    try:
        expiry = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
    except ValueError:
        return True
    return expiry.timestamp() >= now


def landed_claim(
    session: Session, node: dict | None, bodies: Iterable[str], *, now: float | None = None
) -> tuple[str, str | None] | None:
    """The landed-claim rule: (evidence, claim session id or None), or None without evidence."""
    node = node or {}
    if node.get("claimed_by") == session.surface and _claim_is_fresh(node, time.time() if now is None else now):
        return ("claimed_by", node.get("claim_session"))
    new_session = _new_claim_session(session, bodies)
    if (
        node.get("state") in LANDED_STATES
        and isinstance(session.launch_state, str)
        and session.launch_state not in LANDED_STATES
    ):
        return ("state", new_session)
    if new_session is not None:
        return ("comment", new_session)
    return None


def _vm_key(graph_id: str, node_id: str) -> str:
    """The VM task record key: ``graph_id/node_id``, one record per graph node."""
    return f"{graph_id}/{node_id}"


def _valid_vm_record(record: object) -> bool:
    """True for a record shaped as ``SessionRegistry`` writes it; the claim evidence is optional."""
    if not isinstance(record, dict):
        return False
    if not all(isinstance(record.get(field), str) for field in VM_RECORD_TEXT_FIELDS):
        return False
    if not isinstance(record.get("started_at"), (int, float)):
        return False
    claimed_at = record.get("claimed_at")
    if claimed_at is not None and not isinstance(claimed_at, (int, float)):
        return False
    claim_session = record.get("claim_session")
    if claim_session is not None and not isinstance(claim_session, str):
        return False
    if not isinstance(record.get("launch_state"), (str, type(None))):
        return False
    prior = record.get("prior_claim_sessions", [])
    return isinstance(prior, list) and all(isinstance(sid, str) for sid in prior)


def _vm_record(
    *, issue_id: str, identifier: str, graph_id: str, node_id: str, dispatch_label_id: str,
    surface: str, repo: str, started_at: float, launch_state: str | None,
    prior_claim_sessions: frozenset[str],
) -> dict:
    """The persisted launch record: ids, the start time, the node state at launch and prior claim
    session ids only."""
    return {
        "issue_id": issue_id, "identifier": identifier, "graph_id": graph_id, "node_id": node_id,
        "surface": surface, "dispatch_label_id": dispatch_label_id, "started_at": started_at,
        "repo": repo, "launch_state": launch_state,
        "prior_claim_sessions": sorted(prior_claim_sessions),
    }


def _write_private_json(path: Path, payload: object) -> None:
    """Atomically replace ``path`` with ``payload`` as JSON: a 0600 file in a 0700 directory."""
    tmp = path.with_suffix(".json.tmp")
    try:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, sort_keys=True)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def read_held(state_dir: Path, log: Log) -> dict[str, dict]:
    """The persisted held records by Linear issue id; the legacy given-up list while none exist.

    A held.json that exists but is unreadable or corrupt fails closed to empty: falling
    back to a legacy given_up.json whose unlink failed would resurrect ids already
    resumed in held.json. The legacy list is read only when held.json does not exist.
    """
    try:
        raw = (state_dir / HELD_FILE).read_text(encoding="utf-8")
    except FileNotFoundError:
        raw = None
    except OSError as exc:
        log(f"{HELD_FILE} unreadable ({type(exc).__name__}); starting with no held records")
        return {}
    if raw is not None:
        try:
            data = json.loads(raw)
        except ValueError:
            data = None
        if isinstance(data, dict) and all(isinstance(r, dict) for r in data.values()):
            return data
        log(f"{HELD_FILE} corrupt; starting with no held records")
        return {}
    try:
        raw = (state_dir / LEGACY_GIVEN_UP_FILE).read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    except OSError as exc:
        log(f"{LEGACY_GIVEN_UP_FILE} unreadable ({type(exc).__name__}); starting with no held records")
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        data = None
    if isinstance(data, list):
        return {
            issue_id: {"identifier": "", "graph_id": "", "node_id": "", "reason": "given-up", "origin": "active"}
            for issue_id in data
            if isinstance(issue_id, str)
        }
    log(f"{LEGACY_GIVEN_UP_FILE} corrupt; starting with no held records")
    return {}


def find_held(held: dict[str, dict], ref: str) -> str | None:
    """The issue id of the held record named by issue id or Linear identifier (case-insensitive)."""
    if ref in held:
        return ref
    folded = ref.casefold()
    return next(
        (
            issue_id
            for issue_id, record in held.items()
            if issue_id.casefold() == folded or (record.get("identifier") or "").casefold() == folded
        ),
        None,
    )


def request_resume(state_dir: Path, ref: str) -> None:
    """Ask the dispatcher loop, which owns the held records, to resume one issue on its next pass."""
    if not RESUME_REF_RE.fullmatch(ref):
        raise ValueError(f"invalid issue reference {ref!r}")
    requests = state_dir / RESUME_DIR
    requests.mkdir(mode=0o700, parents=True, exist_ok=True)
    (requests / ref).touch(mode=0o600)


class SessionRegistry:
    """Dispatched sessions by Linear issue id: at most ``max_sessions``, one per issue (D-14).

    A terminated session keeps its slot until its process has exited or been killed.
    Held issues survive a restart (D24-05, DISP-06): with ``state_dir`` the registry
    loads ``held.json`` (0600, atomic replace) at construction and saves on every
    change, so a new process never relaunches a held issue. Every launch is recorded
    in ``vm_tasks.json`` the same way until its session leaves: ``readopt`` re-adopts
    the VM tasks substrate-host still holds (D43-A), and ``hold_orphans`` holds the
    Hermes sessions that ended with the previous process.
    """

    def __init__(
        self, max_sessions: int = 2, *, state_dir: Any = None, log: Log | None = None,
        host: HostClient | None = None,
    ) -> None:
        self.max_sessions = max_sessions
        self._sessions: dict[str, Session] = {}
        self.held: dict[str, dict] = {}
        self._log: Log = log or (lambda line: print(f"[substrate-dispatcher] {line}", file=sys.stderr))
        self._host = host
        self._vm_tasks: dict[str, dict] = {}
        self._vm_failures: dict[str, int] = {}
        self._state_dir = Path(state_dir) if state_dir is not None else None
        self._vm_tasks_path = self._state_dir / VM_TASKS_FILE if self._state_dir is not None else None
        if self._state_dir is not None:
            self.held = read_held(self._state_dir, self._log)
        if self._vm_tasks_path is not None:
            self._load_vm_tasks()

    def _save_held(self) -> bool:
        """Atomically persist the held records (0600); the legacy list goes once they are on disk."""
        if self._state_dir is None:
            return True
        try:
            _write_private_json(self._state_dir / HELD_FILE, self.held)
        except OSError as exc:
            self._log(f"held.json save failed ({type(exc).__name__}); restart protection may relaunch")
            return False
        try:
            (self._state_dir / LEGACY_GIVEN_UP_FILE).unlink(missing_ok=True)
        except OSError as exc:
            self._log(f"legacy given_up.json unlink failed ({type(exc).__name__}); held.json already saved")
        return True

    def _load_vm_tasks(self) -> None:
        """Re-read the persisted VM task records before the first tick (D43-A); corrupt starts empty."""
        assert self._vm_tasks_path is not None
        try:
            raw = self._vm_tasks_path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return
        except OSError as exc:
            self._log(f"vm_tasks.json unreadable ({type(exc).__name__}); VM tasks are not re-adopted")
            return
        try:
            records = json.loads(raw)
        except ValueError:
            records = None
        if not isinstance(records, dict) or not all(_valid_vm_record(r) for r in records.values()):
            self._log("vm_tasks.json corrupt; starting with no VM task records")
            return
        for record in records.values():
            self._vm_tasks[_vm_key(record["graph_id"], record["node_id"])] = record

    def _save_vm_tasks(self) -> None:
        """Atomically persist the VM task records (0600); a failed save can leave a stale record."""
        assert self._vm_tasks_path is not None
        try:
            _write_private_json(self._vm_tasks_path, self._vm_tasks)
        except OSError as exc:
            self._log(f"vm_tasks.json save failed ({type(exc).__name__}); restart re-adoption may be stale")

    def hold(
        self, issue_id: str, *, identifier: str, graph_id: str, node_id: str, reason: str,
        mcp: Any = None, origin: str = "active", label_id: str | None = None,
    ) -> None:
        """Hold an issue until an operator resumes it, and record the hold on its node.

        The hold is saved before the launch record goes, so a crash between the two saves leaves
        a held issue, never a forgotten one. ``label_id`` is a dispatch label still to be removed.
        """
        record = {
            "identifier": identifier, "graph_id": graph_id, "node_id": node_id,
            "reason": reason, "origin": origin, "held_at": time.time(),
        }
        if label_id is not None:
            record["label_pending"] = label_id
        self.held[issue_id] = record
        self._save_held()
        self._vm_failures.pop(_vm_key(graph_id, node_id), None)
        self._forget_vm_task(issue_id)
        if mcp is not None:
            dispatch.emit_transition(
                mcp, graph_id=graph_id, node_id=node_id, identifier=identifier,
                held=True, reason=reason, log=self._log,
            )

    def name_held(self, issue_id: str, identifier: str) -> None:
        """Fill in the identifier a legacy held record lacks, so it can be resumed by name.

        Legacy records carry no graph/node, so their later resume transition is skipped
        (apply_resumes logs it) — a documented fail-open degradation, not a silent guess.
        """
        record = self.held.get(issue_id)
        if record is not None and not record.get("identifier"):
            record["identifier"] = identifier
            self._save_held()

    @property
    def pending_label_removal(self) -> dict[str, str]:
        """Held issues whose dispatch label is still to be removed: issue id to label id."""
        return {i: r["label_pending"] for i, r in self.held.items() if r.get("label_pending")}

    def apply_resumes(self, *, mcp: Any, linear: Any = None) -> None:
        """Release the holds an operator asked to resume; call before each tick.

        A request for an issue whose terminated session has not exited yet waits for it.
        A hold with a pending dispatch-label removal also waits: releasing it would lose
        the removal retry, so the removal is attempted first (when linear is given) and
        the resume is deferred until it succeeds.
        """
        if self._state_dir is None:
            return
        for request in sorted((self._state_dir / RESUME_DIR).glob("*")):
            # Never follow or unlink planted entries blindly: only plain files with a valid
            # ref are requests; anything else is logged and left for an operator, and one
            # bad entry must not block later resumes.
            try:
                if request.is_symlink() or not request.is_file() or not RESUME_REF_RE.fullmatch(request.name):
                    self._log(f"resume {request.name}: invalid request entry; left in place")
                    continue
            except OSError as exc:
                self._log(f"resume {request.name}: unreadable request entry ({type(exc).__name__}); skipped")
                continue
            issue_id = find_held(self.held, request.name)
            if issue_id in self._sessions:
                continue
            if issue_id is None:
                self._log(f"resume {request.name}: not held; request dropped")
            elif self.held[issue_id].get("label_pending") and (
                linear is None
                or not self._remove_label(linear, issue_id, self.held[issue_id]["label_pending"], self._log)
            ):
                self._log(f"resume {request.name}: dispatch label removal pending; resume deferred")
                continue
            else:
                record = self.held.pop(issue_id)
                if not self._save_held():
                    # Save failed: restore the hold and keep the request, so the
                    # resume is retried next pass instead of being silently lost.
                    self.held[issue_id] = record
                    self._log(f"resume {request.name}: held.json save failed; resume deferred")
                    continue
                self._log(f"resume {request.name}: hold ({record.get('reason')}) released")
                if not record.get("graph_id") or not record.get("node_id"):
                    self._log(f"resume {request.name}: legacy hold without graph/node; transition skipped")
                else:
                    dispatch.emit_transition(
                        mcp, graph_id=record["graph_id"], node_id=record["node_id"],
                        identifier=record.get("identifier") or request.name, held=False,
                        reason=record.get("reason", ""), log=self._log,
                    )
            try:
                request.unlink(missing_ok=True)
            except OSError as exc:
                self._log(f"resume {request.name}: request unlink failed ({type(exc).__name__}); will retry")

    def hold_orphans(self, *, mcp: Any, linear: Any, log: Log) -> None:
        """Resolve Hermes launch records that have no session: the process that ran them is gone.

        A node that reached a landed state since launch drops its record; any other is held
        (``host-restart``). Unread evidence keeps the record, and so the slot, for a later pass.
        """
        for record in list(self._vm_tasks.values()):
            issue_id, identifier = record["issue_id"], record["identifier"]
            if record["surface"] == VM_SURFACE or issue_id in self._sessions:
                continue
            if issue_id in self.held:
                self._forget_vm_task(issue_id)
                continue
            key = _vm_key(record["graph_id"], record["node_id"])
            try:
                node = _node(mcp.graph_get(record["graph_id"]), record["node_id"])
                # Persisted claim evidence (_remember_claim) already proved the claim landed.
                persisted = record.get("claimed_at") is not None or record.get("claim_session") is not None
                orphan = Session(
                    issue_id=issue_id, identifier=identifier, graph_id=record["graph_id"],
                    node_id=record["node_id"], surface=record["surface"],
                    dispatch_label_id=record["dispatch_label_id"], proc=None, pid=0,
                    started_at=record["started_at"], log_path=Path(""),
                    claimed_at=record.get("claimed_at"), claim_session=record.get("claim_session"),
                    launch_state=record.get("launch_state"),
                    prior_claim_sessions=frozenset(record.get("prior_claim_sessions", [])),
                    repo=record.get("repo", ""),
                )
                landed = persisted or landed_claim(orphan, node, []) is not None
                bodies = [] if landed else linear.comment_bodies(issue_id)
                if not landed:
                    landed = landed_claim(orphan, node, bodies) is not None
            except Exception as exc:  # noqa: BLE001 — decided again next pass, bounded (F-7)
                failures = self._vm_failures.get(key, 0) + 1
                self._vm_failures[key] = failures
                if failures < READOPT_UNREACHABLE_LIMIT:
                    log(f"{identifier}: restart decision deferred: {type(exc).__name__}: {exc}")
                    continue
                # Evidence stayed unreadable for READOPT_UNREACHABLE_LIMIT passes: fail closed
                # (hold) rather than consume a slot forever, and free the pending record.
                log(f"{identifier}: restart evidence unreachable {failures} times; holding (fail-closed)")
                node, landed, bodies = {}, False, None
            if landed:
                log(f"{identifier}: node landed ({node.get('state')}) although its session ended with the dispatcher")
                self._forget_vm_task(issue_id)
                continue
            log(f"{identifier}: hermes session ended with the previous dispatcher; holding")
            if bodies is not None and not self._comment_once(linear, issue_id, identifier, bodies, "host-restart", log):
                failures = self._vm_failures.get(key, 0) + 1
                self._vm_failures[key] = failures
                if failures < READOPT_UNREACHABLE_LIMIT:
                    # Keep the record so the marker comment is retried next pass, not lost forever.
                    log(f"{identifier}: host-restart comment not posted; restart decision deferred")
                    continue
                # Comment stayed unpostable for READOPT_UNREACHABLE_LIMIT passes: fail closed
                # (hold) rather than consume a slot forever, like unreadable evidence above.
                log(f"{identifier}: host-restart comment failed {failures} times; holding (fail-closed)")
            self._hold_and_unlabel(
                linear, mcp, issue_id=issue_id, identifier=identifier, graph_id=record["graph_id"],
                node_id=record["node_id"], reason="host-restart",
                label_id=record["dispatch_label_id"], log=log,
            )
            dispatch.emit_failed(
                mcp, graph_id=record["graph_id"], node_id=record["node_id"],
                identifier=identifier, reason="host-restart", log=log,
            )

    def add(self, session: Session) -> None:
        if session.issue_id in self._sessions:
            raise ValueError(f"issue {session.issue_id} already has a dispatched session")
        if self._held_slots(except_issue=session.issue_id) >= self.max_sessions:
            raise ValueError(f"at capacity ({self.max_sessions} sessions)")
        self._sessions[session.issue_id] = session
        self._put_vm_record(_vm_record(
            issue_id=session.issue_id, identifier=session.identifier, graph_id=session.graph_id,
            node_id=session.node_id, surface=session.surface,
            dispatch_label_id=session.dispatch_label_id, repo=session.repo,
            started_at=session.started_at, launch_state=session.launch_state,
            prior_claim_sessions=session.prior_claim_sessions,
        ))

    def note_launch(
        self, *, issue_id: str, identifier: str, graph_id: str, node_id: str, surface: str,
        dispatch_label_id: str, repo: str, launch_state: str | None,
        prior_claim_sessions: frozenset[str],
    ) -> None:
        """Write a launch record before the launch call, so a dispatcher that dies inside the
        launch still knows of it on its next start. ``started_at`` is provisional: add() replaces the
        record with the launch's own start time."""
        self._put_vm_record(_vm_record(
            issue_id=issue_id, identifier=identifier, graph_id=graph_id, node_id=node_id,
            surface=surface, dispatch_label_id=dispatch_label_id, repo=repo, started_at=time.time(),
            launch_state=launch_state, prior_claim_sessions=prior_claim_sessions,
        ))

    def forget_launch(self, issue_id: str) -> None:
        """A launch that raised drops its pending record."""
        self._forget_vm_task(issue_id)

    def _put_vm_record(self, record: dict) -> None:
        self._vm_tasks[_vm_key(record["graph_id"], record["node_id"])] = record
        if self._vm_tasks_path is not None:
            self._save_vm_tasks()

    def _remember_claim(self, session: Session) -> None:
        """Persist the landed-claim evidence so a restarted dispatcher keeps it."""
        record = self._vm_tasks.get(_vm_key(session.graph_id, session.node_id))
        if record is None:
            return
        record["claimed_at"] = session.claimed_at
        record["claim_session"] = session.claim_session
        if self._vm_tasks_path is not None:
            self._save_vm_tasks()

    def _drop_session(self, issue_id: str) -> None:
        """A session leaves the registry; its launch record leaves with it (D43-A)."""
        del self._sessions[issue_id]
        self._forget_vm_task(issue_id)

    def _forget_vm_task(self, issue_id: str) -> None:
        keys = [key for key, record in self._vm_tasks.items() if record["issue_id"] == issue_id]
        if not keys:
            return
        for key in keys:
            del self._vm_tasks[key]
            self._vm_failures.pop(key, None)
        if self._vm_tasks_path is not None:
            self._save_vm_tasks()

    def get(self, issue_id: str) -> Session | None:
        return self._sessions.get(issue_id)

    def active_issue_ids(self) -> set[str]:
        """Live sessions and pending records: a launch awaiting resolution is never repeated."""
        return set(self._sessions) | {record["issue_id"] for record in self._vm_tasks.values()}

    def active_graph_ids(self) -> set[str]:
        """Graphs with a live session or a pending VM task: one worktree, one writer (Greptile P1)."""
        return {session.graph_id for session in self._sessions.values()} | {
            record["graph_id"] for record in self._vm_tasks.values()
        }

    def _held_slots(self, *, except_issue: str | None = None) -> int:
        """Slots held by live sessions and by pending VM tasks, one each.

        A pending VM task has no session yet, but its host task may still be running, so it keeps
        its slot until readopt() resolves it. ``except_issue`` leaves out one issue's own record: a
        launch in progress has just written that record and must not count against itself.
        """
        pending = {record["issue_id"] for record in self._vm_tasks.values() if record["issue_id"] != except_issue}
        return len(self._sessions) + len(pending - set(self._sessions))

    def capacity_left(self) -> int:
        """Free slots for a new launch: a live session and a pending VM task each hold one."""
        return max(0, self.max_sessions - self._held_slots())

    def readopt(self, now: float | None = None) -> None:
        """Re-adopt persisted VM tasks that have no live session (D43-A); call before each tick.

        substrate-host answers for each record: a 404 drops it once the record is older than
        PENDING_GRACE_S, and otherwise waits; a running or finished task becomes a
        session (a finished one is reaped like any other exit); an unreachable host keeps the record
        for a later call, and READOPT_UNREACHABLE_LIMIT failed attempts in a row drop it. Records
        beyond the free session slots stay recorded for a later call.
        """
        if self._host is None:
            return
        now = time.time() if now is None else now
        live_keys = {
            _vm_key(session.graph_id, session.node_id)
            for session in self._sessions.values()
            if session.surface == VM_SURFACE
        }
        for key, record in list(self._vm_tasks.items()):
            issue_id, graph_id, node_id = record["issue_id"], record["graph_id"], record["node_id"]
            if record["surface"] != VM_SURFACE or key in live_keys or issue_id in self._sessions:
                continue
            if len(self._sessions) >= self.max_sessions:
                return
            try:
                status = self._host.status(graph_id, node_id)
            except HostRefused:
                failures = self._vm_failures.get(key, 0) + 1
                if failures < READOPT_UNREACHABLE_LIMIT:
                    self._vm_failures[key] = failures
                    continue
                self._log(
                    f"{record['identifier']}: substrate-host unreachable for VM task {graph_id}/{node_id} "
                    f"{failures} times; dropping its record"
                )
                self._forget_vm_task(issue_id)
                continue
            self._vm_failures.pop(key, None)
            if status is None and now - record["started_at"] < PENDING_GRACE_S:
                self._log(
                    f"{record['identifier']}: substrate-host has no VM task {graph_id}/{node_id} yet; "
                    "waiting for it"
                )
                continue
            if status is None:
                self._log(
                    f"{record['identifier']}: substrate-host no longer knows VM task "
                    f"{graph_id}/{node_id}; dropping its record"
                )
                self._forget_vm_task(issue_id)
                continue
            self._sessions[issue_id] = Session(
                issue_id=issue_id,
                identifier=record["identifier"],
                graph_id=graph_id,
                node_id=node_id,
                surface=record["surface"],
                dispatch_label_id=record["dispatch_label_id"],
                proc=RemoteTask(self._host, graph_id, node_id, log=self._log),
                pid=0,
                started_at=record["started_at"],
                log_path=TASKS_DIR / f"{graph_id}--{node_id}.json",
                repo=record["repo"],
                launch_state=record.get("launch_state"),
                claimed_at=record.get("claimed_at"),
                claim_session=record.get("claim_session"),
                prior_claim_sessions=frozenset(record.get("prior_claim_sessions", [])),
            )
            finished = " (finished while the dispatcher was down)" if status.get("exit_code") is not None else ""
            self._log(f"{record['identifier']}: re-adopted VM task {graph_id}/{node_id}{finished}")

    def reap(self, now: float, *, mcp: Any, linear: Any, log: Log) -> None:
        """Retry failed label removals, then watch, time out, kill or remove every session."""
        for issue_id, label_id in self.pending_label_removal.items():
            if self._remove_label(linear, issue_id, label_id, log):
                log(f"{issue_id}: dispatch label removed on retry")
        for session in list(self._sessions.values()):
            try:
                self._reap_one(session, now, mcp=mcp, linear=linear, log=log)
            except Exception as exc:  # noqa: BLE001 — one session never stops the reap
                log(f"{session.identifier}: reap failed: {type(exc).__name__}: {exc}")

    def _reap_one(self, session: Session, now: float, *, mcp: Any, linear: Any, log: Log) -> None:
        code = session.proc.poll()
        if session.terminated_at is not None:
            if code is not None:
                self._drop_session(session.issue_id)
                log(f"{session.identifier}: terminated session pid {session.pid} ended (code {code})")
            elif now - session.terminated_at >= TERMINATE_GRACE_SECONDS:
                session.proc.kill()
                log(f"{session.identifier}: pid {session.pid} survived SIGTERM; sent SIGKILL")
            return

        node: dict | None = None
        node_read = False
        if session.claimed_at is None:
            try:
                node = _node(mcp.graph_get(session.graph_id), session.node_id)
                node_read = True
            except Exception as exc:  # noqa: BLE001
                log(f"{session.identifier}: graph_get failed: {type(exc).__name__}: {exc}")
            if node_read:
                evidence = landed_claim(session, node, [])
                if evidence:
                    self._record_claim(session, evidence, now, log)

        if session.claimed_at is not None:
            if code is None:
                return
            if session.claim_session is None:
                try:
                    bodies = linear.comment_bodies(session.issue_id)
                except Exception as exc:  # noqa: BLE001 — the claim is established; never defers
                    log(f"{session.identifier}: comment_bodies failed: {type(exc).__name__}: {exc}")
                else:
                    evidence = landed_claim(session, node, bodies)
                    session.claim_session = evidence[1] if evidence else None
            self._remove_exited(session, code, log)
            return

        timed_out = now - session.started_at >= CLAIM_TIMEOUT_SECONDS
        if code is None and not timed_out:
            return
        # Decision point: never declare a claim missing on unread evidence.
        if not node_read:
            log(f"{session.identifier}: claim decision deferred (graph_get unread)")
            return
        try:
            bodies = linear.comment_bodies(session.issue_id)
        except Exception as exc:  # noqa: BLE001
            log(
                f"{session.identifier}: claim decision deferred "
                f"(comment_bodies failed: {type(exc).__name__}: {exc})"
            )
            return
        evidence = landed_claim(session, node, bodies)
        if evidence:
            self._record_claim(session, evidence, now, log)
            if code is not None:
                self._remove_exited(session, code, log)
            return

        if code is not None:
            log(f"{session.identifier}: hermes pid {session.pid} exited (code {code}) without a claim")
            self._comment_once(
                linear, session.issue_id, session.identifier, bodies, "exited-unclaimed", log, code=str(code)
            )
            self._give_up(linear, mcp, session, "exited-unclaimed", log)
            dispatch.emit_failed(
                mcp, graph_id=session.graph_id, node_id=session.node_id,
                identifier=session.identifier, reason="exited-unclaimed", log=log,
            )
            self._drop_session(session.issue_id)
            return

        log(f"{session.identifier}: no claim within {CLAIM_TIMEOUT_SECONDS} s; terminating pid {session.pid}")
        self._comment_once(linear, session.issue_id, session.identifier, bodies, "claim-timeout", log)
        self._give_up(linear, mcp, session, "claim-timeout", log)
        dispatch.emit_failed(
            mcp, graph_id=session.graph_id, node_id=session.node_id,
            identifier=session.identifier, reason="claim-timeout", log=log,
        )
        session.proc.terminate()
        session.terminated_at = now

    def _record_claim(self, session: Session, evidence: tuple[str, str | None], now: float, log: Log) -> None:
        kind, claim_session = evidence
        session.claimed_at = now
        session.claim_session = claim_session
        self._remember_claim(session)
        log(f"claim landed for {session.identifier} ({kind}, session {claim_session or 'unknown'})")

    def _remove_exited(self, session: Session, code: int, log: Log) -> None:
        self._drop_session(session.issue_id)
        log(
            f"{session.identifier}: hermes pid {session.pid} exited (code {code}) "
            f"after its claim (session {session.claim_session or 'unknown'})"
        )

    def _comment_once(
        self, linear: Any, issue_id: str, identifier: str, bodies: list[str], marker: str, log: Log,
        **fields: str,
    ) -> bool:
        """True when the marker is already posted or was just posted; False when posting failed."""
        if any(dispatch.tag(marker) in body for body in bodies):
            return True
        try:
            linear.comment(issue_id, dispatch.comment_body(marker, **fields))
        except Exception as exc:  # noqa: BLE001
            log(f"{identifier}: {marker} comment failed: {type(exc).__name__}: {exc}")
            return False
        return True

    def _give_up(self, linear: Any, mcp: Any, session: Session, reason: str, log: Log) -> None:
        self._hold_and_unlabel(
            linear, mcp, issue_id=session.issue_id, identifier=session.identifier,
            graph_id=session.graph_id, node_id=session.node_id, reason=reason,
            label_id=session.dispatch_label_id, log=log,
        )

    def _hold_and_unlabel(
        self, linear: Any, mcp: Any, *, issue_id: str, identifier: str, graph_id: str, node_id: str,
        reason: str, label_id: str, log: Log,
    ) -> None:
        self.hold(
            issue_id, identifier=identifier, graph_id=graph_id, node_id=node_id, reason=reason,
            label_id=label_id, mcp=mcp,
        )
        self._remove_label(linear, issue_id, label_id, log)

    def _remove_label(self, linear: Any, issue_id: str, label_id: str, log: Log) -> bool:
        try:
            linear.remove_label(issue_id, label_id)
        except Exception as exc:  # noqa: BLE001 — retried on every later reap
            log(f"{issue_id}: dispatch label removal failed, will retry: {type(exc).__name__}: {exc}")
            return False
        pending = self.held.get(issue_id, {}).pop("label_pending", None)
        if pending is not None and not self._save_held():
            # Save failed: restore the pending marker so reap retries (removal is idempotent)
            # instead of losing the retry obligation on restart.
            if issue_id in self.held:
                self.held[issue_id]["label_pending"] = pending
        return True


def _node(graph: dict | None, node_id: str) -> dict:
    """The node from a graph_get reply; an absent graph or node yields no evidence."""
    for node in (graph or {}).get("nodes") or []:
        if isinstance(node, dict) and node.get("node_id") == node_id:
            return node
    return {}
