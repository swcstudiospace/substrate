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
from urllib.parse import urlsplit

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

# Live greeted bridge socket + pending dispatch replies (see _bridge_dispatch).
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
# terminal job.stage. Pending invokes are keyed by invoke_id; event frames
# are buffered per dispatch_id by the reader thread — they may arrive
# before the waiter learns the dispatch_id, and they flush from the
# bridge outbox after a reconnect, so the buffer must live outside any
# single wait. All access is under _BRIDGE_STATE_LOCK.
_BRIDGE_INVOKE_PENDING: dict = {}
_BRIDGE_EVENT_BUFFERS: dict = {}
# Buffers pinned by a waiting _bridge_dispatch caller when the shared
# buffer table is at capacity (all active): the caller holds the object
# and the reader appends to it via this registry, so its events/terminal
# are not lost to a table eviction. Only an accepted dispatch creates
# one, never a raw event frame.
_BRIDGE_PINNED_BUFFERS: dict = {}
# Staging for events arriving before their invoke.result: keyed by the
# not-yet-known dispatch_id, never adopted by a waiter directly. The
# reader migrates a staging buffer into the real buffer only when an
# invoke.result carries that dispatch_id, and drops staging when no
# invoke is pending, so a greeted peer cannot pre-create shared/pinned
# buffers for arbitrary or future ids.
_BRIDGE_EARLY_BUFFERS: dict = {}
BRIDGE_EARLY_BUFFERS_MAX = 32
_BRIDGE_TERMINAL_STATES = {"COMPLETED", "FAILED", "CANCELLED"}
BRIDGE_EVENTS_MAX_PER_DISPATCH = 1000
BRIDGE_EVENT_BUFFERS_MAX = 256


def _bridge_event_timeout_s() -> float:
    try:
        value = float(os.environ.get("BRIDGE_EVENT_TIMEOUT_S", "240"))
    except (TypeError, ValueError):
        return 240.0
    if not math.isfinite(value) or value <= 0:
        return 240.0
    return min(value, 900.0)


def _drop_buffer_registries_locked(dispatch_id: str) -> None:
    """Caller holds lock. Evicting a buffer must clean every registry
    keyed by dispatch_id (shared, pinned, early, handoff) consistently."""
    _BRIDGE_EVENT_BUFFERS.pop(dispatch_id, None)
    _BRIDGE_PINNED_BUFFERS.pop(dispatch_id, None)
    _BRIDGE_EARLY_BUFFERS.pop(dispatch_id, None)
    _DRIVER_HANDOFFS.pop(dispatch_id, None)


def _bridge_event_buffer_locked(dispatch_id: str):
    """Caller holds _BRIDGE_STATE_LOCK. Fetch-or-create the event buffer.

    At capacity, evict every done buffer (and its driver handoff) until
    there is room; if every buffer is still active, refuse (None) rather
    than grow past BRIDGE_EVENT_BUFFERS_MAX or evict an in-flight buffer
    a waiter is pinned to.
    """
    buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id)
    if buf is None:
        while len(_BRIDGE_EVENT_BUFFERS) >= BRIDGE_EVENT_BUFFERS_MAX:
            done_ids = [
                old_id for old_id, old in _BRIDGE_EVENT_BUFFERS.items()
                if old["done"].is_set()
            ]
            if not done_ids:
                return None
            for old_id in done_ids[: len(_BRIDGE_EVENT_BUFFERS) - BRIDGE_EVENT_BUFFERS_MAX + 1]:
                _drop_buffer_registries_locked(old_id)
        buf = {"events": [], "done": threading.Event(), "terminal_status": "", "terminal_at": None}
        _BRIDGE_EVENT_BUFFERS[dispatch_id] = buf
    return buf


def _pinned_event_buffer_locked(dispatch_id: str) -> dict:
    """Caller holds _BRIDGE_STATE_LOCK. The buffer a waiter pins for one
    dispatch: the shared-table buffer when one fits, else a pinned
    registry entry (only ever created here, for an accepted dispatch)."""
    buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id)
    if buf is not None:
        return _adopt_early_buffer_locked(dispatch_id, buf)
    buf = _adopt_early_buffer_locked(dispatch_id)
    if buf is not None:
        return buf
    buf = _bridge_event_buffer_locked(dispatch_id)
    if buf is None:
        buf = {"events": [], "done": threading.Event(), "terminal_status": "", "terminal_at": None}
        _BRIDGE_PINNED_BUFFERS[dispatch_id] = buf
    return buf


def _promote_pinned_locked(dispatch_id: str, buf) -> bool:
    """Caller holds lock. Move a pinned-only buffer into the shared table
    (evicting done buffers) so no pinned entry leaks; False if the shared
    table is full of active buffers. Already-shared/non-pinned = True."""
    if _BRIDGE_EVENT_BUFFERS.get(dispatch_id) is buf:
        return True
    if _BRIDGE_PINNED_BUFFERS.get(dispatch_id) is not buf:
        return True
    while len(_BRIDGE_EVENT_BUFFERS) >= BRIDGE_EVENT_BUFFERS_MAX:
        done_ids = [i for i, o in _BRIDGE_EVENT_BUFFERS.items() if o["done"].is_set()]
        if not done_ids:
            return False
        for old_id in done_ids[: len(_BRIDGE_EVENT_BUFFERS) - BRIDGE_EVENT_BUFFERS_MAX + 1]:
            _drop_buffer_registries_locked(old_id)
    _BRIDGE_EVENT_BUFFERS[dispatch_id] = buf
    del _BRIDGE_PINNED_BUFFERS[dispatch_id]
    return True


def _append_bridge_event_locked(buf, msg) -> bool:
    """Caller holds lock. Append one event frame to buf; True if consumed.
    Terminal sets terminal_status/terminal_at and signals done, but does
    NOT drop the driver handoff: the driver polls events afterwards and
    must still reach the terminal event/status (prune expires it)."""
    payload = _bound_value(msg.get("payload")) if isinstance(msg.get("payload"), dict) else {}
    ev_class = _bounded_str(msg.get("class"))
    is_terminal = (ev_class == "job.stage"
                   and str(payload.get("status", "")) in _BRIDGE_TERMINAL_STATES)
    if is_terminal and buf.get("terminal_status"):
        return True
    if len(buf["events"]) >= BRIDGE_EVENTS_MAX_PER_DISPATCH and not is_terminal:
        return False
    if len(buf["events"]) >= BRIDGE_EVENTS_MAX_PER_DISPATCH:
        buf["events"].pop(0)
    buf["events"].append({
        "seq": msg.get("seq") if isinstance(msg.get("seq"), int) and not isinstance(msg.get("seq"), bool) else None,
        "class": ev_class,
        "author": _bounded_str(msg.get("author")),
        "payload": payload,
        "ts": _bounded_str(msg.get("ts")),
    })
    if is_terminal:
        buf["terminal_status"] = str(payload["status"])
        buf["terminal_at"] = time.time()
        buf["done"].set()
    return True


def _early_buffer_locked(dispatch_id: str):
    buf = _BRIDGE_EARLY_BUFFERS.get(dispatch_id)
    if buf is None:
        if len(_BRIDGE_EARLY_BUFFERS) >= BRIDGE_EARLY_BUFFERS_MAX:
            return None
        buf = {"events": [], "done": threading.Event(), "terminal_status": "", "terminal_at": None}
        _BRIDGE_EARLY_BUFFERS[dispatch_id] = buf
    return buf


def _drop_early_buffers_locked() -> None:
    if not _BRIDGE_INVOKE_PENDING:
        _BRIDGE_EARLY_BUFFERS.clear()


def _adopt_early_buffer_locked(dispatch_id: str, target=None):
    """Caller holds lock. Migrate staged pre-acceptance events for
    dispatch_id into target (or a fresh shared/pinned buffer)."""
    early = _BRIDGE_EARLY_BUFFERS.pop(dispatch_id, None)
    if early is None:
        return target
    if target is None:
        target = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id)
    if target is None:
        target = _bridge_event_buffer_locked(dispatch_id)
        if target is None:
            _BRIDGE_PINNED_BUFFERS[dispatch_id] = early
            return early
        # Fresh buffer created above is distinct from early: move events.
        target["events"].extend(early["events"])
    elif target is not early:
        target["events"].extend(early["events"])
    else:
        return target
    if early.get("terminal_status") and not target.get("terminal_status"):
        target["terminal_status"] = early["terminal_status"]
        target["terminal_at"] = early.get("terminal_at")
        target["done"].set()
    # Re-trim to per-dispatch cap keeping the terminal (last) event.
    if len(target["events"]) > BRIDGE_EVENTS_MAX_PER_DISPATCH:
        del target["events"][: len(target["events"]) - BRIDGE_EVENTS_MAX_PER_DISPATCH]
    return target


def _bounded_str(value, limit: int = 200):
    return value[:limit] if isinstance(value, str) else None


BRIDGE_VALUE_MAX_BYTES = 65536


def _bound_value(value, _depth: int = 0, _budget=None):
    """Bound bridge-supplied JSON with a TOTAL budget (not only per-node
    caps): strings/containers consume BRIDGE_VALUE_MAX_BYTES across the
    whole value, so many large leaves cannot expand to gigabytes."""
    if _budget is None:
        _budget = [BRIDGE_VALUE_MAX_BYTES]
    if isinstance(value, str):
        take = max(0, min(len(value.encode("utf-8", "ignore")), _budget[0]))
        # len>take only when budget truncates; char-slice keeps it simple.
        out = value[:BRIDGE_REPLY_MAX_BYTES]
        _budget[0] -= len(out.encode("utf-8", "ignore")) + 2
        if _budget[0] < 0:
            out = out[: max(0, len(out) + _budget[0])]
            _budget[0] = 0
        return out
    if isinstance(value, bool) or value is None or isinstance(value, (int, float)):
        _budget[0] -= 8
        return value
    if _depth > 6 or _budget[0] <= 0:
        return None
    if isinstance(value, dict):
        out = {}
        for k, v in list(value.items())[:100]:
            if _budget[0] <= 0:
                break
            key = str(k)[:200]
            _budget[0] -= len(key.encode("utf-8", "ignore")) + 4
            out[key] = _bound_value(v, _depth + 1, _budget)
        return out
    if isinstance(value, list):
        return [_bound_value(v, _depth + 1, _budget) for v in value[:1000] if _budget[0] > 0]
    text = str(value)[:200]
    _budget[0] -= len(text) + 2
    return text


def _bound_events_for_response(events: list) -> list:
    """Cap echoed events at one WS frame, dropping oldest first (terminal
    last kept). O(n): size each event once, keep the fitting tail."""
    events = list(events)
    sizes = []
    for e in events:
        try:
            sizes.append(len(json.dumps(e).encode("utf-8")) + 1)
        except (TypeError, ValueError):
            sizes.append(WS_MAX_FRAME_BYTES + 1)
    total = sum(sizes)
    start = 0
    while len(events) - start > 1 and total > WS_MAX_FRAME_BYTES:
        total -= sizes[start]
        start += 1
    return events[start:]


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
# is deliberately no fallback to the seat surface.
# The driver routes below are gated only by the endpoint bearer token,
# and pending/claim expose full prompt/arguments: deployments MUST
# issue that token driver-only (never shared with other loopback
# callers), and events/invoke are scoped to claimed handoffs.
_DRIVER_HANDOFFS: dict = {}


def _driver_handoff_ttl_s() -> float:
    try:
        value = float(os.environ.get("BRIDGE_DRIVER_HANDOFF_TTL_S", "3600"))
    except (TypeError, ValueError):
        return 3600.0
    if not math.isfinite(value) or value <= 0:
        return 3600.0
    return min(value, 86400.0)


def _prune_driver_handoffs_locked(now: float | None = None) -> None:
    """Caller holds _BRIDGE_STATE_LOCK. Release stale claims (so the real
    driver can re-claim an abandoned handoff) and drop unclaimed
    handoffs past the TTL, bounding _DRIVER_HANDOFFS growth."""
    now = time.time() if now is None else now
    ttl = _driver_handoff_ttl_s()
    for dispatch_id, handoff in list(_DRIVER_HANDOFFS.items()):
        buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id)
        terminal_at = buf.get("terminal_at") if buf else None
        if isinstance(terminal_at, (int, float)) and now - terminal_at > ttl:
            del _DRIVER_HANDOFFS[dispatch_id]
            if buf is not None and _BRIDGE_PINNED_BUFFERS.get(dispatch_id) is buf:
                del _BRIDGE_PINNED_BUFFERS[dispatch_id]
            continue
        if handoff.get("claimed"):
            claimed_at = handoff.get("claimed_at")
            if isinstance(claimed_at, (int, float)) and now - claimed_at > ttl:
                handoff["claimed"] = False
                handoff["claimed_by"] = None
                handoff["claimed_at"] = None
        else:
            handed_off_at = handoff.get("handed_off_at")
            if isinstance(handed_off_at, (int, float)) and now - handed_off_at > ttl:
                del _DRIVER_HANDOFFS[dispatch_id]
                _BRIDGE_PINNED_BUFFERS.pop(dispatch_id, None)
    for dispatch_id, buf in list(_BRIDGE_PINNED_BUFFERS.items()):
        if dispatch_id in _DRIVER_HANDOFFS:
            continue
        terminal_at = buf.get("terminal_at")
        if isinstance(terminal_at, (int, float)) and now - terminal_at > ttl:
            del _BRIDGE_PINNED_BUFFERS[dispatch_id]


def _driver_id_from(value) -> str | None:
    return value.strip()[:200] if isinstance(value, str) and value.strip() else None


def _driver_invoke_path_allowed(path: str, driver_id=None) -> bool:
    """Driver invokes may only target a claimed dispatch claimed by the
    caller: middle segment must be a claimed handoff's dispatch_id and,
    when claimed_by is set, driver_id must equal it."""
    parts = [seg for seg in str(path).split("/") if seg]
    if not (
        len(parts) == 3
        and parts[0] == "dispatch"
        and parts[2] in ("events", "hitl", "complete")
        and parts[1] not in (".", "..")
        and "\\" not in parts[1]
    ):
        return False
    with _BRIDGE_STATE_LOCK:
        _prune_driver_handoffs_locked()
        handoff = _DRIVER_HANDOFFS.get(parts[1])
        if not (handoff and handoff.get("claimed")):
            return False
        claimed_by = handoff.get("claimed_by")
        return claimed_by is not None and _driver_id_from(driver_id) == claimed_by


# A dispatch.result reply is echoed back to the dispatch caller, so it is
# validated and bounded here rather than passed through verbatim: only the
# reply fields the bridge is expected to send, with bounded text.
BRIDGE_REPLY_MAX_BYTES = 65536
BRIDGE_PROMPT_MAX_BYTES = BRIDGE_REPLY_MAX_BYTES
_BRIDGE_REPLY_KEYS = {"type", "id", "text", "ok"}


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


def _bridge_reply_valid(msg) -> bool:
    """Fail closed on dispatch.result shapes outside the expected reply.

    Rejects extra fields (e.g. error/status the reply must never dictate),
    a missing/non-string id or text, and oversize text.
    """
    if not isinstance(msg, dict) or set(msg) - _BRIDGE_REPLY_KEYS:
        return False
    if msg.get("type") != "link.dispatch.result":
        return False
    dispatch_id = msg.get("id")
    if not isinstance(dispatch_id, str) or not dispatch_id or len(dispatch_id) > 64:
        return False
    text = msg.get("text")
    # Empty/whitespace-only text is a failed/empty bridge response, not a
    # successful dispatch: reject it (incl. ok:true replies carrying no
    # meaningful content) so the caller gets 502 instead of a 200.
    if not isinstance(text, str) or not text.strip() or len(text.encode("utf-8")) > BRIDGE_REPLY_MAX_BYTES:
        return False
    # Reject C0 controls (except whitespace that may legitimately appear
    # in reply prose) and DEL: a reply that smuggles them is not plain text.
    if any((ord(c) < 0x20 and c not in "\t\n\r") or ord(c) == 0x7F for c in text):
        return False
    # ok must be present and boolean: a reply omitting ok is not a
    # well-formed success/failure signal, whatever text it carries.
    return isinstance(msg.get("ok"), bool)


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
        except BaseException as exc:  # propagated on the calling thread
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
        try:
            shutdown(socket.SHUT_RDWR)
        except (AttributeError, OSError, ValueError):
            pass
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
    this connection/generation, and fails its pending dispatches
    promptly. Caller must not hold the state lock.
    """
    shutdown = getattr(sock, "shutdown", None)
    if shutdown is not None:
        try:
            shutdown(socket.SHUT_RDWR)
        except (AttributeError, OSError, ValueError):
            pass
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_POISONED_LOCKS.add(send_lock)
        if _BRIDGE_LIVE.get("wfile") is wfile and _BRIDGE_LIVE.get("send_lock") is send_lock:
            _BRIDGE_LIVE["wfile"] = None
            _BRIDGE_LIVE["send_lock"] = None
            _BRIDGE_LIVE["sock"] = None
            _BRIDGE_LIVE["generation"] = _BRIDGE_LIVE.get("generation", 0) + 1
        for pending_id, pending_slot in list(_BRIDGE_INVOKE_PENDING.items()):
            if pending_slot.get("wfile") is wfile:
                del _BRIDGE_INVOKE_PENDING[pending_id]
                if pending_slot.get("result") is None:
                    pending_slot["failed"] = True
                pending_slot["event"].set()


def _release_lock_after_worker(worker, send_lock) -> None:
    def _release() -> None:
        worker.join()
        try:
            send_lock.release()
        except RuntimeError:
            pass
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
            except BaseException:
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
            except BaseException:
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
                     tool_surface: str = "", workspace: str = "",
                     tool_allowlist=None, tool_denylist=None) -> tuple[int, dict]:
    """Dispatch to the Muse bridge via the contract v1 invoke envelope.

    Sends {"type":"invoke","method":"POST","path":"/dispatch", body with
    tool "session.dispatch"} over the greeted bridge connection (the
    connection itself was authenticated at hello, so invoke_id +
    originating connection authenticate the reply), awaits the correlated
    invoke.result — the acceptance, carrying the bridge-minted
    dispatch_id — then collects the event stream for that dispatch_id
    until the terminal job.stage event. A caller deadline reports the
    stage reached; it never cancels the dispatch (CONTRACT §12).
    Returns (http_status, payload) for the POST /bridge/dispatch route.
    """
    started = time.monotonic()
    if not isinstance(prompt, str) or not prompt.strip():
        return 400, {"error": "prompt required"}
    if len(prompt.encode("utf-8")) > BRIDGE_PROMPT_MAX_BYTES:
        return 400, {"error": "prompt too large"}
    if tier is None or tier == "":
        tier = "ember"
    if not isinstance(tier, str):
        return 400, {"error": "tier must be a string"}
    tier = tier.strip().lower() or "ember"
    if tier not in ("ember", "haiku", "spark", "wonder"):
        return 400, {"error": f"unknown tier: {tier}"}
    if reason is None:
        reason = ""
    if not isinstance(reason, str):
        return 400, {"error": "reason must be a string"}
    reason = reason.strip()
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
        correlation_id = ((correlation_id or "").strip()[:200] or f"kb-{invoke_id[:12]}")
        idempotency_key = ((idempotency_key or "").strip()[:200] or uuid.uuid4().hex)
        slot = {
            "event": threading.Event(),
            "result": None,
            "failed": False,
            "wfile": wfile,
            "generation": generation,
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
        arguments["tool_allowlist"] = [str(t)[:200] for t in list(tool_allowlist)[:200]]
    if tool_denylist:
        arguments["tool_denylist"] = [str(t)[:200] for t in list(tool_denylist)[:200]]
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
        if slot.get("result") is None:
            slot["failed"] = True
        slot["event"].set()
        if slot.get("result") is None and (
            _BRIDGE_LIVE.get("wfile") is wfile
            and _BRIDGE_LIVE.get("generation", 0) == generation
        ):
            _BRIDGE_LIVE["wfile"] = None
            _BRIDGE_LIVE["send_lock"] = None
            _BRIDGE_LIVE["sock"] = None
            _BRIDGE_LIVE["generation"] = generation + 1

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
        _drop_early_buffers_locked()
        result = slot["result"]
        failed = slot["failed"]
        # Poison may have landed after this slot was popped (so the
        # pending sweep no longer sees it); re-check under the lock.
        if result is None and send_lock in _BRIDGE_POISONED_LOCKS:
            failed = True
        # Pin the accepted dispatch's buffer under this same lock, so an
        # event landing between result and collection finds it by id.
        pinned_buf = None
        if result is not None:
            _body = result.get("body") if isinstance(result.get("body"), dict) else {}
            _did = _body.get("dispatch_id")
            if isinstance(_did, str) and _did and _body.get("outcome") != "refused":
                pinned_buf = _pinned_event_buffer_locked(_did)
    if result is None:
        if failed:
            return 503, {"error": "no live bridge", "invoke_id": invoke_id}
        return 504, {"error": "invoke timeout", "invoke_id": invoke_id}
    body = result.get("body") if isinstance(result.get("body"), dict) else {}
    if body.get("outcome") == "refused":
        status = result.get("status")
        return (status if isinstance(status, int) and 100 <= status <= 599 else 502), {
            "ok": False,
            "error": _bounded_str(body.get("error_code"), 200) or "refused",
            "detail": _bounded_str(body.get("detail"), BRIDGE_REPLY_MAX_BYTES) or "",
            "invoke_id": invoke_id,
            "invoke_result": result,
        }
    dispatch_id = body.get("dispatch_id")
    if not isinstance(dispatch_id, str) or not dispatch_id:
        return 502, {"error": "invalid invoke result", "invoke_id": invoke_id,
                     "invoke_result": result}
    if tool_surface == "kanbanos" and body.get("duplicate_suppressed"):
        # Duplicate of an already-accepted dispatch: return at once,
        # never wait on a dispatch this call will not fulfil.
        with _BRIDGE_STATE_LOCK:
            buf = pinned_buf or _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id)
            events = _bound_events_for_response(list(buf["events"])) if buf else []
            if buf is not None and not _promote_pinned_locked(dispatch_id, buf):
                if dispatch_id not in _DRIVER_HANDOFFS:
                    _BRIDGE_PINNED_BUFFERS.pop(dispatch_id, None)
        return 202, {
            "ok": True,
            "id": dispatch_id,
            "reply": {"text": "", "ok": True},
            "invoke_id": invoke_id,
            "dispatch_id": dispatch_id,
            "duplicate_suppressed": True,
            "fulfilment": "kanbanos-session",
            "fulfilment_async": True,
            "invoke_result": result,
            "events": events,
            "terminal_status": None,
            "wall_clock_s": round(time.monotonic() - started, 3),
        }
    if tool_surface == "kanbanos":
        # KanbanOS-session fulfilment is asynchronous by construction:
        # register the handoff for the session driver and return at
        # acceptance. The dispatch stays QUEUED on the bridge until the
        # driver's session produces its events — the caller's deadline
        # semantics (CONTRACT §12) are unchanged, nothing is cancelled.
        with _BRIDGE_STATE_LOCK:
            _prune_driver_handoffs_locked()
            _DRIVER_HANDOFFS[dispatch_id] = {
                "dispatch_id": dispatch_id,
                "prompt": prompt,
                "tier": tier,
                "arguments": arguments,
                "claimed": False,
                "claimed_by": None,
                "claimed_at": None,
                "handed_off_at": time.time(),
            }
            buf = pinned_buf or _pinned_event_buffer_locked(dispatch_id)
            events = _bound_events_for_response(list(buf["events"]))
        return 202, {
            "ok": True,
            "id": dispatch_id,
            "reply": {"text": "", "ok": True},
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
    # deadline, which reports the stage reached and kills nothing). The
    # buffer object is pinned: never re-looked-up by id, so an eviction
    # cannot swap in a fresh empty buffer and lose events/terminal.
    if pinned_buf is None:
        with _BRIDGE_STATE_LOCK:
            pinned_buf = _pinned_event_buffer_locked(dispatch_id)
    deadline = time.monotonic() + _bridge_event_timeout_s()
    while True:
        with _BRIDGE_STATE_LOCK:
            events = list(pinned_buf["events"])
            terminal_status = pinned_buf["terminal_status"]
            done_event = pinned_buf["done"]
        if terminal_status or time.monotonic() >= deadline:
            break
        done_event.wait(min(5.0, max(0.0, deadline - time.monotonic())))
    with _BRIDGE_STATE_LOCK:
        if _BRIDGE_PINNED_BUFFERS.get(dispatch_id) is pinned_buf:
            del _BRIDGE_PINNED_BUFFERS[dispatch_id]
    events = _bound_events_for_response(events)
    reply_text = "".join(
        e["payload"]["text"] for e in events
        if e.get("class") == "message"
        and isinstance(e.get("payload"), dict)
        and isinstance(e["payload"].get("text"), str)
    )[:BRIDGE_REPLY_MAX_BYTES]
    if terminal_status in ("FAILED", "CANCELLED"):
        return 502, {
            "ok": False,
            "id": dispatch_id,
            "reply": {"text": reply_text, "ok": False},
            "error": terminal_status.lower(),
            "invoke_id": invoke_id,
            "dispatch_id": dispatch_id,
            "duplicate_suppressed": bool(body.get("duplicate_suppressed")),
            "invoke_result": result,
            "events": events,
            "terminal_status": terminal_status,
            "wall_clock_s": round(time.monotonic() - started, 3),
        }
    if not terminal_status:
        return 202, {
            "ok": False,
            "id": dispatch_id,
            "reply": {"text": reply_text, "ok": False},
            "error": "deadline_exceeded",
            "running": True,
            "deadline_exceeded": True,
            "invoke_id": invoke_id,
            "dispatch_id": dispatch_id,
            "duplicate_suppressed": bool(body.get("duplicate_suppressed")),
            "invoke_result": result,
            "events": events,
            "terminal_status": None,
            "wall_clock_s": round(time.monotonic() - started, 3),
        }
    if terminal_status == "COMPLETED" and not reply_text.strip():
        return 502, {
            "ok": False,
            "id": dispatch_id,
            "reply": {"text": reply_text, "ok": False},
            "error": "empty_reply",
            "invoke_id": invoke_id,
            "dispatch_id": dispatch_id,
            "duplicate_suppressed": bool(body.get("duplicate_suppressed")),
            "invoke_result": result,
            "events": events,
            "terminal_status": terminal_status,
            "wall_clock_s": round(time.monotonic() - started, 3),
        }
    return 200, {
        "ok": True,
        "id": dispatch_id,
        "reply": {"text": reply_text, "ok": True},
        "invoke_id": invoke_id,
        "dispatch_id": dispatch_id,
        "duplicate_suppressed": bool(body.get("duplicate_suppressed")),
        "invoke_result": result,
        "events": events,
        "terminal_status": terminal_status or None,
        "wall_clock_s": round(time.monotonic() - started, 3),
    }


def _normalize_driver_status(status, body) -> int:
    if isinstance(body, dict) and body.get("outcome") == "refused":
        return 502
    return status if isinstance(status, int) and 200 <= status <= 299 and status not in (204, 205) else 502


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
        if slot.get("result") is None and (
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
        _drop_early_buffers_locked()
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
    result_body = _bound_value(result.get("body")) if isinstance(result.get("body"), dict) else {}
    return _normalize_driver_status(result.get("status"), result_body), result_body


def _bridge_killed() -> bool:
    # Kill-switch drill: when set, every hello is refused (still 1008 generic).
    return os.environ.get("BRIDGE_KILL_SWITCH", "").strip() == "1"


def _ws_accept_key(key: str) -> str:
    digest = hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()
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
        try:
            # 120s floor, as the running endpoint has it: the bridge's heartbeat
            # cadence is ~26s and a single invoke can occupy its link loop for
            # ~27s (plane writes), so a short read timeout tears down healthy
            # greeted connections mid-dispatch (§8 finding, 2026-12-22). The
            # second term keeps the timeout above a raised dispatch timeout.
            self.connection.settimeout(max(120.0, _bridge_dispatch_timeout_s() + 30.0))
        except OSError:
            pass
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
                    # bridge before any link.dispatch. The ack write itself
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
                            except BaseException:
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
                            except BaseException:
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
                except (ValueError, UnicodeDecodeError):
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
                # Correlate only a well-typed dispatch.result for a pending id
                # on this connection; pop+store+signal under the state lock so
                # the timeout path sees the reply atomically. A result on any
                # other connection, or an invalid/oversize result on this one,
                # never satisfies the dispatch as a reply. Other frames keep
                # prior behavior (link.received) and never satisfy a dispatch.
                consumed = False
                # Contract v1 (§8): an invoke.result satisfies the pending
                # invoke with the same invoke_id on this connection; an
                # event frame is buffered per dispatch_id (the waiter may
                # not know the id yet) and a terminal job.stage completes
                # its buffer. Neither falls through to link.received.
                if (
                    isinstance(msg, dict)
                    and msg.get("type") == "invoke.result"
                    and isinstance(msg.get("invoke_id"), str)
                ):
                    with _BRIDGE_STATE_LOCK:
                        slot = _BRIDGE_INVOKE_PENDING.get(msg["invoke_id"])
                        if slot is not None and slot.get("wfile") is self.wfile:
                            _BRIDGE_INVOKE_PENDING.pop(msg["invoke_id"], None)
                            _body = _bound_value(msg.get("body")) if isinstance(msg.get("body"), dict) else {}
                            slot["result"] = {
                                "type": "invoke.result",
                                "invoke_id": msg["invoke_id"],
                                "status": msg.get("status"),
                                "body": _body,
                            }
                            _did = _body.get("dispatch_id") if isinstance(_body, dict) else None
                            if isinstance(_did, str) and _did:
                                _adopt_early_buffer_locked(_did)
                            slot["event"].set()
                            consumed = True
                    if consumed:
                        print(f"bridge invoke result id={msg['invoke_id']}", flush=True)
                elif (
                    isinstance(msg, dict)
                    and msg.get("type") == "event"
                    and isinstance(msg.get("dispatch_id"), str)
                    and msg.get("dispatch_id")
                ):
                    with _BRIDGE_STATE_LOCK:
                        dispatch_id = msg["dispatch_id"]
                        buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id) or _BRIDGE_EARLY_BUFFERS.get(dispatch_id)
                        if buf is None and dispatch_id in _DRIVER_HANDOFFS:
                            buf = _bridge_event_buffer_locked(dispatch_id)
                        elif buf is None and _BRIDGE_INVOKE_PENDING:
                            # Stage pre-acceptance events; migrated into the
                            # real buffer on invoke.result / waiter pin.
                            buf = _early_buffer_locked(dispatch_id)
                        if buf is not None:
                            payload = _bound_value(msg.get("payload")) if isinstance(msg.get("payload"), dict) else {}
                            ev_class = _bounded_str(msg.get("class"))
                            is_terminal = (
                                ev_class == "job.stage"
                                and str(payload.get("status", "")) in _BRIDGE_TERMINAL_STATES
                            )
                            if is_terminal and buf["terminal_status"]:
                                consumed = True
                            elif len(buf["events"]) >= BRIDGE_EVENTS_MAX_PER_DISPATCH:
                                if is_terminal:
                                    # Terminal bypasses the per-dispatch
                                    # cap: make room so it is never dropped.
                                    buf["events"].pop(0)
                                    buf["events"].append({
                                        "seq": msg.get("seq") if isinstance(msg.get("seq"), int) and not isinstance(msg.get("seq"), bool) else None,
                                        "class": ev_class,
                                        "author": _bounded_str(msg.get("author")),
                                        "payload": payload,
                                        "ts": _bounded_str(msg.get("ts")),
                                    })
                                    buf["terminal_status"] = str(payload["status"])
                                    buf["done"].set()
                                    consumed = True
                                # Non-terminal over cap: dropped, not
                                # consumed (falls through to link.received).
                            else:
                                buf["events"].append({
                                    "seq": msg.get("seq") if isinstance(msg.get("seq"), int) and not isinstance(msg.get("seq"), bool) else None,
                                    "class": ev_class,
                                    "author": _bounded_str(msg.get("author")),
                                    "payload": payload,
                                    "ts": _bounded_str(msg.get("ts")),
                                })
                                consumed = True
                                if is_terminal:
                                    buf["terminal_status"] = str(payload["status"])
                                    buf["done"].set()
                if not consumed and (
                    isinstance(msg, dict)
                    and False  # legacy pre-v1 reply: no slot is ever populated; falls through to link.received
                    and isinstance(msg.get("id"), str)
                ):
                    with _BRIDGE_STATE_LOCK:
                        candidate = _BRIDGE_PENDING.get(msg["id"])
                        if candidate is not None and candidate.get("wfile") is self.wfile:
                            _BRIDGE_PENDING.pop(msg["id"], None)
                            # Single size bound: _bridge_reply_valid caps the
                            # text field; the raw frame legitimately exceeds
                            # BRIDGE_REPLY_MAX_BYTES by its JSON overhead.
                            if _bridge_reply_valid(msg):
                                candidate["reply"] = dict(msg)
                            else:
                                candidate["invalid"] = True
                            candidate["event"].set()
                            consumed = True
                    if consumed:
                        print(f"bridge dispatch reply id={msg['id']}", flush=True)
                if not consumed:
                    try:
                        sent = _try_send_frame(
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
                for invoke_id, invoke_slot in list(_BRIDGE_INVOKE_PENDING.items()):
                    if invoke_slot.get("wfile") is self.wfile:
                        del _BRIDGE_INVOKE_PENDING[invoke_id]
                        if invoke_slot.get("result") is None:
                            invoke_slot["failed"] = True
                        invoke_slot["event"].set()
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
                _prune_driver_handoffs_locked()
                handoffs = [
                    dict(h) for h in _DRIVER_HANDOFFS.values()
                    if not h.get("claimed")
                ]
            self._send_json(200, {"handoffs": handoffs})
            return
        if urlsplit(self.path).path.startswith("/bridge/driver/events/"):
            dispatch_id = urlsplit(self.path).path.rsplit("/", 1)[-1]
            query = urlsplit(self.path).query
            params, _bad = {}, False
            for pair in (query.split("&") if query else []):
                if "=" not in pair or pair.split("=", 1)[0] in params:
                    _bad = True
                    break
                params[pair.split("=", 1)[0]] = pair.split("=", 1)[1]
            after_seq = 0
            if not _bad and "after_seq" in params:
                try:
                    after_seq = int(params["after_seq"])
                    if after_seq < 0 or str(after_seq) != params["after_seq"].strip().lstrip("+"):
                        raise ValueError
                except ValueError:
                    _bad = True
            if _bad:
                self._send_json(400, {"error": "malformed query"})
                return
            caller = _driver_id_from(params.get("driver_id") or self.headers.get("X-Driver-Id"))
            with _BRIDGE_STATE_LOCK:
                _prune_driver_handoffs_locked()
                handoff = _DRIVER_HANDOFFS.get(dispatch_id)
                if handoff is None or not handoff.get("claimed") or caller is None or caller != handoff.get("claimed_by"):
                    # Events are scoped to claimed handoffs.
                    events = None
                    terminal = ""
                else:
                    buf = _BRIDGE_EVENT_BUFFERS.get(dispatch_id) or _BRIDGE_PINNED_BUFFERS.get(dispatch_id)
                    events = list(buf["events"]) if buf else []
                    terminal = buf["terminal_status"] if buf else ""
            if events is None:
                self._send_json(404, {"error": "no such claimed handoff"})
                return
            # Non-int/missing seq events are dropped, never replayed on
            # every poll regardless of after_seq.
            events = [
                e for e in events
                if isinstance(e.get("seq"), int) and not isinstance(e.get("seq"), bool)
                and e["seq"] > after_seq
            ]
            self._send_json(200, {"dispatch_id": dispatch_id,
                                  "events": _bound_events_for_response(events),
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

        for _k in ("tier", "reason", "title", "board_ref", "correlation_id", "idempotency_key", "tool_surface", "workspace"):
            if _k in body and body.get(_k) is not None and not isinstance(body.get(_k), str):
                self._send_json(400, {"error": f"{_k} must be a string"})
                return
        for _k in ("tool_allowlist", "tool_denylist"):
            _v = body.get(_k)
            if _v is not None and (not isinstance(_v, list) or len(_v) > 200 or any(not isinstance(x, str) for x in _v)):
                self._send_json(400, {"error": f"{_k} must be a list of at most 200 strings"})
                return

        def _opt_str(key: str) -> str:
            value = body.get(key, "")
            return value if isinstance(value, str) else ""

        def _opt_list(key: str) -> list:
            value = body.get(key)
            return list(value)[:200] if isinstance(value, list) else []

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
        claimer = _driver_id_from(body.get("driver_id") or body.get("claimer"))
        if claimer is None:
            self._send_json(400, {"error": "driver_id required"})
            return
        with _BRIDGE_STATE_LOCK:
            _prune_driver_handoffs_locked()
            handoff = _DRIVER_HANDOFFS.get(dispatch_id)
            if handoff is None:
                status, payload = 404, {"error": "no such handoff"}
            elif handoff.get("claimed"):
                if claimer == handoff.get("claimed_by"):
                    status, payload = 200, dict(handoff)
                else:
                    status, payload = 409, {"error": "handoff already claimed"}
            else:
                handoff["claimed"] = True
                handoff["claimed_by"] = claimer
                handoff["claimed_at"] = time.time()
                status, payload = 200, dict(handoff)
        self._send_json(status, payload)

    def _post_driver_invoke(self) -> None:
        body, error = self._read_json()
        if error:
            self._send_json(400, {"error": error})
            return
        path = body.get("path")
        invoke_body = body.get("body")
        driver_id = _driver_id_from(body.get("driver_id") or body.get("claimer"))
        if driver_id is None:
            self._send_json(400, {"error": "driver_id required"})
            return
        if not isinstance(path, str) or not _driver_invoke_path_allowed(path, driver_id):
            self._send_json(400, {"error": "path not allowed for driver invoke"})
            return
        if not isinstance(invoke_body, dict):
            self._send_json(400, {"error": "body must be an object"})
            return
        status, result_body = _bridge_invoke(path, invoke_body)
        self._send_json(status, {"status": status, "body": result_body})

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


def main() -> int:
    global EMBEDDER, MODEL_NAME
    parser = argparse.ArgumentParser(description="FastEmbed embedding standby (cold, staging).")
    parser.add_argument("--host", default="127.0.0.1", help="bind host (staging: loopback only)")
    parser.add_argument("--port", type=int, default=18080, help="bind port")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="fastembed model name")
    parser.add_argument("--bridge-only", action="store_true", help="serve only /bridge/v1 (skip model load)")
    args = parser.parse_args()

    if args.bridge_only:
        print(f"ready http://{args.host}:{args.port} bridge-only path={BRIDGE_PATH}", flush=True)
    else:
        MODEL_NAME = args.model
        print(f"loading model {MODEL_NAME} (first start downloads it)...", flush=True)
        EMBEDDER = load_model(MODEL_NAME)
        print(f"ready http://{args.host}:{args.port} model={MODEL_NAME} dim={DIM}", flush=True)

    with ThreadingHTTPServer((args.host, args.port), StandbyHandler) as server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
