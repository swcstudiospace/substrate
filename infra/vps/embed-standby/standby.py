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
import json
import math
import socketserver
import sys
from http.server import BaseHTTPRequestHandler

DEFAULT_MODEL = "BAAI/bge-small-en-v1.5"
DIM = 384
MAX_TEXTS_PER_CALL = 4096

# Loaded once at startup. Stays a process-global on purpose: the whole point
# is one warm copy, no per-request model work.
EMBEDDER = None  # fastembed.TextEmbedding, set by load_model()
MODEL_NAME = DEFAULT_MODEL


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
    def do_GET(self) -> None:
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
        if self.path == "/v1/embeddings":
            self._post_openai()
        elif self.path == "/embed":
            self._post_native()
        else:
            self._send_json(404, {"error": "not found"})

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
    args = parser.parse_args()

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
