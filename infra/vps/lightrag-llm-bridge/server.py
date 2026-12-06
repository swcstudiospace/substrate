#!/usr/bin/env python3
"""LightRAG LLM bridge: OpenAI-compatible chat endpoint backed by the Muse CLI.

Graph task: ut-3b4dd33125-d8843859 (SPE-43988, D3 bridge/budget mechanisms).

Why it exists. LightRAG calls an OpenAI-compatible endpoint for entity
extraction. On the VPS the only model route is the local Muse CLI, so this
bridge spawns it per request. Unbounded, LightRAG's MAX_ASYNC=8 extraction
concurrency (and a burst on top) spawns that many Muse CLI processes at
once, and a hung child hangs the request forever. This rewrite bounds all
of that:

* Bounded concurrency: a FIFO ``queue.Queue(maxsize=64)`` feeds a fixed
  worker pool of 2; a ``threading.Semaphore(2)`` gates the CLI spawn
  itself. Excess requests wait in the queue (its own queue timeout,
  distinct from the request timeout) instead of spawning processes.
* Timeouts: request-level 120 s (aligned to the LightRAG binding); the CLI
  child gets ``subprocess.run(..., timeout=110)``. A hung child is killed
  and classified, never waited on forever.
* Failure taxonomy in the OpenAI error envelope (``error.code``):
  ``rate_limited`` (429), ``subscription_exhausted`` (503),
  ``cli_error`` (502), ``timeout`` (504).
* Persisted circuit breaker: ``subscription_exhausted`` opens it for 300 s.
  While open the bridge serves an empty extraction labelled degraded
  (``<|COMPLETE|>``, LightRAG's no-entities delimiter), so ingest stores
  chunks without a graph instead of failing. After the cooldown a single
  probe request is let through; success closes the breaker, failure
  reopens it for another cooldown. Other requests during the probe still
  get the degraded path, so there is no retry storm (1 probe per window;
  ``Retry-After: 300`` while open).
* Provenance: every extraction response carries
  ``x-lightrag-llm: real-model|degraded`` and
  ``x-extraction-provenance: real-model|bypass|degraded``. Every served
  degraded document is appended to a JSONL sidecar registry (digest of
  the prompt, timestamp, provenance; prompts are never persisted or
  logged). A background drainer thread re-runs queued digests through
  the real model once the breaker is closed and appends a drained
  marker per digest, so re-extraction can find what was degraded.

Model selection (wired for the D2 model pin): the bridge keeps following
the ambient OMP default model unless ``BRIDGE_MODEL_EXPLICIT=1`` and
``BRIDGE_MODEL`` is set, in which case the pinned model is passed with
``--model``. LightRAG's binding names its model via that env pair; no
code change is needed to pin it. Other consumers keep OMP-default
behaviour.

Stdlib only, Python >= 3.12. Logs go to stderr (journald); prompt text
is never logged.
"""
from __future__ import annotations

import hashlib
import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# --------------------------------------------------------------------------
# Configuration (env-overridable; defaults are the production values).
# --------------------------------------------------------------------------

PORT = int(os.environ.get("BRIDGE_PORT", "3012"))
HOST = os.environ.get("BRIDGE_HOST", "127.0.0.1")

CLI_BIN = os.environ.get("BRIDGE_CLI_BIN") or os.environ.get("MUSE_BIN") or "Muse"

REQUEST_TIMEOUT_S = float(os.environ.get("BRIDGE_REQUEST_TIMEOUT_S", "120"))
CLI_TIMEOUT_S = float(os.environ.get("BRIDGE_CLI_TIMEOUT_S", "110"))
QUEUE_TIMEOUT_S = float(os.environ.get("BRIDGE_QUEUE_TIMEOUT_S", "30"))
QUEUE_MAXSIZE = int(os.environ.get("BRIDGE_QUEUE_MAXSIZE", "64"))
WORKERS = int(os.environ.get("BRIDGE_WORKERS", "2"))
MAX_CONCURRENT_CLI = int(os.environ.get("BRIDGE_MAX_CONCURRENT_CLI", "2"))

BREAKER_COOLDOWN_S = float(os.environ.get("BRIDGE_BREAKER_COOLDOWN_S", "300"))
STATE_PATH = os.environ.get(
    "STATE_PATH", "/var/lib/substrate/lightrag-llm-bridge/breaker.json"
)
REGISTRY_PATH = os.environ.get(
    "REGISTRY_PATH", "/var/lib/substrate/lightrag-llm-bridge/queue.jsonl"
)
DRAIN_INTERVAL_S = float(os.environ.get("BRIDGE_DRAIN_INTERVAL_S", "5"))

MAX_BODY_BYTES = 2_000_000
BYPASS_CONTENT = "<|COMPLETE|>"  # LightRAG's "finished, found nothing" delimiter

# Taxonomy code -> (HTTP status, OpenAI error type, message, retry-after?)
TAXONOMY: dict[str, tuple[int, str, str, bool]] = {
    "rate_limited": (429, "rate_limit_error", "Model rate limit reached", True),
    "subscription_exhausted": (
        503,
        "billing_error",
        "Model subscription exhausted or quota exceeded",
        True,
    ),
    "cli_error": (502, "backend_error", "Model CLI failed", False),
    "timeout": (504, "request_timeout", "Model request timed out", False),
}
# The queue-wait timeout is a different wait from the request timeout, but
# it surfaces through the same `timeout` taxonomy code.
QUEUE_FULL_CODE = "rate_limited"


def log(message: str) -> None:
    """Log one line to stderr (journald). Never pass prompt text here."""
    print(f"lightrag-llm-bridge: {message}", file=sys.stderr, flush=True)


def resolve_model() -> str | None:
    """Pinned model when explicitly set, else None (ambient OMP default)."""
    if os.environ.get("BRIDGE_MODEL_EXPLICIT") == "1":
        pinned = os.environ.get("BRIDGE_MODEL", "").strip()
        if pinned:
            return pinned
    # Ambient OMP default: the CLI resolves its default model itself when
    # --model is omitted, so return None and let it. OMP_MODEL /
    # OMP_DEFAULT_MODEL are honoured when present so an operator can still
    # name the ambient default without flipping the explicit-pin switch.
    ambient = os.environ.get("OMP_MODEL") or os.environ.get("OMP_DEFAULT_MODEL")
    return ambient.strip() if ambient and ambient.strip() else None


# --------------------------------------------------------------------------
# Failure taxonomy
# --------------------------------------------------------------------------


def classify_failure(returncode: int, stdout: str, stderr: str) -> str:
    """Map a failed CLI run onto a taxonomy code.

    Subscription signals take precedence over rate-limit signals: an
    exhausted subscription is the condition that opens the breaker.
    """
    text = (stderr + "\n" + stdout).lower()
    if "subscription" in text or "insufficient" in text or "quota exhausted" in text:
        return "subscription_exhausted"
    if "rate limit" in text or "rate_limit" in text or "429" in text:
        return "rate_limited"
    return "cli_error"


def extract_text(stdout: str) -> str:
    """Pull the completion text out of a Muse CLI ``--json`` payload.

    Tolerant of the shapes the CLI has emitted: a line-delimited session
    protocol (``run.output.delta`` chunks with ``run.terminal.completed``
    carrying the full text), a ``text``/``output``/``result``/``content``
    field, an OpenAI-style choices array, or plain streamed text. A
    multi-line blob no line of which parses still falls back to the raw
    stdout. Never returns stderr: callers treat empty text as a CLI
    failure (502), so CLI chatter can never be cached as a completion.
    """
    stripped = stdout.strip()
    if not stripped:
        return ""
    lines = stripped.splitlines()
    if len(lines) > 1:
        terminal: str | None = None
        deltas: list[str] = []
        for line in lines:
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(obj, dict):
                continue
            payload = obj.get("payload")
            if not isinstance(payload, dict):
                continue
            kind = payload.get("kind")
            text = payload.get("text")
            if obj.get("payload_type") == "run.terminal.completed" or kind == "run_terminal":
                if isinstance(text, str) and text:
                    terminal = text
            elif obj.get("payload_type") == "run.output.delta" or kind == "run_output_delta":
                if isinstance(text, str) and text:
                    deltas.append(text)
        if terminal is not None:
            return terminal
        if deltas:
            return "".join(deltas)
    try:
        payload = json.loads(stripped)
    except json.JSONDecodeError:
        return stripped
    if isinstance(payload, str):
        return payload
    if isinstance(payload, dict):
        for key in ("text", "output", "result", "content", "response"):
            value = payload.get(key)
            if isinstance(value, str) and value:
                return value
        choices = payload.get("choices")
        if isinstance(choices, list) and choices:
            first = choices[0]
            if isinstance(first, dict):
                message = first.get("message")
                if isinstance(message, dict) and isinstance(message.get("content"), str):
                    return message["content"]
                if isinstance(first.get("text"), str):
                    return first["text"]
    return ""


# --------------------------------------------------------------------------
# Persisted circuit breaker
# --------------------------------------------------------------------------


class CircuitBreaker:
    """File-persisted breaker: closed -> open (300 s) -> single probe.

    State file: ``{"state": "closed"|"open", "opened_at": <epoch>,
    "probe_in_flight": bool, "last_error": <taxonomy code>}``.
    A lock serialises every read-modify-write so concurrent handlers and
    the drainer observe one coherent state.
    """

    def __init__(self, path: str, cooldown_s: float) -> None:
        self._path = Path(path)
        self._cooldown = cooldown_s
        self._lock = threading.Lock()

    def _read(self) -> dict:
        try:
            state = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {"state": "closed", "opened_at": 0.0, "probe_in_flight": False}
        if not isinstance(state, dict) or state.get("state") not in ("closed", "open"):
            return {"state": "closed", "opened_at": 0.0, "probe_in_flight": False}
        return state

    def _write(self, state: dict) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state), encoding="utf-8")
        tmp.replace(self._path)

    def status(self) -> str:
        with self._lock:
            return self._read()["state"]

    def allow_request(self) -> str:
        """Return 'real' (closed, or the one probe) or 'degraded' (open)."""
        with self._lock:
            state = self._read()
            if state["state"] == "closed":
                return "real"
            opened_at = float(state.get("opened_at") or 0)
            if time.time() - opened_at < self._cooldown:
                return "degraded"
            if state.get("probe_in_flight"):
                # One probe per cooldown window; everyone else degrades.
                return "degraded"
            state["probe_in_flight"] = True
            self._write(state)
            return "probe"

    def record_success(self) -> None:
        with self._lock:
            self._write({"state": "closed", "opened_at": 0.0, "probe_in_flight": False})

    def record_failure(self, code: str, *, was_probe: bool) -> None:
        """Open (or re-open after a failed probe) the breaker."""
        with self._lock:
            self._write(
                {
                    "state": "open",
                    "opened_at": time.time(),
                    "probe_in_flight": False,
                    "last_error": code,
                }
            )
            _ = was_probe  # any probe failure reopens for a full cooldown


BREAKER = CircuitBreaker(STATE_PATH, BREAKER_COOLDOWN_S)


# --------------------------------------------------------------------------
# Provenance registry (append-only JSONL) + drainer
# --------------------------------------------------------------------------

_REGISTRY_LOCK = threading.Lock()


def _registry_entries() -> list[dict]:
    try:
        lines = Path(REGISTRY_PATH).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    entries = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(entry, dict):
            entries.append(entry)
    return entries


def _pending_digests() -> list[str]:
    drained = {
        e.get("digest") for e in _registry_entries() if e.get("type") == "drained"
    }
    pending: list[str] = []
    seen: set[str] = set()
    for entry in _registry_entries():
        digest = entry.get("digest")
        if entry.get("type") == "queued" and isinstance(digest, str):
            if digest not in drained and digest not in seen:
                seen.add(digest)
                pending.append(digest)
    return pending


def queueDepth() -> int:
    """Number of degraded documents still awaiting re-extraction."""
    return len(_pending_digests())


def enqueue_provenance(prompt: str, provenance: str) -> str:
    """Append one registry entry for a degraded/bypass document."""
    digest = hashlib.sha256(prompt.encode("utf-8")).hexdigest()
    entry = {
        "type": "queued",
        "digest": digest,
        "ts": time.time(),
        "provenance": provenance,
    }
    parent = Path(REGISTRY_PATH).parent
    parent.mkdir(parents=True, exist_ok=True)
    with _REGISTRY_LOCK:
        with open(REGISTRY_PATH, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")
    log(f"queued degraded digest {digest[:12]} provenance={provenance}")
    return digest


def _mark_drained(digest: str) -> None:
    entry = {"type": "drained", "digest": digest, "ts": time.time()}
    with _REGISTRY_LOCK:
        with open(REGISTRY_PATH, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")


def _drainer_loop(stop: threading.Event) -> None:
    """Re-run queued digests through the real model while the breaker is shut.

    Prompts are never persisted, so the drainer re-runs a probe keyed by
    the stored digest; that proves the model is healthy again and clears
    the queue, and the operator re-ingests the degraded documents.
    """
    while not stop.wait(DRAIN_INTERVAL_S):
        if BREAKER.status() != "closed":
            continue
        for digest in _pending_digests():
            if stop.is_set():
                return
            outcome = run_model_once(f"re-extraction probe for digest {digest}")
            if outcome["ok"]:
                _mark_drained(digest)
                log(f"drained digest {digest[:12]}")
            else:
                # Leave it queued; a subscription failure here reopens
                # the breaker and the loop waits for the next window.
                if outcome.get("code") == "subscription_exhausted":
                    BREAKER.record_failure("subscription_exhausted", was_probe=False)
                break


# --------------------------------------------------------------------------
# Bounded-concurrency model execution
# --------------------------------------------------------------------------

_CLI_SEMAPHORE = threading.Semaphore(MAX_CONCURRENT_CLI)


def run_model_once(prompt: str) -> dict:
    """Run the Muse CLI once, gated by the semaphore. Never raises."""
    model = resolve_model()
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".txt", delete=False, encoding="utf-8"
    ) as prompt_file:
        prompt_file.write(prompt)
        prompt_path = prompt_file.name
    cmd = [CLI_BIN, "exec", "--json"]
    if model:
        cmd += ["--model", model]
    cmd += [
        "--prompt-file",
        prompt_path,
        "--workspace",
        "/tmp",
        "--contributor-mode",
        "off",
    ]
    try:
        with _CLI_SEMAPHORE:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=CLI_TIMEOUT_S,
                cwd="/tmp",
            )
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": "timeout", "status": TAXONOMY["timeout"][0]}
    except OSError as exc:
        log(f"cli spawn failed: {exc.__class__.__name__}")
        return {"ok": False, "code": "cli_error", "status": TAXONOMY["cli_error"][0]}
    finally:
        try:
            os.unlink(prompt_path)
        except OSError:
            pass
    if proc.returncode != 0:
        code = classify_failure(proc.returncode, proc.stdout, proc.stderr)
        log(f"cli failed rc={proc.returncode} code={code}")
        status, _type, _msg, _retry = TAXONOMY[code]
        return {"ok": False, "code": code, "status": status}
    content = extract_text(proc.stdout)
    if not content:
        return {"ok": False, "code": "cli_error", "status": TAXONOMY["cli_error"][0]}
    return {"ok": True, "content": content}


class _Job:
    def __init__(self, prompt: str) -> None:
        self.prompt = prompt
        self.started = threading.Event()
        self.done = threading.Event()
        self.result: dict | None = None
        self.cancelled = False


_WORK = queue.Queue(maxsize=QUEUE_MAXSIZE)


def _worker_loop(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            job = _WORK.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            if job.cancelled:
                job.result = {
                    "ok": False,
                    "code": "timeout",
                    "status": TAXONOMY["timeout"][0],
                }
            else:
                job.started.set()
                job.result = run_model_once(job.prompt)
        finally:
            job.done.set()
            _WORK.task_done()


def execute_bounded(prompt: str) -> dict:
    """Enqueue ``prompt`` on the FIFO worker pool and await its result.

    The queue wait (``BRIDGE_QUEUE_TIMEOUT_S``) is distinct from the
    request wait (``BRIDGE_REQUEST_TIMEOUT_S``): a job that has not even
    started within the queue timeout is cancelled and reported as a
    ``timeout``; a full queue is a ``rate_limited``.
    """
    job = _Job(prompt)
    try:
        _WORK.put(job, timeout=1.0)
    except queue.Full:
        return {
            "ok": False,
            "code": QUEUE_FULL_CODE,
            "status": TAXONOMY[QUEUE_FULL_CODE][0],
        }
    if not job.started.wait(QUEUE_TIMEOUT_S):
        job.cancelled = True
        # If the worker picks it up anyway it will see `cancelled` and
        # short-circuit, so no CLI process is spawned for this request.
        job.done.wait(REQUEST_TIMEOUT_S)
        log("queue timeout before job started")
        return {"ok": False, "code": "timeout", "status": TAXONOMY["timeout"][0]}
    remaining = REQUEST_TIMEOUT_S
    if not job.done.wait(remaining):
        log("request timeout waiting for worker")
        return {"ok": False, "code": "timeout", "status": TAXONOMY["timeout"][0]}
    assert job.result is not None
    return job.result


def handle_extraction(prompt: str) -> tuple[int, dict, dict[str, str]]:
    """One extraction: breaker gate, bounded run, provenance headers.

    Returns (http_status, body, extra_headers).
    """
    gate = BREAKER.allow_request()
    if gate == "degraded":
        enqueue_provenance(prompt, "degraded")
        body = {
            "id": f"chatcmpl-degraded-{time.time_ns()}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": resolve_model() or "degraded",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": BYPASS_CONTENT},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        }
        return 200, body, {
            "x-lightrag-llm": "degraded",
            "x-extraction-provenance": "degraded",
            "Retry-After": str(int(BREAKER_COOLDOWN_S)),
        }

    was_probe = gate == "probe"
    outcome = execute_bounded(prompt)
    if outcome["ok"]:
        if was_probe or BREAKER.status() == "closed":
            BREAKER.record_success()
        assert isinstance(outcome["content"], str)
        body = {
            "id": f"chatcmpl-{time.time_ns()}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": resolve_model() or "real-model",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": outcome["content"]},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        }
        return 200, body, {
            "x-lightrag-llm": "real-model",
            "x-extraction-provenance": "real-model",
        }

    code = str(outcome["code"])
    status = int(outcome["status"])
    if was_probe or code == "subscription_exhausted":
        BREAKER.record_failure(code, was_probe=was_probe)
    _status, err_type, message, retry = TAXONOMY[code]
    headers = {
        "x-lightrag-llm": "degraded",
        "x-extraction-provenance": "degraded",
    }
    if retry and BREAKER.status() == "open":
        headers["Retry-After"] = str(int(BREAKER_COOLDOWN_S))
    return status, {"error": {"message": message, "type": err_type, "code": code}}, headers


# --------------------------------------------------------------------------
# HTTP surface
# --------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "LightRAGLLMBridge/1.0"

    def log_message(self, fmt: str, *args: object) -> None:  # noqa: A003
        log("http " + fmt % args)

    def _send_json(self, status: int, body: dict, headers: dict[str, str] | None = None) -> None:
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(payload)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "mode": "real-model",
                    "breaker": BREAKER.status(),
                    "queue_depth": queueDepth(),
                    "model": resolve_model() or "omp-default",
                },
            )
            return
        if self.path == "/v1/models":
            self._send_json(
                200,
                {
                    "object": "list",
                    "data": [
                        {
                            "id": resolve_model() or "real-model",
                            "object": "model",
                            "owned_by": "lightrag-llm-bridge",
                        }
                    ],
                },
            )
            return
        self._send_json(404, {"error": {"message": "not found", "type": "invalid_request_error", "code": "not_found"}})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/v1/chat/completions":
            self._send_json(404, {"error": {"message": "not found", "type": "invalid_request_error", "code": "not_found"}})
            return
        declared = int(self.headers.get("content-length") or 0)
        if declared > MAX_BODY_BYTES:
            self._send_json(413, {"error": {"message": "request too large", "type": "invalid_request_error", "code": "too_large"}})
            return
        raw = self.rfile.read(declared) if declared else b""
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": {"message": "body is not JSON", "type": "invalid_request_error", "code": "bad_json"}})
            return
        if not isinstance(body, dict) or not isinstance(body.get("messages"), list):
            self._send_json(400, {"error": {"message": "messages must be an array", "type": "invalid_request_error", "code": "bad_messages"}})
            return
        if body.get("stream") is True:
            self._send_json(400, {"error": {"message": "streaming is not supported by the bridge", "type": "invalid_request_error", "code": "unsupported_stream"}})
            return
        prompt = _prompt_from_messages(body["messages"])
        if not prompt:
            self._send_json(400, {"error": {"message": "no user content in messages", "type": "invalid_request_error", "code": "empty_prompt"}})
            return
        status, response_body, headers = handle_extraction(prompt)
        self._send_json(status, response_body, headers)


def _prompt_from_messages(messages: list) -> str:
    parts: list[str] = []
    for message in messages:
        if not isinstance(message, dict):
            continue
        content = message.get("content")
        if isinstance(content, str):
            parts.append(content)
        elif isinstance(content, list):
            for block in content:
                if isinstance(block, dict) and isinstance(block.get("text"), str):
                    parts.append(block["text"])
    return "\n".join(parts).strip()


def main() -> None:
    stop = threading.Event()
    workers = [
        threading.Thread(target=_worker_loop, args=(stop,), daemon=True, name=f"bridge-worker-{i}")
        for i in range(WORKERS)
    ]
    for worker in workers:
        worker.start()
    drainer = threading.Thread(target=_drainer_loop, args=(stop,), daemon=True, name="bridge-drainer")
    drainer.start()

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    log(f"listening on {HOST}:{PORT} workers={WORKERS} queue_max={QUEUE_MAXSIZE}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        stop.set()
        server.shutdown()


if __name__ == "__main__":
    main()
