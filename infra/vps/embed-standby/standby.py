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
    path = os.environ.get("BEARER_TOKEN_FILE", "")
    if path:
        try:
            with open(path, encoding="utf-8") as fh:
                return fh.read().strip()
        except OSError:
            return ""
    return os.environ.get("BEARER_TOKEN", "").strip()

BEARER_TOKEN = _load_bearer_token()

# Muse bridge endpoint (Option A): the /bridge/v1 WebSocket upgrade carries
# NO credential by design; the pairing token is validated in the first text
# frame (link.hello, token in its "auth" field) against the same loaded
# token above. See specs/muse-bridge.md "Live hello-world".
BRIDGE_PATH = "/bridge/v1"
BRIDGE_SUBPROTOCOL = "kanbanos-bridge.v1"

# Live greeted bridge socket + pending dispatch replies (see _bridge_dispatch).
_BRIDGE_STATE_LOCK = threading.Lock()
_BRIDGE_LIVE: dict = {"wfile": None, "send_lock": None, "sock": None, "generation": 0}
_BRIDGE_PENDING: dict = {}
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

# Grace join after a timed-out write (see _send_frame_with_timeout_worker).
# Callers with an overall deadline must reserve this inside the deadline,
# not spend it past the loop check.
_SEND_GRACE_S = 0.25
# Extra margin a caller with an overall deadline reserves beyond the
# grace join, for lock-poll scheduling overshoot and the
# shutdown/poison overhead that runs after the grace join inside
# _try_send_frame (see _try_send_close_frame).
_CLOSE_OVERSHOOT_MARGIN_S = 0.05


def _is_lock_poisoned(send_lock) -> bool:
    with _BRIDGE_STATE_LOCK:
        return send_lock in _BRIDGE_POISONED_LOCKS


def _discard_poisoned_lock(send_lock) -> None:
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_POISONED_LOCKS.discard(send_lock)

# A dispatch.result reply is echoed back to the dispatch caller, so it is
# validated and bounded here rather than passed through verbatim: only the
# reply fields the bridge is expected to send, with bounded text.
BRIDGE_REPLY_MAX_BYTES = 65536
BRIDGE_PROMPT_MAX_BYTES = BRIDGE_REPLY_MAX_BYTES
# Required reply keys. Extra keys are tolerated (a bridge adding a
# metadata field must not fail every dispatch closed) but never echoed:
# the stored reply is stripped to exactly these keys, so an extra field
# (e.g. error/status) can never dictate the dispatch caller's response.
_BRIDGE_REPLY_KEYS = {"type", "id", "text", "ok"}
# Allowance for the required keys' JSON syntax in a reply whose text is
# exactly BRIDGE_REPLY_MAX_BYTES, and the bound on the serialized extra
# (non-required) fields. json.dumps escapes text characters such as
# newline/quote/backslash to two bytes, so that escape expansion of the
# *text* field is excluded from the whole-reply bound in
# _bridge_reply_valid (the text field itself is already bounded in
# UTF-8 bytes there), while extras count at their fully serialized size.
_BRIDGE_REPLY_OVERHEAD_BYTES = 512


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


# Unicode bidi controls: invisible direction overrides/embeddings can make
# reply prose render differently from its bytes. Rejected in reply text.
_BRIDGE_BIDI_CONTROLS = frozenset(
    {0x061C, 0x200E, 0x200F, 0xFEFF} | set(range(0x202A, 0x2030)) | set(range(0x2066, 0x206A))
)


def _utf8_len(text: str):
    """UTF-8 byte length, or None for unencodable text (lone surrogates).

    JSON turns "\\ud800" into a lone-surrogate str whose .encode() raises
    UnicodeEncodeError; callers must fail closed, never propagate it.
    """
    try:
        return len(text.encode("utf-8"))
    except UnicodeEncodeError:
        return None


def _bridge_text_has_disallowed_controls(text: str) -> bool:
    # C0/C1 controls (except whitespace that may appear in prose), DEL, and
    # bidi controls: such text is not plain text in a reply.
    return any(
        (ord(c) < 0x20 and c not in "\t\n\r") or 0x7F <= ord(c) <= 0x9F or ord(c) in _BRIDGE_BIDI_CONTROLS
        for c in text
    )


def _bridge_prompt_has_disallowed_controls(text: str) -> bool:
    # Prompts are caller-authored input, not rendered output: only C0
    # controls (except prose whitespace) and DEL are rejected. C1 (e.g.
    # U+0085 NEL), bidi marks, and zero-width characters occur in
    # legitimate international text and must not be refused.
    return any((ord(c) < 0x20 and c not in "\t\n\r") or ord(c) == 0x7F for c in text)


def _bridge_reply_valid(msg) -> bool:
    """Fail closed on dispatch.result shapes outside the expected reply.

    Rejects a missing required key (incl. ok), a missing/non-string id or
    text, and oversize text. Extra keys are tolerated for forward
    compatibility but stripped before the reply is stored/echoed (see
    _BRIDGE_REPLY_KEYS), so they cannot dictate the caller's response.
    """
    if not isinstance(msg, dict) or not _BRIDGE_REPLY_KEYS.issubset(msg):
        return False
    if msg.get("type") != "link.dispatch.result":
        return False
    dispatch_id = msg.get("id")
    if not isinstance(dispatch_id, str) or not dispatch_id:
        return False
    # The 64 bound is in UTF-8 bytes, not characters: multi-byte ids
    # must not exceed it by counting code points.
    dispatch_id_len = _utf8_len(dispatch_id)
    if dispatch_id_len is None or dispatch_id_len > 64:
        return False
    # Ids are plain identifiers (uuid4 hex), not prose: ASCII only, so
    # reject every C0 control incl. \t\n\r, which
    # _bridge_text_has_disallowed_controls tolerates in reply text, plus
    # DEL/C1, bidi, and (via the byte length above) surrogates.
    if not dispatch_id.isascii() or any(
        ord(c) < 0x20 or 0x7F <= ord(c) <= 0x9F or ord(c) in _BRIDGE_BIDI_CONTROLS
        for c in dispatch_id
    ):
        return False
    text = msg.get("text")
    # Empty/whitespace-only text is a failed/empty bridge response, not a
    # successful dispatch: reject it (incl. ok:true replies carrying no
    # meaningful content) so the caller gets 502 instead of a 200.
    if not isinstance(text, str) or not text.strip():
        return False
    text_utf8_len = _utf8_len(text)
    if text_utf8_len is None or text_utf8_len > BRIDGE_REPLY_MAX_BYTES:
        return False
    if _bridge_text_has_disallowed_controls(text):
        return False
    # ok must be present and boolean: a reply omitting ok is not a
    # well-formed success/failure signal, whatever text it carries.
    if not isinstance(msg.get("ok"), bool):
        return False
    # Bound the whole serialized reply, extras included: the frame cap
    # alone would let a bridge park a near-1MB extra field in memory
    # before stripping, bypassing BRIDGE_REPLY_MAX_BYTES. ensure_ascii
    # is off so multi-byte text is counted in UTF-8 bytes; lone
    # surrogates anywhere (incl. extras) fail the encode and reject.
    try:
        encoded_len = len(
            json.dumps(msg, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        extras_len = len(
            json.dumps(
                {k: v for k, v in msg.items() if k not in _BRIDGE_REPLY_KEYS},
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")
        )
        text_escaped_len = len(
            json.dumps(text, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
    except (UnicodeEncodeError, ValueError, TypeError, RecursionError):
        return False
    # Escape expansion of the text field (each escapable char serialized
    # as two bytes) must not count against the bound: the text is already
    # capped at BRIDGE_REPLY_MAX_BYTES UTF-8 bytes above, so a reply whose
    # text is exactly at that cap passes however many escapable chars it
    # contains. Extras get no such allowance (their serialized size is
    # bounded separately), so escapable chars in an extra field cannot
    # inflate the bound and smuggle an oversize extra through.
    escape_expansion = max(0, text_escaped_len - text_utf8_len - 2)
    if extras_len > _BRIDGE_REPLY_OVERHEAD_BYTES:
        return False
    # The id is not part of the overhead allowance: subtract its length
    # so a max-length id cannot stack on top of text at the cap plus a
    # max-size extra (the extras bound above must hold conjunctively).
    return encoded_len - escape_expansion <= (
        BRIDGE_REPLY_MAX_BYTES + _BRIDGE_REPLY_OVERHEAD_BYTES - dispatch_id_len
    )


def _bridge_reply_stripped(msg):
    """The reply stored/echoed to the caller, or None if invalid.

    Built field-by-field from the validated values only — never by
    filtering through _BRIDGE_REPLY_KEYS — so a future key added to
    that set cannot be echoed without having been validated, and the
    result is re-validated before it is stored.
    """
    if not _bridge_reply_valid(msg):
        return None
    stripped = {"type": msg["type"], "id": msg["id"], "text": msg["text"], "ok": msg["ok"]}
    return stripped if _bridge_reply_valid(stripped) else None


def _send_frame_with_timeout_worker(wfile, opcode: int, payload: bytes, sock=None, timeout_s=None):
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
    if done.wait(_bridge_send_timeout_s() if timeout_s is None else timeout_s):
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
    worker.join(timeout=_SEND_GRACE_S)
    return False, worker


def _send_frame_with_timeout(wfile, opcode: int, payload: bytes, sock=None, timeout_s=None) -> bool:
    """Run _ws_send_frame bounded by _bridge_send_timeout_s().

    The write runs on a daemon worker waited on with that timeout, so the
    write itself (not just lock acquisition) is bounded: a stuck/full
    socket buffer cannot hold send_lock indefinitely. The shared socket
    timeout is never mutated — shortening it for a write would let the
    reader's next recv inherit the short timeout and spuriously
    disconnect. On timeout the socket is shut down and the worker is
    given a short grace join (inside _send_frame_with_timeout_worker)
    to observe that shutdown. Past that grace False is returned
    anyway: if the writer is permanently stuck (fake/local writer,
    full pipe, shutdown did not unblock it) the caller must not hang,
    and must treat wfile/the connection as dead — never reuse wfile
    for a later frame, which could interleave with the abandoned
    writer. This wrapper has no production caller that reuses wfile
    after False: send_lock holders use
    _send_frame_with_timeout_worker via _try_send_frame and transfer
    lock release to a daemon instead. OSError from the write
    propagates to the caller.

    The sock is only shut down (in the worker), never closed here:
    closing it under a still-running abandoned writer (or its buffered
    wfile) releases the fd while that writer may flush into a reused
    fd of a later connection. Shutdown keeps the fd allocated so the
    abandoned writer fails/discards instead of interleaving elsewhere;
    the handler that owns the connection closes it once the writer is
    joined. Poisoned-lock state (production path) likewise prevents
    any reuse of this wfile/lock.
    """
    sent, _worker = _send_frame_with_timeout_worker(wfile, opcode, payload, sock, timeout_s)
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
        for pending_id, pending_slot in list(_BRIDGE_PENDING.items()):
            if pending_slot.get("wfile") is wfile:
                del _BRIDGE_PENDING[pending_id]
                if pending_slot.get("reply") is None and not pending_slot.get("invalid"):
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


def _try_send_frame(wfile, send_lock, opcode: int, payload: bytes, sock=None, timeout_s=None) -> bool:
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
    effective_timeout = _bridge_send_timeout_s() if timeout_s is None else max(0.0, timeout_s)
    deadline = time.monotonic() + effective_timeout
    # An explicit timeout_s is an overall attempt budget (the close
    # helper passes one): split it evenly between lock acquisition and
    # the write itself, so polling for a contended lock cannot spend
    # essentially all of it and leave the write near-zero time once the
    # lock finally frees. The caller may retry with its remaining
    # budget. Without an explicit timeout the write gets whatever
    # remains of the (default) deadline, as before.
    lock_deadline = deadline - effective_timeout / 2 if timeout_s is not None else deadline
    # Back off the poison re-check (which takes _BRIDGE_STATE_LOCK) instead
    # of polling it every 50ms: under a stuck writer, many waiters spinning
    # on the global lock could starve reader/disconnect cleanup needing it.
    # Poison still fails a waiter promptly (<=0.5s), bounded by deadline.
    poll_s = 0.05
    while True:
        if _is_lock_poisoned(send_lock):
            return False
        remaining = lock_deadline - time.monotonic()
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
        # The write gets only what is left of the deadline after lock
        # acquisition (incl. poll overshoot), not a fresh full timeout.
        worker_timeout = deadline - time.monotonic()
        if worker_timeout <= 0:
            return False
        try:
            sent, worker = _send_frame_with_timeout_worker(wfile, opcode, payload, sock, worker_timeout)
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


def _try_send_close_frame(wfile, send_lock, payload: bytes, sock=None) -> bool:
    """Best-effort close frame (echo or 1008), retrying transient failures.

    All attempts share one overall budget of _bridge_send_timeout_s().
    The reserve held back from every attempt is the worker's
    _SEND_GRACE_S grace join plus _CLOSE_OVERSHOOT_MARGIN_S for
    lock-poll scheduling overshoot and the shutdown/poison overhead
    that runs after the grace join inside _try_send_frame, so a timed
    out attempt (timeout wait + grace join + that overhead) cannot
    exceed the budget, and retries cannot multiply the waits into
    ~3x the send timeout and stall disconnect cleanup. Each attempt
    receives an equal share of the reservable budget remaining across
    the attempts left, not all of it: an early attempt that spends its
    slice polling for a contended lock (inside _try_send_frame the
    explicit timeout is split evenly between lock acquisition and the
    write, so the write keeps meaningful time when the lock frees)
    leaves a usable slice for a retry once the lock frees, instead of
    the first attempt consuming the whole budget-minus-grace and
    leaving < grace for any retry, dropping the close under normal
    contention. A remaining budget no larger than the reserve (e.g.
    BRIDGE_SEND_TIMEOUT_S at its 0.1s floor) still gets one guaranteed
    attempt with the full remaining budget, so a fast local close is
    not silently dropped; no retry follows it. Poison landing during an attempt is observed by
    _try_send_frame's poison poll (<=0.5s, inside its lock deadline);
    the between-attempts check stops further retries at once when
    poisoned (the connection is dead, a retry cannot succeed).
    OSError is swallowed after the attempts/budget: close delivery is
    best-effort and the disconnecting handler proceeds.
    """
    deadline = time.monotonic() + _bridge_send_timeout_s()
    reserve = _SEND_GRACE_S + _CLOSE_OVERSHOOT_MARGIN_S
    for attempt in range(3):
        if _is_lock_poisoned(send_lock):
            return False
        attempt_timeout = (deadline - time.monotonic() - reserve) / (3 - attempt)
        if attempt_timeout <= 0:
            if attempt > 0:
                return False
            # Budget <= reserve: guarantee one attempt with the full
            # remaining budget instead of dropping the close outright.
            attempt_timeout = deadline - time.monotonic()
            if attempt_timeout <= 0:
                return False
        try:
            if _try_send_frame(wfile, send_lock, 0x8, payload, sock, timeout_s=attempt_timeout):
                return True
        except OSError:
            pass
        if _is_lock_poisoned(send_lock):
            return False
    return False


def _bridge_dispatch(prompt: str) -> tuple[int, dict]:
    """Send link.dispatch to the greeted Muse bridge and wait for its reply.

    Clean-path prompt injection (loopback listener): the reply is a
    link.dispatch.result frame carrying the same (unguessable) id, received
    on the very connection the dispatch was sent to; anything else stays
    link.received. The bridge connection itself was authenticated at hello,
    so type + id + originating connection authenticate the reply.
    Returns (http_status, payload) for the POST /bridge/dispatch route.
    """
    if not isinstance(prompt, str) or not prompt.strip():
        return 400, {"error": "prompt required"}
    prompt_len = _utf8_len(prompt)
    if prompt_len is None:
        return 400, {"error": "prompt invalid"}
    if prompt_len > BRIDGE_PROMPT_MAX_BYTES:
        return 400, {"error": "prompt too large"}
    if _bridge_prompt_has_disallowed_controls(prompt):
        return 400, {"error": "prompt invalid"}
    with _BRIDGE_STATE_LOCK:
        wfile = _BRIDGE_LIVE.get("wfile")
        send_lock = _BRIDGE_LIVE.get("send_lock")
        sock = _BRIDGE_LIVE.get("sock")
        generation = _BRIDGE_LIVE.get("generation", 0)
        if wfile is None or send_lock is None:
            return 503, {"error": "no live bridge"}
        dispatch_id = uuid.uuid4().hex
        slot = {
            "event": threading.Event(),
            "reply": None,
            "failed": False,
            "invalid": False,
            "wfile": wfile,
            "generation": generation,
        }
        _BRIDGE_PENDING[dispatch_id] = slot
    try:
        # ensure_ascii (default) escapes any surrogate as \udXXX ASCII, so
        # this cannot raise once validation above passed; guard anyway so
        # no prompt encoding error can escape uncaught past the slot above.
        frame = json.dumps({"type": "link.dispatch", "id": dispatch_id, "prompt": prompt}).encode("utf-8")
    except (UnicodeEncodeError, ValueError):
        with _BRIDGE_STATE_LOCK:
            _BRIDGE_PENDING.pop(dispatch_id, None)
            slot["failed"] = True
            slot["event"].set()
        return 400, {"error": "prompt invalid"}

    def _fail_pending_locked() -> None:
        # Caller holds _BRIDGE_STATE_LOCK. Never mark a slot failed when a
        # reply was already stored; clear the live registration only if it
        # is still this connection/generation (never a newer hello's).
        _BRIDGE_PENDING.pop(dispatch_id, None)
        if slot.get("reply") is None and not slot.get("invalid"):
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

    # Identity/generation check is brief and under the state lock; the send
    # itself runs outside it, so a stuck writer cannot stall registration,
    # reply correlation, or disconnect cleanup behind the send timeouts.
    with _BRIDGE_STATE_LOCK:
        if (
            _BRIDGE_LIVE.get("wfile") is not wfile
            or _BRIDGE_LIVE.get("generation", 0) != generation
        ):
            _fail_pending_locked()
            return 503, {"error": "no live bridge"}
    try:
        sent = _try_send_frame(wfile, send_lock, 0x1, frame, sock)
    except OSError:
        with _BRIDGE_STATE_LOCK:
            _fail_pending_locked()
        return 503, {"error": "bridge write failed"}
    if not sent:  # send_lock held by a stuck writer: fail fast, never hang
        with _BRIDGE_STATE_LOCK:
            _fail_pending_locked()
        return 503, {"error": "bridge write failed"}
    slot["event"].wait(_bridge_dispatch_timeout_s())
    with _BRIDGE_STATE_LOCK:
        _BRIDGE_PENDING.pop(dispatch_id, None)
        reply = slot["reply"]
        failed = slot["failed"]
        invalid = slot["invalid"]
        # Poison may have landed after this slot was popped from
        # _BRIDGE_PENDING (so its pending sweep no longer sees it);
        # re-check under the same lock that guards the poison set.
        if reply is None and not invalid and send_lock in _BRIDGE_POISONED_LOCKS:
            failed = True
    if reply is not None:
        if reply.get("ok") is False:
            return 502, {"ok": False, "error": "bridge dispatch failed", "id": dispatch_id, "reply": reply}
        # Defense in depth (validation already rejects these): never
        # surface an empty/whitespace-only reply as a successful dispatch.
        reply_text = reply.get("text")
        if not isinstance(reply_text, str) or not reply_text.strip():
            return 502, {"error": "invalid bridge reply"}
        return 200, {"ok": True, "id": dispatch_id, "reply": reply}
    if invalid:
        return 502, {"error": "invalid bridge reply"}
    if failed:
        return 503, {"error": "no live bridge"}
    return 504, {"error": "dispatch timeout"}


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
        # ensure_ascii escapes lone surrogates as \udXXX ASCII, so encoding
        # cannot fail on prompt/reply-derived text; fall back to a plain
        # ASCII error body rather than ever raising UnicodeEncodeError here.
        try:
            body = json.dumps(payload, ensure_ascii=True).encode("utf-8")
        except (UnicodeEncodeError, ValueError):
            body = b'{"error": "invalid response"}'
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
        try:
            self.connection.settimeout(30)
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
                    # Best-effort echo via the bounded-retry close helper:
                    # a transient failure must not drop the echo outright.
                    _try_send_close_frame(self.wfile, send_lock, payload[:2], self.connection)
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
                        # Bounded-retry close helper (see close echo): a
                        # single transient failure must not drop the 1008.
                        _try_send_close_frame(
                            self.wfile,
                            send_lock,
                            struct.pack("!H", 1008) + b"unauthorized",
                            self.connection,
                        )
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
                    ack_discard_poison = False
                    # Prune in the ack finally ONLY poison this ack laid
                    # once its own worker is finished (mirrors
                    # _try_send_frame): a still-running ack worker keeps
                    # the lock and its release daemon prunes instead, and
                    # the disconnect finally (every return/raise from
                    # this handler runs it) is the backstop. Pruning
                    # poison laid by another sender would resurrect it.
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
                            # the outer finally cleanup is idempotent. The
                            # worker finished synchronously (its error was
                            # propagated after done), so the ack finally may
                            # prune the poison this ack laid.
                            try:
                                _poison_bridge_connection(self.wfile, send_lock, self.connection)
                                ack_discard_poison = True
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
                # Correlate only a well-typed dispatch.result for a pending id
                # on this connection; pop+store+signal under the state lock so
                # the timeout path sees the reply atomically. A result on any
                # other connection, or an invalid/oversize result on this one,
                # never satisfies the dispatch as a reply. Other frames keep
                # prior behavior (link.received) and never satisfy a dispatch.
                consumed = False
                if (
                    isinstance(msg, dict)
                    and msg.get("type") == "link.dispatch.result"
                    and isinstance(msg.get("id"), str)
                ):
                    with _BRIDGE_STATE_LOCK:
                        candidate = _BRIDGE_PENDING.get(msg["id"])
                        if candidate is not None and candidate.get("wfile") is self.wfile:
                            _BRIDGE_PENDING.pop(msg["id"], None)
                            # Single size bound: _bridge_reply_valid caps the
                            # text field; the raw frame legitimately exceeds
                            # BRIDGE_REPLY_MAX_BYTES by its JSON overhead.
                            stripped = _bridge_reply_stripped(msg)
                            if stripped is not None:
                                # Only the explicitly validated reply
                                # fields are ever stored/echoed.
                                candidate["reply"] = stripped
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
                for pending_id, pending_slot in list(_BRIDGE_PENDING.items()):
                    if pending_slot.get("wfile") is self.wfile:
                        del _BRIDGE_PENDING[pending_id]
                        if pending_slot.get("reply") is None and not pending_slot.get("invalid"):
                            pending_slot["failed"] = True
                        pending_slot["event"].set()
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
        if self.path == "/health":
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
        # Single validation site: _bridge_dispatch re-checks type,
        # emptiness, UTF-8 encodability (surrogates from JSON escapes or
        # surrogateescape decoding), size, and disallowed controls, so
        # direct callers and this route cannot diverge.
        prompt = body.get("prompt") if isinstance(body, dict) else None
        status, payload = _bridge_dispatch(prompt)
        self._send_json(status, payload)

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
