#!/usr/bin/env python3
"""Embed standby server — OpenAI-compatible embeddings over fastembed ONNX.

Cold staging standby for the primary TEI instance (127.0.0.1:8080,
BAAI/bge-small-en-v1.5, 384-dim). Swap-safe by design: it serves the OpenAI
shape LightRAG uses (POST /v1/embeddings) AND the native TEI shape the
substrate-mcp client uses (GET /health, GET /info, POST /embed), so a
TEI_URL flip needs no other config change.

stdlib only (http.server), mirroring the bridge style. fastembed is the only
third-party dependency; the model is downloaded on first start and cached
(see README.md). Vectors are L2-normalized, matching TEI `normalize: true` —
the substrate-mcp client always sends `normalize: true`, and parity against
the primary is measured on normalized vectors.

Empty-input behaviour mirrors the primary: TEI rejects an empty text with
400 "`inputs` cannot be empty" (verified live against 127.0.0.1:8080 on both
/embed and /v1/embeddings). An empty array is likewise refused.

Run:
    python3 infra/vps/embed-standby/standby.py [--host 127.0.0.1] [--port 18080]
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import hmac
import json
import math
import os
import socket
import socketserver
import struct
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

# Annotations only, and never evaluated (the __future__ import above). The one runtime import is in
# _lifecycle_from_env, so a lone standby.py with no lifecycle configured needs no sibling module.
if TYPE_CHECKING:
    import bridge_lifecycle

DEFAULT_MODEL = "BAAI/bge-small-en-v1.5"
DIM = 384
MAX_TEXTS_PER_CALL = 4096

# Loaded once at startup. Stays a process-global on purpose: the whole point
# is one warm copy, no per-request model work.
EMBEDDER = None  # fastembed.TextEmbedding, set by load_model()
MODEL_NAME = DEFAULT_MODEL

# Bearer-token gate (production deploys set BEARER_TOKEN_FILE). Read once
# at startup from BEARER_TOKEN_FILE (preferred) or the
# BEARER_TOKEN environment variable. Empty/unset = open (loopback use).
# Served behind  (tailnet TLS) in production, so every
# remote route requires the token there. Never logged.
def _load_bearer_token() -> str:
    # LINK_TOKEN_FILE is the cross-platform name (desktop installs on
    # macOS/Windows/Linux/VPS all use it); BEARER_TOKEN_FILE is the legacy
    # fallback for existing Mac/VPS embeds deploys.
    path = os.environ.get("LINK_TOKEN_FILE", "") or os.environ.get("BEARER_TOKEN_FILE", "")
    if path:
        try:
            with open(path, encoding="utf-8") as fh:
                return "".join(fh.read().split())
        except OSError as exc:
            # Graceful degradation (pre-existing behaviour): a configured
            # but not-yet-created token file on a fresh install must not
            # crash-loop the process under launchd/systemd KeepAlive.
            # Warn (path/error only, never the token) and fall back to
            # BEARER_TOKEN, or '' (hellos refused) when that is unset too.
            print(f"warning: cannot read token file {path!r}: {exc.strerror or exc}; falling back to BEARER_TOKEN", file=sys.stderr, flush=True)
    return "".join(os.environ.get("BEARER_TOKEN", "").split())

BEARER_TOKEN = _load_bearer_token()
_STARTED_AT = time.time()

# Muse bridge endpoint (Option A): the /bridge/v1 WebSocket upgrade carries
# NO credential by design; the pairing token is validated in the first text
# frame (link.hello, token in its "auth" field) against the same loaded
# token above. See specs/muse-bridge.md "Live hello-world".
BRIDGE_PATH = "/bridge/v1"
BRIDGE_SUBPROTOCOL = "kanbanos-bridge.v1"

# The live greeted bridge socket.
_BRIDGE_STATE_LOCK = threading.Lock()
_BRIDGE_LIVE: dict = {"wfile": None, "send_lock": None, "sock": None, "generation": 0}
# Locks whose writer timed out/raised mid-frame: the connection is dead
# (socket shut down), so no later writer may reuse the lock and split the
# abandoned writer's frame. Held by identity; locks are per-connection.
# Every access is under _BRIDGE_STATE_LOCK, and entries are pruned when
# the owning connection's writer is finished (disconnect cleanup, the
# release-after-worker daemon, or the sender that poisoned it once its
# own worker is finished) so a long-lived process cannot accumulate
# locks without bound. A sender must never prune poison it did not lay
# (poisoned-check and success returns): that would resurrect a dead
# connection's lock for later writers on the same connection.
_BRIDGE_POISONED_LOCKS: set = set()

# One bound shared by the read and send sides: a frame the reader
# accepts must always be sendable back (e.g. as a pong), never rejected
# by a second, divergent literal on the write side.
WS_MAX_FRAME_BYTES = 1_048_576


def _is_lock_poisoned(send_lock) -> bool:
    with _BRIDGE_STATE_LOCK:
        return send_lock in _BRIDGE_POISONED_LOCKS


def _discard_poisoned_lock(send_lock) -> None:
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_POISONED_LOCKS.discard(send_lock)

# --- Contract v1 invoke flow (Dual-Harness §8) ---------------------------
# A dispatch rides the generic invoke envelope over the greeted link; the
# bridge answers invoke.result (the acceptance, carrying the minted
# dispatch_id) and then streams event frames for that dispatch_id until a
# terminal job.stage. Pending invokes are keyed by invoke_id.
#
# Events belong to a connection. The connection that accepted a dispatch
# owns its buffer, and only the owner's events reach the caller. Any other
# event (its id not accepted yet, or accepted on a different connection) is
# set aside per (dispatch_id, connection) and used only if that connection
# becomes the owner: by accepting the dispatch, or, once the owner has
# disconnected, by being the live connection, which is how a bridge that
# reconnects flushes its outbox. All access is under _BRIDGE_STATE_LOCK.
_BRIDGE_INVOKE_PENDING: dict = {}
_BRIDGE_EVENT_BUFFERS: dict = {}
_BRIDGE_UNCLAIMED_EVENTS: dict = {}
# The durable dispatch queue and Substrate recording (bridge_lifecycle.py); None unless configured.
_LIFECYCLE: bridge_lifecycle.Lifecycle | None = None
_BRIDGE_TERMINAL_STATES = {"COMPLETED", "FAILED", "CANCELLED"}
BRIDGE_DISPATCH_ID_MAX_CHARS = 200
BRIDGE_EVENTS_MAX_PER_DISPATCH = 1000
BRIDGE_EVENT_BUFFERS_MAX = 256
BRIDGE_UNCLAIMED_EVENTS_MAX = 64
BRIDGE_DRIVER_HANDOFFS_MAX = 256
# The most UTF-8 bytes one text may hold, in a prompt or in a reply.
BRIDGE_REPLY_MAX_BYTES = 65536
BRIDGE_PROMPT_MAX_BYTES = BRIDGE_REPLY_MAX_BYTES
# Events are measured as the JSON the caller receives. ASCII escaping at most
# triples a text's bytes, so an event always has room for one full-size text.
BRIDGE_EVENT_MAX_BYTES = 3 * BRIDGE_REPLY_MAX_BYTES + 4096
BRIDGE_EVENTS_MAX_BYTES = 1_048_576
_BRIDGE_MAX_DEPTH = 32
# C0 controls other than tab, newline and carriage return, and DEL.
_CONTROL_CHARS = {c: None for c in (*range(0x20), 0x7F) if chr(c) not in "\t\n\r"}


def _bridge_event_timeout_s() -> float:
    try:
        value = float(os.environ.get("BRIDGE_EVENT_TIMEOUT_S", "240"))
    except (TypeError, ValueError):
        return 240.0
    if not math.isfinite(value) or value <= 0:
        return 240.0
    return min(value, 900.0)


def _clean_bridge_value(value, depth: int = 0):
    """Copy a JSON value from the bridge without control characters.

    Raises ValueError for a text over BRIDGE_REPLY_MAX_BYTES or nesting
    too deep to handle safely.
    """
    if isinstance(value, str):
        if len(value.encode("utf-8", "surrogatepass")) > BRIDGE_REPLY_MAX_BYTES:
            raise ValueError("text too large")
        return value.translate(_CONTROL_CHARS)
    if isinstance(value, (dict, list)):
        if depth >= _BRIDGE_MAX_DEPTH:
            raise ValueError("nested too deeply")
        if isinstance(value, list):
            return [_clean_bridge_value(v, depth + 1) for v in value]
        return {
            _clean_bridge_value(k): _clean_bridge_value(v, depth + 1)
            for k, v in value.items()
        }
    return value


def _clean_bridge_message(message: dict):
    """The cleaned message and its size as JSON, or (None, 0) if over a bound."""
    try:
        cleaned = _clean_bridge_value(message)
    except ValueError:
        return None, 0
    size = len(json.dumps(cleaned))
    return (cleaned, size) if size <= BRIDGE_EVENT_MAX_BYTES else (None, 0)


def _dispatch_id_valid(dispatch_id) -> bool:
    return (
        isinstance(dispatch_id, str)
        and bool(dispatch_id.strip())
        and len(dispatch_id) <= BRIDGE_DISPATCH_ID_MAX_CHARS
        and dispatch_id.isprintable()
    )


def _invoke_refused(status, body: dict) -> bool:
    """Whether an invoke.result declines the invoke. A missing status is
    tolerated; any status that is present must be a success."""
    if body.get("outcome") == "refused":
        return True
    return status is not None and not (isinstance(status, int) and 200 <= status <= 399)


def _new_event_buffer(dispatch_id: str) -> dict:
    return {
        "dispatch_id": dispatch_id,
        "owner": None,
        "waiters": 0,
        "events": [],
        "bytes": 0,
        "truncated": False,
        "reply_truncated": False,
        "done": threading.Event(),
        "terminal_status": "",
    }


def _finish_event_buffer_locked(buf: dict, status: str) -> None:
    if buf["terminal_status"]:
        return
    buf["terminal_status"] = status
    buf["done"].set()
    if _BRIDGE_EVENT_BUFFERS.get(buf["dispatch_id"]) is buf:
        _DRIVER_HANDOFFS.pop(buf["dispatch_id"], None)
        if _LIFECYCLE is not None:
            _LIFECYCLE.finished(buf["dispatch_id"], status)


def _add_event_locked(buf: dict, event, size: int, event_class) -> None:
    """Append an event if it fits; event is None when it broke a bound."""
    if (
        event is None
        or len(buf["events"]) >= BRIDGE_EVENTS_MAX_PER_DISPATCH
        or buf["bytes"] + size > BRIDGE_EVENTS_MAX_BYTES
    ):
        buf["truncated"] = True
        if event_class == "message":
            buf["reply_truncated"] = True
        return
    buf["events"].append(event)
    buf["bytes"] += size


def _own_event_buffer_locked(buf: dict, wfile) -> None:
    """Make wfile the owner and take in the events set aside for it."""
    buf["owner"] = wfile
    held = _BRIDGE_UNCLAIMED_EVENTS.pop((buf["dispatch_id"], wfile), None)
    if held is None or buf["terminal_status"]:
        return
    for event in held["events"]:
        _add_event_locked(buf, event, len(json.dumps(event)), event["class"])
    buf["truncated"] |= held["truncated"]
    buf["reply_truncated"] |= held["reply_truncated"]
    if held["terminal_status"]:
        _finish_event_buffer_locked(buf, held["terminal_status"])


def _make_room_for_buffer_locked() -> None:
    """Evict one buffer nobody waits on, a finished one if there is one.

    With a waiter on every buffer the table grows past its cap instead: it
    is then bounded by the number of open dispatch requests.
    """
    if len(_BRIDGE_EVENT_BUFFERS) < BRIDGE_EVENT_BUFFERS_MAX:
        return
    idle = [b for b in _BRIDGE_EVENT_BUFFERS.values() if not b["waiters"]]
    victim = next((b for b in idle if b["terminal_status"]), idle[0] if idle else None)
    if victim is not None:
        del _BRIDGE_EVENT_BUFFERS[victim["dispatch_id"]]


def _accept_dispatch_locked(slot: dict, dispatch_id: str) -> None:
    """Tie an accepted dispatch to the connection that accepted it.

    Runs on the reader thread, so later frames of the connection (or its
    end) always find the buffer owned. The slot counts as a waiter, which
    keeps the buffer from eviction, until _release_buffer_locked.
    """
    buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id)
    if buf is None:
        _make_room_for_buffer_locked()
        buf = _BRIDGE_EVENT_BUFFERS[dispatch_id] = _new_event_buffer(dispatch_id)
    # Reported before the buffer replays any early terminal event, so the order is kept. The lifecycle only queues
    # these in order (an earlier finished() is handled before abandoned()); its only I/O here is one unsynced note line.
    if _LIFECYCLE is not None and "sent" in slot:
        if buf["done"].is_set():
            _LIFECYCLE.abandoned(slot["sent"]["key"])  # a retry of a dispatch that already ended
        else:
            _LIFECYCLE.accepted(dispatch_id, slot["sent"])
    if buf["owner"] is None:
        _own_event_buffer_locked(buf, slot["wfile"])
    buf["waiters"] += 1
    slot["buffer"] = buf


def _release_buffer_locked(slot: dict) -> None:
    buf = slot.pop("buffer", None)
    if buf is not None:
        buf["waiters"] -= 1


def _record_event(msg: dict, wfile) -> None:
    """Store one event frame read from the connection wfile."""
    dispatch_id = msg["dispatch_id"]
    if not _dispatch_id_valid(dispatch_id):
        return
    event_class = msg.get("class")
    payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else {}
    event, size = _clean_bridge_message({
        "seq": msg.get("seq"),
        "class": event_class,
        "author": msg.get("author"),
        "payload": payload,
        "ts": msg.get("ts"),
    })
    status = payload.get("status")
    with _BRIDGE_STATE_LOCK:
        buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id)
        if buf is not None and buf["owner"] is None and _BRIDGE_LIVE.get("wfile") is wfile:
            _own_event_buffer_locked(buf, wfile)
        if buf is None or buf["owner"] is not wfile:
            if buf is not None and buf["terminal_status"]:
                return
            key = (dispatch_id, wfile)
            buf = _BRIDGE_UNCLAIMED_EVENTS.get(key)
            if buf is None:
                if len(_BRIDGE_UNCLAIMED_EVENTS) >= BRIDGE_UNCLAIMED_EVENTS_MAX:
                    del _BRIDGE_UNCLAIMED_EVENTS[next(iter(_BRIDGE_UNCLAIMED_EVENTS))]
                buf = _BRIDGE_UNCLAIMED_EVENTS[key] = _new_event_buffer(dispatch_id)
        if buf["terminal_status"]:
            return  # the first terminal stage ends the stream
        _add_event_locked(buf, event, size, event_class)
        # A terminal stage always counts, even when its event did not fit.
        if event_class == "job.stage" and isinstance(status, str) and status in _BRIDGE_TERMINAL_STATES:
            _finish_event_buffer_locked(buf, status)


def _release_connection_events_locked(wfile) -> None:
    """The connection ended: forget what was set aside for it, and let the
    live connection, if there is one, carry on the dispatches it owned."""
    for key in [k for k in _BRIDGE_UNCLAIMED_EVENTS if k[1] is wfile]:
        del _BRIDGE_UNCLAIMED_EVENTS[key]
    live = _BRIDGE_LIVE.get("wfile")
    for dispatch_id, buf in _BRIDGE_EVENT_BUFFERS.items():
        if buf["owner"] is wfile:
            buf["owner"] = None
            if (dispatch_id, live) in _BRIDGE_UNCLAIMED_EVENTS:
                _own_event_buffer_locked(buf, live)


def _fail_connection_invokes_locked(wfile) -> None:
    for invoke_id, slot in list(_BRIDGE_INVOKE_PENDING.items()):
        if slot.get("wfile") is wfile:
            del _BRIDGE_INVOKE_PENDING[invoke_id]
            if slot.get("result") is None:
                slot["failed"] = True
            slot["event"].set()


def _has_text(value) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, dict):
        value = value.values()
    elif not isinstance(value, list):
        return False
    return any(_has_text(v) for v in value)


def _event_has_content(event: dict) -> bool:
    payload = event["payload"]
    if event["class"] == "job.stage":  # a stage name alone is not a reply
        return _has_text(payload.get("text"))
    return _has_text(payload.get("text", payload))


def _dispatch_error_locked(buf: dict) -> str:
    """Why the dispatch did not succeed, or "" if it did or still runs."""
    status = buf["terminal_status"]
    if not status:
        return ""
    if status != "COMPLETED":
        return f"job {status.lower()}"
    if buf["reply_truncated"]:
        return "reply truncated"
    if not any(_event_has_content(e) for e in buf["events"]):
        return "reply truncated" if buf["truncated"] else "empty reply"
    return ""


# --- KanbanOS session-driver fulfilment (kanbanos-tools-wiring) -----------
# A dispatch accepted with tool_surface "kanbanos" is fulfilled by a
# KanbanOS session, driven by driver.py beside this process — never by
# a Muse seat. On acceptance the dispatch is registered here as a
# handoff; the driver polls/claims handoffs and writes back to the
# bridge through the driver-invoke route below, carried over this same
# greeted socket (its frames are ordinary contract invokes; standby
# holds no second bridge credential). If no driver ever claims a
# handoff, the dispatch simply stays QUEUED on the bridge: visible,
# unclaimed, and excluded from seat claim by the bridge itself. There
# is deliberately no fallback to the seat surface. A handoff is dropped
# when its dispatch reaches a terminal stage, or as the oldest when
# BRIDGE_DRIVER_HANDOFFS_MAX is reached (claimed ones first).
_DRIVER_HANDOFFS: dict = {}


def _add_driver_handoff_locked(handoff: dict) -> None:
    if len(_DRIVER_HANDOFFS) >= BRIDGE_DRIVER_HANDOFFS_MAX:
        oldest = next(iter(_DRIVER_HANDOFFS))
        victim = next((i for i, h in _DRIVER_HANDOFFS.items() if h["claimed"]), oldest)
        if not _DRIVER_HANDOFFS.pop(victim)["claimed"]:
            print("bridge driver handoff dropped unclaimed: too many waiting", flush=True)
    _DRIVER_HANDOFFS[handoff["dispatch_id"]] = handoff


def _driver_invoke_path_allowed(path: str) -> bool:
    parts = [seg for seg in str(path).split("/") if seg]
    return (
        len(parts) == 3
        and parts[0] == "dispatch"
        and parts[2] in ("events", "hitl", "complete")
    )


def _bridge_dispatch_timeout_s() -> float:
    try:
        value = float(os.environ.get("BRIDGE_DISPATCH_TIMEOUT_S", "30"))
    except (TypeError, ValueError):
        return 30.0
    # 0/negative/non-finite would make Event.wait return immediately and
    # spuriously 504 every dispatch; fall back to the sane default. A huge
    # value is clamped so a misconfigured env cannot hang the handler
    # thread indefinitely.
    if not math.isfinite(value) or value <= 0:
        return 30.0
    return min(value, 120.0)


def _bridge_send_timeout_s() -> float:
    try:
        value = float(os.environ.get("BRIDGE_SEND_TIMEOUT_S", "5"))
    except (TypeError, ValueError):
        return 5.0
    if not math.isfinite(value):
        return 5.0
    return min(30.0, max(0.1, value))


def _send_frame_with_timeout_worker(wfile, opcode: int, payload: bytes, sock=None):
    """_send_frame_with_timeout plus the worker on the timeout path.

    Returns (sent, worker): worker is the (possibly still running)
    writer thread when the write timed out, else None. Callers holding
    send_lock must not release it while that worker may still be writing.
    """
    errors: list = []
    done = threading.Event()
    aborted = threading.Event()

    def _run() -> None:
        try:
            _ws_send_frame(wfile, opcode, payload)
        except BaseException as exc:  # noqa: BLE001 - re-raised on the calling thread
            errors.append(exc)
            if aborted.is_set():  # caller already gave up: do not drop silently
                print(f"bridge send abandoned writer failed: {type(exc).__name__}", flush=True)
        finally:
            done.set()

    worker = threading.Thread(target=_run, daemon=True)
    worker.start()
    if done.wait(_bridge_send_timeout_s()):
        if errors:
            raise errors[0]
        return True, None
    aborted.set()
    shutdown = getattr(sock, "shutdown", None)
    if shutdown is not None:
        with contextlib.suppress(AttributeError, OSError, ValueError):
            shutdown(socket.SHUT_RDWR)
    worker.join(timeout=0.25)
    return False, worker


def _send_frame_with_timeout(wfile, opcode: int, payload: bytes, sock=None) -> bool:
    """Run _ws_send_frame bounded by _bridge_send_timeout_s().

    The write runs on a daemon worker waited on with that timeout, so the
    write itself (not just lock acquisition) is bounded: a stuck/full
    socket buffer cannot hold send_lock indefinitely. The shared socket
    timeout is never mutated — shortening it for a write would let the
    reader's next recv inherit the short timeout and spuriously
    disconnect. On timeout the socket is shut down to unblock a real
    stuck writer, and False is returned; an abandoned fake writer is a
    daemon thread. OSError from the write propagates to the caller.
    """
    sent, _worker = _send_frame_with_timeout_worker(wfile, opcode, payload, sock)
    return sent


def _poison_bridge_connection(wfile, send_lock, sock=None) -> None:
    """Mark this connection dead after a mid-frame timeout/error.

    Best-effort shuts down sock (when given) to unblock a writer stuck
    on a full socket buffer and wake the reader. Poisons send_lock (no
    later writer may reuse it and interleave a second frame into the
    abandoned writer's), clears the live registration if it is still
    this connection/generation, and fails its pending invokes
    promptly. Caller must not hold the state lock.
    """
    shutdown = getattr(sock, "shutdown", None)
    if shutdown is not None:
        with contextlib.suppress(AttributeError, OSError, ValueError):
            shutdown(socket.SHUT_RDWR)
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_POISONED_LOCKS.add(send_lock)
        if _BRIDGE_LIVE.get("wfile") is wfile and _BRIDGE_LIVE.get("send_lock") is send_lock:
            _BRIDGE_LIVE["wfile"] = None
            _BRIDGE_LIVE["send_lock"] = None
            _BRIDGE_LIVE["sock"] = None
            _BRIDGE_LIVE["generation"] = _BRIDGE_LIVE.get("generation", 0) + 1
        _fail_connection_invokes_locked(wfile)


def _release_lock_after_worker(worker, send_lock) -> None:
    def _release() -> None:
        worker.join()
        with contextlib.suppress(RuntimeError):
            send_lock.release()
        # Writer is finished and the lock is released: prune the poison
        # entry so dead connections cannot accumulate locks forever.
        _discard_poisoned_lock(send_lock)

    threading.Thread(target=_release, daemon=True).start()


def _try_send_frame(wfile, send_lock, opcode: int, payload: bytes, sock=None) -> bool:
    """Send one frame under send_lock, bounding acquisition and the write.

    Both are bounded by _bridge_send_timeout_s(): on lock-acquisition or
    write timeout return False instead of queueing behind (or becoming) a
    stuck writer holding send_lock. OSError from the write propagates to
    the caller. See _send_frame_with_timeout for why the socket timeout
    is never mutated.

    On a write timeout the lock is NOT simply released: the abandoned
    worker may still be inside _ws_send_frame, so releasing would let a
    later writer interleave a second frame into its write. Instead the
    connection is poisoned (later sends fail fast, never write), the
    live registration is cleared and pendings failed, and lock release
    is transferred to a daemon that joins the worker first. Acquisition
    timeout alone does not poison: the holder may be a healthy writer.
    """
    if _is_lock_poisoned(send_lock):
        return False
    deadline = time.monotonic() + _bridge_send_timeout_s()
    # Back off the poison re-check (which takes _BRIDGE_STATE_LOCK) instead
    # of polling it every 50ms: under a stuck writer, many waiters spinning
    # on the global lock could starve reader/disconnect cleanup needing it.
    # Poison still fails a waiter promptly (<=0.5s), bounded by deadline.
    poll_s = 0.05
    while True:
        if _is_lock_poisoned(send_lock):
            return False
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        if send_lock.acquire(timeout=min(poll_s, remaining)):
            break
        poll_s = min(poll_s * 2, 0.5)
    transferred = False
    # Prune in the finally ONLY poison this call laid once its own
    # worker is finished. The poisoned-check and success returns must
    # not prune: poison there was laid by another thread (possibly
    # while an abandoned writer still owns the lock), and discarding
    # it would let a later writer on this connection resurrect the
    # dead lock and interleave with that writer. Disconnect cleanup
    # and the release daemon prune those entries once safe.
    discard_poison = False
    try:
        if _is_lock_poisoned(send_lock):
            return False
        try:
            sent, worker = _send_frame_with_timeout_worker(wfile, opcode, payload, sock)
        except BaseException:
            try:
                _poison_bridge_connection(wfile, send_lock, sock)
                discard_poison = True  # worker finished synchronously
            except BaseException:  # noqa: BLE001, S110 - best-effort poison must not mask the original outcome
                pass
            raise
        if not sent:
            # Claim lock ownership BEFORE poisoning or probing the worker:
            # whatever happens below, the finally block must not release
            # send_lock while the abandoned worker may still be writing.
            transferred = True
            poisoned_ok = False
            try:
                _poison_bridge_connection(wfile, send_lock, sock)
                poisoned_ok = True
            except BaseException:  # noqa: BLE001, S110 - best-effort poison must not mask the original outcome
                pass
            if worker is not None and worker.is_alive():
                _release_lock_after_worker(worker, send_lock)
            else:
                transferred = False  # worker finished; finally releases
                discard_poison = poisoned_ok
            return False
        return True
    finally:
        if not transferred:
            send_lock.release()
            if discard_poison:
                _discard_poisoned_lock(send_lock)


def _bridge_dispatch(prompt: str, tier: str = "ember", reason: str = "",
                     title: str = "", board_ref: str = "",
                     correlation_id: str = "", idempotency_key: str = "",
                     tool_surface: str = "", workspace: str = "",  # a replay passes these back from the sealed record
                     tool_allowlist=None, tool_denylist=None, replaying: bool = False) -> tuple[int, dict]:  # replays stop at expiry
    """``_send_dispatch``, dropping the durable record when the caller is told the dispatch was not accepted,
    by a response or by an exception. ``written`` says whether a record was written ahead at all.
    An acceptance reported during the send is queued ahead of any ``abandoned``, which leaves an accepted record be.
    A record reported written may still be queued for the store; ``abandoned`` is queued behind it, so it wins.
    A replay (no caller) keeps its record on a transient answer (408, 429 or any 5xx) or an exception, so a later
    process tries it again, until the record expires; any other refusal drops it. A duplicate Muse reports is never offered to a driver again.
    """
    idempotency_key = (idempotency_key or "").strip() or uuid.uuid4().hex
    written: list = []
    try:
        status, payload = _send_dispatch(prompt, tier, reason, title, board_ref, correlation_id, idempotency_key,
                                         tool_surface, workspace, tool_allowlist, tool_denylist, written)
    except Exception:
        if written and not replaying:  # the caller sees a failure: the write-ahead record must not be replayed
            _LIFECYCLE.abandoned(idempotency_key)
        raise
    if written and "dispatch_id" not in payload and not (replaying and (status in (408, 429) or status >= 500)):
        _LIFECYCLE.abandoned(idempotency_key)
    return status, payload


def _send_dispatch(prompt: str, tier: str, reason: str, title: str, board_ref: str, correlation_id: str,
                   idempotency_key: str, tool_surface: str, workspace: str, tool_allowlist, tool_denylist,
                   written: list) -> tuple[int, dict]:
    """Dispatch to the Muse bridge via the contract v1 invoke envelope.

    Sends {"type":"invoke","method":"POST","path":"/dispatch", body with
    tool "session.dispatch"} over the greeted bridge connection (the
    connection itself was authenticated at hello, so invoke_id +
    originating connection authenticate the reply), awaits the correlated
    invoke.result — the acceptance, carrying the bridge-minted
    dispatch_id — then collects the event stream for that dispatch_id
    until the terminal job.stage event. A caller deadline reports the
    stage reached; it never cancels the dispatch (CONTRACT §12).
    ok is false when the job failed, was cancelled, or completed without
    a whole reply.
    Returns (http_status, payload) for the POST /bridge/dispatch route.
    """
    started = time.monotonic()
    if not isinstance(prompt, str) or not prompt.strip():
        return 400, {"error": "prompt required"}
    if len(prompt.encode("utf-8")) > BRIDGE_PROMPT_MAX_BYTES:
        return 400, {"error": "prompt too large"}
    tier = (tier or "ember").strip().lower()
    if tier not in ("ember", "haiku", "spark", "wonder"):
        return 400, {"error": f"unknown tier: {tier}"}
    reason = (reason or "").strip()
    if tier == "wonder" and not reason:
        return 400, {"error": "wonder tier requires a reason"}
    with _BRIDGE_STATE_LOCK:
        wfile = _BRIDGE_LIVE.get("wfile")
        send_lock = _BRIDGE_LIVE.get("send_lock")
        sock = _BRIDGE_LIVE.get("sock")
        generation = _BRIDGE_LIVE.get("generation", 0)
        if wfile is None or send_lock is None:
            return 503, {"error": "no live bridge"}
        invoke_id = str(uuid.uuid4())
        correlation_id = (correlation_id or "").strip() or f"kb-{invoke_id[:12]}"
        slot = {
            "event": threading.Event(),
            "result": None,
            "failed": False,
            "wfile": wfile,
            "generation": generation,
            "dispatch_id": "",  # set by the reader once the bridge accepts
        }
        _BRIDGE_INVOKE_PENDING[invoke_id] = slot
    arguments = {"prompt": prompt, "tier": tier, "reason": reason}
    if title:
        arguments["title"] = str(title)[:200]
    if board_ref:
        arguments["board_ref"] = str(board_ref)[:200]
    tool_surface = (tool_surface or "").strip().lower()
    if tool_surface:
        arguments["tool_surface"] = tool_surface
    if workspace:
        arguments["workspace"] = str(workspace)[:500]
    if tool_allowlist:
        arguments["tool_allowlist"] = [str(t)[:200] for t in tool_allowlist][:200]
    if tool_denylist:
        arguments["tool_denylist"] = [str(t)[:200] for t in tool_denylist][:200]
    frame = json.dumps({
        "type": "invoke",
        "invoke_id": invoke_id,
        "method": "POST",
        "path": "/dispatch",
        "body": {
            "contract_version": "1.0.0",
            "plugin_id": "muse-session-provider",
            "correlation_id": correlation_id,
            "idempotency_key": idempotency_key,
            "tool": "session.dispatch",
            "arguments": arguments,
        },
    }).encode("utf-8")

    def _fail_invoke_locked() -> None:
        # Caller holds _BRIDGE_STATE_LOCK. Never mark a slot failed when a
        # result was already stored; clear the live registration only if
        # it is still this connection/generation (never a newer hello's).
        _BRIDGE_INVOKE_PENDING.pop(invoke_id, None)
        _release_buffer_locked(slot)
        if slot.get("result") is None:
            slot["failed"] = True
        slot["event"].set()
        if (
            _BRIDGE_LIVE.get("wfile") is wfile
            and _BRIDGE_LIVE.get("generation", 0) == generation
        ):
            _BRIDGE_LIVE["wfile"] = None
            _BRIDGE_LIVE["send_lock"] = None
            _BRIDGE_LIVE["sock"] = None
            _BRIDGE_LIVE["generation"] = generation + 1

    if _LIFECYCLE is not None:
        # Write-ahead, before the send: a restart after this point replays the dispatch.
        slot["sent"] = {"key": idempotency_key, "correlation_id": correlation_id, "arguments": arguments}
        _LIFECYCLE.pending(idempotency_key, correlation_id, arguments)
        written.append(True)
    # Identity/generation check is brief and under the state lock; the send
    # itself runs outside it, so a stuck writer cannot stall registration,
    # reply correlation, or disconnect cleanup behind the send timeouts.
    with _BRIDGE_STATE_LOCK:
        if (
            _BRIDGE_LIVE.get("wfile") is not wfile
            or _BRIDGE_LIVE.get("generation", 0) != generation
        ):
            _fail_invoke_locked()
            return 503, {"error": "no live bridge"}
    try:
        sent = _try_send_frame(wfile, send_lock, 0x1, frame, sock)
    except OSError:
        with _BRIDGE_STATE_LOCK:
            _fail_invoke_locked()
        return 503, {"error": "bridge write failed"}
    if not sent:  # send_lock held by a stuck writer: fail fast, never hang
        with _BRIDGE_STATE_LOCK:
            _fail_invoke_locked()
        return 503, {"error": "bridge write failed"}
    slot["event"].wait(_bridge_dispatch_timeout_s())
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_INVOKE_PENDING.pop(invoke_id, None)
        result = slot["result"]
        failed = slot["failed"]
        # Poison may have landed after this slot was popped (so the
        # pending sweep no longer sees it); re-check under the lock.
        if result is None and send_lock in _BRIDGE_POISONED_LOCKS:
            failed = True
    if result is None:
        if failed:
            return 503, {"error": "no live bridge", "invoke_id": invoke_id}
        return 504, {"error": "invoke timeout", "invoke_id": invoke_id}
    body = result["body"]
    status = result["status"]
    if _invoke_refused(status, body):
        return (status if isinstance(status, int) and 400 <= status <= 599 else 502), {
            "ok": False,
            "error": body.get("error_code", "refused"),
            "detail": body.get("detail", ""),
            "invoke_id": invoke_id,
            "invoke_result": result,
        }
    dispatch_id = slot["dispatch_id"]
    if not dispatch_id:
        return 502, {"error": "invalid invoke result", "invoke_id": invoke_id,
                     "invoke_result": result}
    buf = slot["buffer"]
    if (
        tool_surface == "kanbanos"
        # A duplicate is never offered again, a replay included: a record still pending does not prove no driver
        # saw it (a failed store write, a copy published again).
        and not body.get("duplicate_suppressed")
        and not buf["done"].is_set()
    ):
        # KanbanOS-session fulfilment is asynchronous by construction:
        # register the handoff for the session driver and return at
        # acceptance. The dispatch stays QUEUED on the bridge until the
        # driver's session produces its events — the caller's deadline
        # semantics (CONTRACT §12) are unchanged, nothing is cancelled.
        if _LIFECYCLE is not None:  # its False is not acted on: a slow broker must not hold back the handoff
            _LIFECYCLE.flush()  # gives the accepted record a head start on a claim; claims are noted locally anyway
        with _BRIDGE_STATE_LOCK:
            if not buf["done"].is_set():
                _add_driver_handoff_locked({
                    "dispatch_id": dispatch_id,
                    "prompt": prompt,
                    "tier": tier,
                    "arguments": arguments,
                    "claimed": False,
                    "handed_off_at": time.time(),
                })
            events = list(buf["events"])
            _release_buffer_locked(slot)
        return 202, {
            "ok": True,
            "invoke_id": invoke_id,
            "dispatch_id": dispatch_id,
            "duplicate_suppressed": False,
            "fulfilment": "kanbanos-session",
            "fulfilment_async": True,
            "invoke_result": result,
            "events": events,
            "terminal_status": None,
            "wall_clock_s": round(time.monotonic() - started, 3),
        }
    # Collect the event stream until the terminal job.stage (or the event
    # deadline, which reports the stage reached and kills nothing).
    buf["done"].wait(_bridge_event_timeout_s())
    with _BRIDGE_STATE_LOCK:
        events = list(buf["events"])
        terminal_status = buf["terminal_status"]
        truncated = buf["truncated"]
        error = _dispatch_error_locked(buf)
        _release_buffer_locked(slot)
    payload = {
        "ok": not error,
        "invoke_id": invoke_id,
        "dispatch_id": dispatch_id,
        "duplicate_suppressed": bool(body.get("duplicate_suppressed")),
        "invoke_result": result,
        "events": events,
        "events_truncated": truncated,
        "terminal_status": terminal_status or None,
        "wall_clock_s": round(time.monotonic() - started, 3),
    }
    if error:
        payload["error"] = error
    return 200, payload


def _bridge_invoke(path: str, body: dict, timeout_s: float = 60.0) -> tuple[int, dict]:
    """Carry one contract invoke over the greeted bridge connection and
    return (invoke_result_status, invoke_result_body). Same slot and
    poison discipline as _bridge_dispatch; used by the session-driver
    loopback routes so the driver needs no bridge credential of its
    own."""
    with _BRIDGE_STATE_LOCK:
        wfile = _BRIDGE_LIVE.get("wfile")
        send_lock = _BRIDGE_LIVE.get("send_lock")
        sock = _BRIDGE_LIVE.get("sock")
        generation = _BRIDGE_LIVE.get("generation", 0)
        if wfile is None or send_lock is None:
            return 503, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                         "detail": "no live bridge"}
        invoke_id = str(uuid.uuid4())
        slot = {
            "event": threading.Event(),
            "result": None,
            "failed": False,
            "wfile": wfile,
            "generation": generation,
        }
        _BRIDGE_INVOKE_PENDING[invoke_id] = slot

    def _fail_invoke_locked() -> None:
        _BRIDGE_INVOKE_PENDING.pop(invoke_id, None)
        if slot.get("result") is None:
            slot["failed"] = True
        slot["event"].set()
        if (
            _BRIDGE_LIVE.get("wfile") is wfile
            and _BRIDGE_LIVE.get("generation", 0) == generation
        ):
            _BRIDGE_LIVE["wfile"] = None
            _BRIDGE_LIVE["send_lock"] = None
            _BRIDGE_LIVE["sock"] = None
            _BRIDGE_LIVE["generation"] = generation + 1

    frame = json.dumps({
        "type": "invoke",
        "invoke_id": invoke_id,
        "method": "POST",
        "path": path,
        "body": body,
    }).encode("utf-8")
    with _BRIDGE_STATE_LOCK:
        if (
            _BRIDGE_LIVE.get("wfile") is not wfile
            or _BRIDGE_LIVE.get("generation", 0) != generation
        ):
            _fail_invoke_locked()
            return 503, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                         "detail": "no live bridge"}
    try:
        sent = _try_send_frame(wfile, send_lock, 0x1, frame, sock)
    except OSError:
        with _BRIDGE_STATE_LOCK:
            _fail_invoke_locked()
        return 503, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                     "detail": "bridge write failed"}
    if not sent:
        with _BRIDGE_STATE_LOCK:
            _fail_invoke_locked()
        return 503, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                     "detail": "bridge write failed"}
    slot["event"].wait(max(1.0, min(float(timeout_s), 120.0)))
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_INVOKE_PENDING.pop(invoke_id, None)
        result = slot["result"]
        failed = slot["failed"]
        if result is None and send_lock in _BRIDGE_POISONED_LOCKS:
            failed = True
    if result is None:
        if failed:
            return 503, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                         "detail": "no live bridge"}
        return 504, {"outcome": "refused", "error_code": "UPSTREAM_ERROR",
                     "detail": "invoke timeout"}
    result_body = result.get("body") if isinstance(result.get("body"), dict) else {}
    status = result.get("status")
    return (status if isinstance(status, int) and 100 <= status <= 599 else 502), result_body


def _bridge_killed() -> bool:
    # Kill-switch drill: when set, every hello is refused (still 1008 generic).
    return os.environ.get("BRIDGE_KILL_SWITCH", "").strip() == "1"


def _ws_accept_key(key: str) -> str:
    digest = hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()  # noqa: S324 - RFC 6455 handshake mandates SHA-1
    return base64.b64encode(digest).decode("ascii")


def _ws_read_frame(rfile):
    """Read one client frame -> (fin, opcode, payload), or None on EOF/oversize."""
    header = rfile.read(2)
    if len(header) < 2:
        return None
    fin = bool(header[0] & 0x80)
    opcode = header[0] & 0x0F
    masked = bool(header[1] & 0x80)
    length = header[1] & 0x7F
    if length == 126:
        raw = rfile.read(2)
        if len(raw) < 2:
            return None
        length = struct.unpack("!H", raw)[0]
    elif length == 127:
        raw = rfile.read(8)
        if len(raw) < 8:
            return None
        length = struct.unpack("!Q", raw)[0]
    if length > WS_MAX_FRAME_BYTES:
        return None
    mask_key = rfile.read(4) if masked else b""
    if masked and len(mask_key) < 4:
        return None
    payload = rfile.read(length) if length else b""
    if len(payload) < length:
        return None
    if masked:
        payload = bytes(byte ^ mask_key[i % 4] for i, byte in enumerate(payload))
    return fin, opcode, payload


def _ws_send_frame(wfile, opcode: int, payload: bytes) -> None:
    if len(payload) > WS_MAX_FRAME_BYTES:
        raise OSError("frame too large")
    header = bytes([0x80 | opcode])
    if len(payload) < 126:
        header += bytes([len(payload)])
    elif len(payload) < 65536:
        header += bytes([126]) + struct.pack("!H", len(payload))
    else:
        header += bytes([127]) + struct.pack("!Q", len(payload))
    wfile.write(header + payload)
    wfile.flush()


def load_model(model_name: str):  # pragma: no cover - exercised by live run
    """Import and construct the fastembed model (downloads on first use)."""
    try:
        from fastembed import TextEmbedding
    except ImportError as exc:
        sys.exit(
            "fastembed is not installed; install it (uv pip install fastembed) "
            f"and retry. Import error: {exc}"
        )
    return TextEmbedding(model_name=model_name)


def normalize(vector: list[float]) -> list[float]:
    """L2-normalize one vector; a zero vector passes through unchanged."""
    norm = math.sqrt(sum(x * x for x in vector))
    if norm == 0.0:
        return vector
    return [x / norm for x in vector]


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed texts, returning L2-normalized 384-dim vectors."""
    vectors = [list(map(float, v)) for v in EMBEDDER.embed(texts)]
    return [normalize(v) for v in vectors]


def validate_inputs(raw) -> tuple[list[str] | None, str | None]:
    """Accept a string or a list of strings; reject empties like TEI does.

    Returns (texts, error). error is the TEI-style message on refusal.
    """
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        return None, "`input` must be a string or an array of strings"
    if len(raw) == 0:
        return None, "`inputs` cannot be empty"
    if len(raw) > MAX_TEXTS_PER_CALL:
        return None, f"`inputs` exceeds {MAX_TEXTS_PER_CALL} texts per call"
    for item in raw:
        if not isinstance(item, str):
            return None, "`inputs` must contain only strings"
        if item == "":
            return None, "`inputs` cannot be empty"
    return raw, None


class StandbyHandler(BaseHTTPRequestHandler):
    server_version = "EmbedStandby/1.0"
    protocol_version = "HTTP/1.1"

    # -- plumbing -------------------------------------------------------
    def log_message(self, fmt, *args):  # keep journals quiet-ish
        sys.stderr.write(f"{self.address_string()} - {fmt % args}\n")

    def _send_json(self, status: int, payload) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_empty_ok(self) -> None:
        # TEI's /health answers 200 with an empty body; the mcp client only
        # checks the status code. Mirror it exactly.
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return None, "empty body"
        try:
            return json.loads(self.rfile.read(length).decode("utf-8")), None
        except (ValueError, UnicodeDecodeError) as exc:
            return None, f"invalid JSON: {exc}"

    # -- routes ----------------------------------------------------------
    def _authorized(self) -> bool:
        if not BEARER_TOKEN:
            return True
        presented = self.headers.get("Authorization") or ""
        return hmac.compare_digest(presented, "Bearer " + BEARER_TOKEN)

    def _deny(self) -> None:
        self._send_json(401, {"error": "unauthorized"})

    def _bridge_path(self) -> bool:
        path = self.path.split("?", 1)[0]
        if path == BRIDGE_PATH:
            return True
        # Tailscale Serve --set-path strips the matched prefix before
        # proxying (the VPS dev mapping /bridge -> loopback), so the
        # backend then sees /v1. BRIDGE_STRIP_PREFIX names that prefix.
        strip = os.environ.get("BRIDGE_STRIP_PREFIX", "").strip()
        return bool(strip) and path == BRIDGE_PATH.removeprefix(strip)

    def _bridge_hello_ok(self, text: bytes) -> bool:
        if _bridge_killed() or not BEARER_TOKEN:
            return False
        try:
            msg = json.loads(text.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return False
        if not isinstance(msg, dict) or msg.get("type") != "link.hello":
            return False
        presented = msg.get("auth")
        if not isinstance(presented, str):
            return False
        return hmac.compare_digest(presented.strip(), BEARER_TOKEN)

    def _handle_bridge_ws(self) -> None:
        key = self.headers.get("Sec-WebSocket-Key") or ""
        if not key:
            self._send_json(400, {"error": "missing Sec-WebSocket-Key"})
            return
        # Option A: the upgrade itself is exempt from every credential check.
        offered = [part.strip() for part in (self.headers.get("Sec-WebSocket-Protocol") or "").split(",")]
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", _ws_accept_key(key))
        if BRIDGE_SUBPROTOCOL in offered:
            self.send_header("Sec-WebSocket-Protocol", BRIDGE_SUBPROTOCOL)
        self.end_headers()
        self.wfile.flush()
        # The socket now speaks WebSocket frames, not HTTP: never let the
        # handler loop re-parse leftover frame bytes as a next request.
        self.close_connection = True
        # Idle-socket timeout must strictly exceed the longest dispatch
        # wait. Both were hard-coded/derived at 30 s, so a bridge silent
        # for >30 s while generating a reply (no interim frame) was
        # reaped here before its reply could arrive, and env-raised
        # dispatch timeouts (>30 s, up to 120 s) were unreachable.
        # _bridge_dispatch_timeout_s() is already validated/clamped
        # (default 30 s); the +30 s margin also covers the ~26 s
        # link.ping cadence plus jitter on an idle link.
        with contextlib.suppress(OSError):
            # 120s floor, as the running endpoint has it: the bridge's heartbeat
            # cadence is ~26s and a single invoke can occupy its link loop for
            # ~27s (plane writes), so a short read timeout tears down healthy
            # greeted connections mid-dispatch (§8 finding, 2026-12-22). The
            # second term keeps the timeout above a raised dispatch timeout.
            self.connection.settimeout(max(120.0, _bridge_dispatch_timeout_s() + 30.0))
        fragments = bytearray()
        greeted = False
        # One lock per connection, created once and reused for every send on
        # it (hello ack, ping pong, link.received, and — via _BRIDGE_LIVE —
        # dispatch), so concurrent writers can never split a frame.
        send_lock = threading.Lock()
        try:
            while True:
                frame = _ws_read_frame(self.rfile)
                if frame is None:
                    return
                fin, opcode, payload = frame
                if opcode == 0x8:  # close: echo code (if any) and end
                    # Type-only log (existing discipline: never payloads):
                    # distinguishes a peer-initiated close (rotation)
                    # from a listener-side socket-timeout reap in journals.
                    print("bridge close received", flush=True)
                    # Best-effort echo: retry on lock timeout so brief
                    # contention with a normal writer does not silently
                    # drop the close frame; still bounded, then cleanup.
                    for _attempt in range(3):
                        try:
                            if _try_send_frame(self.wfile, send_lock, 0x8, payload[:2], self.connection):
                                break
                        except OSError:
                            break
                    return
                if opcode == 0x9:  # ping -> pong
                    # Pong is best-effort: on lock contention / bounded
                    # timeout drop it and keep reading (like link.received
                    # below) instead of tearing down the sole greeted
                    # connection over transient contention with a healthy
                    # dispatch writer. Real write errors raise OSError;
                    # a poisoned/shutdown socket surfaces on the next
                    # read and the finally block fails pendings.
                    try:
                        _try_send_frame(self.wfile, send_lock, 0xA, payload, self.connection)
                    except OSError:
                        return
                    continue
                if opcode == 0xA:  # pong: ignore
                    continue
                if opcode not in (0x1, 0x0):  # text / continuation only
                    continue
                # Bound the reassembled message, not just each frame: many
                # in-limit fragments must not accumulate past WS_MAX_FRAME_BYTES
                # before json.loads ever sees the raw text.
                if len(fragments) + len(payload) > WS_MAX_FRAME_BYTES:
                    return
                fragments.extend(payload)
                if not fin:
                    continue
                text = bytes(fragments)
                fragments.clear()
                # Peek-parse only pre-greeting: post-greet frames are parsed
                # once below, and a stray/replayed link.hello is an ordinary
                # frame — never a re-auth trigger that can tear down the
                # live registration (or make this sole reader abort itself
                # contending for send_lock) mid-connection.
                if not greeted:
                    greeted = True
                    if not self._bridge_hello_ok(text):
                        # Generic refusal: never echo the presented token.
                        print(
                            "bridge hello refused" + (" (kill-switch active)" if _bridge_killed() else ""),
                            flush=True,
                        )
                        # Locked like every other send on this connection:
                        # an unlocked close could split a dispatch frame.
                        for _attempt in range(3):
                            try:
                                if _try_send_frame(
                                    self.wfile,
                                    send_lock,
                                    0x8,
                                    struct.pack("!H", 1008) + b"unauthorized",
                                    self.connection,
                                ):
                                    break
                            except OSError:
                                break
                        return
                    print("bridge hello accepted", flush=True)
                    # Hold this connection's send_lock across registration
                    # and the ack: a dispatch may snapshot the live state as
                    # soon as it is registered, but it must acquire this
                    # same lock to write, so the ack always reaches the
                    # bridge before any invoke. The ack write itself
                    # is timeout-bounded like every other writer (F-1).
                    if not send_lock.acquire(timeout=_bridge_send_timeout_s()):
                        return
                    ack_lock_transferred = False
                    # Same prune rule as _try_send_frame: only poison
                    # this ack laid with its worker finished may be
                    # pruned here; success must not discard poison
                    # laid externally mid-ack.
                    ack_discard_poison = False
                    try:
                        with _BRIDGE_STATE_LOCK:
                            if _BRIDGE_LIVE.get("wfile") is not self.wfile:
                                _BRIDGE_LIVE["generation"] = _BRIDGE_LIVE.get("generation", 0) + 1
                                _BRIDGE_LIVE["wfile"] = self.wfile
                                _BRIDGE_LIVE["send_lock"] = send_lock
                                _BRIDGE_LIVE["sock"] = self.connection
                            else:
                                # Repeat hello: repair live state to this
                                # connection's single lock instead of swapping.
                                _BRIDGE_LIVE["send_lock"] = send_lock
                                _BRIDGE_LIVE["sock"] = self.connection
                        try:
                            ack_sent, ack_worker = _send_frame_with_timeout_worker(
                                self.wfile,
                                0x1,
                                json.dumps(
                                    {"type": "link.hello.ack", "accepted": True, "protocol": BRIDGE_SUBPROTOCOL}
                                ).encode("utf-8"),
                                self.connection,
                            )
                        except BaseException:
                            # Poison + clear live/fail pendings promptly;
                            # the outer finally cleanup is idempotent.
                            try:
                                _poison_bridge_connection(self.wfile, send_lock, self.connection)
                                ack_discard_poison = True  # worker finished synchronously
                            except BaseException:  # noqa: BLE001, S110 - best-effort poison must not mask the original outcome
                                pass
                            raise
                        if not ack_sent:
                            # Ack timed out: a dispatch may already have
                            # snapshotted this registration and be blocked
                            # on send_lock. Poisoning fails it fast (its
                            # acquire poll observes the poison), clears the
                            # live registration, and a still-running ack
                            # writer keeps the lock until it stops. Claim
                            # ownership before poisoning/probing the worker
                            # so the finally cannot release under it.
                            ack_lock_transferred = True
                            poisoned_ok = False
                            try:
                                _poison_bridge_connection(self.wfile, send_lock, self.connection)
                                poisoned_ok = True
                            except BaseException:  # noqa: BLE001, S110 - best-effort poison must not mask the original outcome
                                pass
                            if ack_worker is not None and ack_worker.is_alive():
                                _release_lock_after_worker(ack_worker, send_lock)
                            else:
                                ack_lock_transferred = False
                                ack_discard_poison = poisoned_ok
                            return
                    except OSError:
                        return
                    finally:
                        if not ack_lock_transferred:
                            send_lock.release()
                            if ack_discard_poison:
                                _discard_poisoned_lock(send_lock)
                    continue
                # Log frame type only — never payloads or presented auth values.
                msg = None
                try:
                    msg = json.loads(text.decode("utf-8"))
                except (ValueError, RecursionError):  # incl. bad UTF-8
                    print("bridge frame unparsed", flush=True)
                else:
                    frame_type = msg.get("type") if isinstance(msg, dict) else None
                    print(
                        f"bridge frame type={frame_type}" if isinstance(frame_type, str) else "bridge frame unparsed",
                        flush=True,
                    )
                    if frame_type == "link.sync":
                        # Handshake diagnostics: field names only, never values.
                        print(f"bridge sync keys={sorted(msg.keys())}", flush=True)
                        items = msg.get("dispatches")
                        if isinstance(items, list):
                            first_keys = sorted(items[0].keys()) if items and isinstance(items[0], dict) else []
                            print(f"bridge sync dispatches={len(items)} item_keys={first_keys}", flush=True)
                consumed = False
                # Contract v1 (§8): an invoke.result satisfies the pending
                # invoke with the same invoke_id on this connection (stored
                # and signalled under the state lock, so the timeout path
                # sees it atomically); an event frame is stored for this
                # connection. Neither falls through to link.received, which
                # answers everything else.
                if (
                    isinstance(msg, dict)
                    and msg.get("type") == "invoke.result"
                    and isinstance(msg.get("invoke_id"), str)
                ):
                    result = {
                        "type": "invoke.result",
                        "invoke_id": msg["invoke_id"],
                        "status": msg.get("status"),
                        "body": msg.get("body") if isinstance(msg.get("body"), dict) else {},
                    }
                    with _BRIDGE_STATE_LOCK:
                        slot = _BRIDGE_INVOKE_PENDING.get(msg["invoke_id"])
                        if slot is not None and slot.get("wfile") is self.wfile:
                            _BRIDGE_INVOKE_PENDING.pop(msg["invoke_id"], None)
                            if "dispatch_id" in slot:
                                # Judge the id as sent: cleaning could turn a
                                # malformed id into a valid-looking one.
                                minted = result["body"].get("dispatch_id")
                                refused = _invoke_refused(result["status"], result["body"])
                                cleaned, _size = _clean_bridge_message(result)
                                if cleaned is None:
                                    result.update(status=None, body={})
                                else:
                                    result = cleaned
                                    if not refused and _dispatch_id_valid(minted):
                                        slot["dispatch_id"] = minted
                                        if "sent" in slot:
                                            slot["sent"]["duplicate"] = bool(result["body"].get("duplicate_suppressed"))
                                        _accept_dispatch_locked(slot, minted)
                            slot["result"] = result
                            slot["event"].set()
                            consumed = True
                    if consumed:
                        print(f"bridge invoke result id={msg['invoke_id']}", flush=True)
                elif (
                    isinstance(msg, dict)
                    and msg.get("type") == "event"
                    and isinstance(msg.get("dispatch_id"), str)
                ):
                    _record_event(msg, self.wfile)
                    consumed = True
                if not consumed:
                    try:
                        _try_send_frame(
                            self.wfile, send_lock, 0x1, b'{"type":"link.received","accepted":true}', self.connection
                        )
                    except OSError:
                        return
                    # link.received is a best-effort ack: on send_lock
                    # timeout drop it and keep reading instead of this sole
                    # reader aborting a live connection on writer contention.
        except OSError:
            return
        finally:
            # No send_lock taken here: disconnect cleanup must proceed even
            # while a writer is stuck holding it (bounded by _try_send_frame).
            with _BRIDGE_STATE_LOCK:
                if _BRIDGE_LIVE.get("wfile") is self.wfile:
                    _BRIDGE_LIVE["wfile"] = None
                    _BRIDGE_LIVE["send_lock"] = None
                    _BRIDGE_LIVE["sock"] = None
                    _BRIDGE_LIVE["generation"] = _BRIDGE_LIVE.get("generation", 0) + 1
                _fail_connection_invokes_locked(self.wfile)
                _release_connection_events_locked(self.wfile)
                # Prune this connection's poison entry unless a transferred
                # writer still holds the lock (its release daemon prunes).
                if not send_lock.locked():
                    _BRIDGE_POISONED_LOCKS.discard(send_lock)
            print("bridge disconnect", flush=True)

    def do_GET(self) -> None:
        if self._bridge_path():
            if (self.headers.get("Upgrade") or "").lower() == "websocket":
                self._handle_bridge_ws()
            else:
                self._send_json(426, {"error": "websocket required"})
            return
        if not self._authorized():
            self._deny()
            return
        if urlsplit(self.path).path == "/bridge/driver/pending":
            with _BRIDGE_STATE_LOCK:
                handoffs = [
                    dict(h) for h in _DRIVER_HANDOFFS.values()
                    if not h.get("claimed")
                ]
            self._send_json(200, {"handoffs": handoffs})
            return
        if urlsplit(self.path).path.startswith("/bridge/driver/events/"):
            dispatch_id = urlsplit(self.path).path.rsplit("/", 1)[-1]
            query = urlsplit(self.path).query
            after_seq = 0
            for pair in query.split("&"):
                if pair.startswith("after_seq="):
                    try:
                        after_seq = int(pair.split("=", 1)[1])
                    except ValueError:
                        after_seq = 0
            with _BRIDGE_STATE_LOCK:
                # An id this process never accepted (say, after a restart)
                # still shows what the live bridge has sent for it.
                buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_UNCLAIMED_EVENTS.get(
                    (dispatch_id, _BRIDGE_LIVE.get("wfile"))
                )
                events = list(buf["events"]) if buf else []
                truncated = bool(buf and buf["truncated"])
                terminal = buf["terminal_status"] if buf else ""
            events = [
                e for e in events
                if not isinstance(e.get("seq"), int) or e["seq"] > after_seq
            ]
            self._send_json(200, {"dispatch_id": dispatch_id,
                                  "events": events,
                                  "events_truncated": truncated,
                                  "terminal_status": terminal or None})
            return
        if urlsplit(self.path).path in ("/bridge/health", "/bridge/health/"):
            with _BRIDGE_STATE_LOCK:
                live = _BRIDGE_LIVE.get("wfile") is not None
            self._send_json(200, {
                "status": "ok",
                "live_bridge": live,
                "uptime_s": int(time.time() - _STARTED_AT),
                "version": "embed-standby-bridge/1",
            })
        elif self.path == "/health":
            self._send_empty_ok()
        elif self.path == "/info":
            # The fields the substrate-mcp client reads: model_id (pin check)
            # and max_client_batch_size (batch sizing). Values name the same
            # model and limits the primary TEI reports from its /info.
            self._send_json(200, {
                "model_id": MODEL_NAME,
                "served_model_name": MODEL_NAME,
                "model_type": {"embedding": {"pooling": "cls"}},
                "model_dtype": "float32",
                "max_client_batch_size": 32,
                "max_batch_requests": 8,
                "max_concurrent_requests": 512,
                "auto_truncate": True,
                "version": "standby-1.0",
            })
        elif self.path in ("/v1/models", "/v1/models/"):
            # TEI 404s this; the standby answers so OpenAI clients that probe
            # it do not fail the swap. Documented divergence, not parity.
            self._send_json(200, {
                "object": "list",
                "data": [{"id": MODEL_NAME, "object": "model", "owned_by": "standby"}],
            })
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if not self._authorized():
            self._deny()
            return
        if self.path == "/bridge/dispatch":
            self._post_bridge_dispatch()
        elif self.path == "/bridge/driver/claim":
            self._post_driver_claim()
        elif self.path == "/bridge/driver/invoke":
            self._post_driver_invoke()
        elif self.path == "/v1/embeddings":
            self._post_openai()
        elif self.path == "/embed":
            self._post_native()
        else:
            self._send_json(404, {"error": "not found"})

    def _post_bridge_dispatch(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": error})
            return
        prompt = body.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            self._send_json(400, {"error": "prompt required"})
            return
        if len(prompt.encode("utf-8")) > BRIDGE_PROMPT_MAX_BYTES:
            self._send_json(400, {"error": "prompt too large"})
            return

        def _opt_str(key: str) -> str:
            value = body.get(key, "")
            return value if isinstance(value, str) else ""

        def _opt_list(key: str) -> list:
            value = body.get(key)
            return value if isinstance(value, list) else []

        status, payload = _bridge_dispatch(
            prompt,
            tier=_opt_str("tier") or "ember",
            reason=_opt_str("reason"),
            title=_opt_str("title"),
            board_ref=_opt_str("board_ref"),
            correlation_id=_opt_str("correlation_id"),
            idempotency_key=_opt_str("idempotency_key"),
            tool_surface=_opt_str("tool_surface"),
            workspace=_opt_str("workspace"),
            tool_allowlist=_opt_list("tool_allowlist"),
            tool_denylist=_opt_list("tool_denylist"),
        )
        self._send_json(status, payload)

    def _post_driver_claim(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": error})
            return
        dispatch_id = body.get("dispatch_id")
        if not isinstance(dispatch_id, str) or not dispatch_id:
            self._send_json(400, {"error": "dispatch_id required"})
            return
        with _BRIDGE_STATE_LOCK:
            handoff = _DRIVER_HANDOFFS.get(dispatch_id)
            if handoff is None:
                self._send_json(404, {"error": "no such handoff"})
                return
            if handoff.get("claimed"):
                self._send_json(409, {"error": "handoff already claimed"})
                return
            handoff["claimed"] = True
            handoff["claimed_at"] = time.time()
            payload = dict(handoff)
        if _LIFECYCLE is not None:  # claimed() notes the claim on local disk before it returns, broker or not
            # So a restart does not offer the work again; flush() only gives the broker copy a head start.
            _LIFECYCLE.claimed(dispatch_id)
            _LIFECYCLE.flush()
        self._send_json(200, payload)

    def _post_driver_invoke(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": error})
            return
        path = body.get("path")
        invoke_body = body.get("body")
        if not isinstance(path, str) or not _driver_invoke_path_allowed(path):
            self._send_json(400, {"error": "path not allowed for driver invoke"})
            return
        if not isinstance(invoke_body, dict):
            self._send_json(400, {"error": "body must be an object"})
            return
        status, result_body = _bridge_invoke(path, invoke_body)
        self._send_json(200, {"status": status, "body": result_body})

    def _post_openai(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": {"message": error, "type": "invalid_request_error"}})
            return
        texts, error = validate_inputs(body.get("input"))
        if error:
            self._send_json(400, {"error": {"message": error, "type": "invalid_request_error"}})
            return
        vectors = embed_texts(texts)
        self._send_json(200, {
            "object": "list",
            "data": [
                {"object": "embedding", "embedding": v, "index": i}
                for i, v in enumerate(vectors)
            ],
            "model": MODEL_NAME,
            "usage": {"prompt_tokens": 0, "total_tokens": 0},
        })

    def _post_native(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": error, "error_type": "Invalid"})
            return
        texts, error = validate_inputs(body.get("inputs"))
        if error:
            self._send_json(400, {"error": f"Input validation error: {error}", "error_type": "Empty"})
            return
        self._send_json(200, embed_texts(texts))


class ThreadingHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    allow_reuse_address = True


def _lifecycle_from_env() -> bridge_lifecycle.Lifecycle | None:
    """The durable queue and Substrate recording (bridge_lifecycle.py), when configured.

    Imported only then: the Mac and Windows installs run a lone standby.py without the sibling modules.
    """
    settings = ("BRIDGE_NATS_URL_FILE", "BRIDGE_SUBSTRATE_URL", "BRIDGE_SUBSTRATE_TOKEN_FILE")  # any one loads it
    if not any(os.environ.get(name, "").strip() for name in settings):
        return None
    import bridge_lifecycle

    return bridge_lifecycle.from_env(BEARER_TOKEN)


def _restore_dispatches(lifecycle: bridge_lifecycle.Lifecycle) -> None:
    """Take back what an earlier process left. Each replay thread ends by its record's expiry at the latest.

    Accepted dispatches get their buffers again, so Muse's re-sent events attach when it reconnects; unclaimed
    kanbanos handoffs are offered again; dispatches never accepted are sent again under the same idempotency key (a
    field of the record, never one of its stored arguments), which Muse deduplicates.
    """
    accepted, pending = lifecycle.restore()
    with _BRIDGE_STATE_LOCK:
        for record in accepted:
            dispatch_id = record["dispatch_id"]
            if dispatch_id not in _BRIDGE_EVENT_BUFFERS:  # restore() returns only records that have a dispatch_id
                _make_room_for_buffer_locked()
                _BRIDGE_EVENT_BUFFERS[dispatch_id] = _new_event_buffer(dispatch_id)
            arguments = record.get("arguments")
            if arguments and not record.get("claimed"):
                _add_driver_handoff_locked({
                    "dispatch_id": dispatch_id, "prompt": arguments.get("prompt", ""),
                    "tier": arguments.get("tier", "ember"), "arguments": arguments,
                    "claimed": False, "handed_off_at": record.get("at", time.time()),  # args never hold the key
                })  # an argument left out of the record takes the dispatch default
    for record in pending:
        threading.Thread(target=_replay_dispatch, args=(record,), daemon=True).start()
    if accepted or pending:
        print(f"session provider: restored {len(accepted)} accepted and {len(pending)} unsent dispatches", flush=True)


# The arguments of a stored dispatch that _bridge_dispatch takes back. Never correlation_id or idempotency_key: those
# are fields of the record itself.
_REPLAY_ARGUMENTS = ("prompt", "tier", "reason", "title", "board_ref", "tool_surface", "workspace",
                     "tool_allowlist", "tool_denylist")
_REPLAY_MAX_AGE_S = 24 * 3600  # as long as the stream keeps a record


def _replay_dispatch(record: dict) -> None:
    """Send an unaccepted dispatch once Muse is connected; give it up if that takes until the record has expired."""
    expires = record.get("at", time.time()) + _REPLAY_MAX_AGE_S
    while True:
        if time.time() >= expires:
            # Nothing to drop or note: load() skips an expired record, and a new attempt may be using its key.
            print("session provider: an unsent dispatch expired before the bridge connected", flush=True)
            return
        with _BRIDGE_STATE_LOCK:
            if _BRIDGE_LIVE.get("wfile") is not None:
                break
        time.sleep(1)  # this daemon thread ends at the expiry above at the latest
    stored = record["arguments"]
    # An argument the first send left out (it was empty) takes the same default again.
    try:
        status, _ = _bridge_dispatch(**{name: stored[name] for name in _REPLAY_ARGUMENTS if name in stored},
                                     correlation_id=record.get("correlation_id", ""), idempotency_key=record["key"],
                                     replaying=True)
    except Exception as error:  # noqa: BLE001 - any fault keeps the record for the next start; there is no caller to tell
        print(f"session provider: could not replay an unsent dispatch ({type(error).__name__})", flush=True)
        return
    print(f"session provider: replayed an unsent dispatch: HTTP {status}", flush=True)


def main() -> int:
    global EMBEDDER, MODEL_NAME, _LIFECYCLE
    parser = argparse.ArgumentParser(description="FastEmbed embedding standby (cold, staging).")
    parser.add_argument("--host", default="127.0.0.1", help="bind host (staging: loopback only)")
    parser.add_argument("--port", type=int, default=18080, help="bind port")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="fastembed model name")
    parser.add_argument("--bridge-only", action="store_true", help="serve only /bridge/v1 (skip model load)")
    args = parser.parse_args()

    _LIFECYCLE = _lifecycle_from_env()
    if _LIFECYCLE is not None:
        print(f"session provider: durable queue {'on' if _LIFECYCLE.store else 'off'}", flush=True)
        _restore_dispatches(_LIFECYCLE)

    if args.bridge_only:
        print(f"ready http://{args.host}:{args.port} bridge-only path={BRIDGE_PATH}", flush=True)
    else:
        MODEL_NAME = args.model
        print(f"loading model {MODEL_NAME} (first start downloads it)...", flush=True)
        EMBEDDER = load_model(MODEL_NAME)
        print(f"ready http://{args.host}:{args.port} model={MODEL_NAME} dim={DIM}", flush=True)

    with ThreadingHTTPServer((args.host, args.port), StandbyHandler) as server, contextlib.suppress(KeyboardInterrupt):
        server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
