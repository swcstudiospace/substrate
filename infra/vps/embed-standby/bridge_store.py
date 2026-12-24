"""A minimal JetStream client over the standard library, and the durable dispatch queue built on it.

The bridge is stdlib-only, so this speaks the NATS client protocol itself: one TCP connection per request, to a
loopback broker only. Dispatch records live in their own stream holding one message per dispatch
(``max_msgs_per_subject=1``): each new state replaces the last, so a prompt stays on the broker only until Muse accepts
the dispatch (or a kanbanos driver claims it). The stream is created when absent and never altered.
"""
import base64
import hashlib
import json
import socket
import uuid
from urllib.parse import unquote, urlsplit

STREAM = "SESSION_DISPATCH"
SUBJECT_PREFIX = "session.dispatch."
MAX_AGE_S = 24 * 3600
MAX_BYTES = 64 * 1024 * 1024
_NO_MESSAGE = 10037
_NO_STREAM = 10059


class NatsError(Exception):
    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code


def parse_url(url: str) -> tuple[str, int, dict]:
    """Host, port and credential of ``nats://[token@|user:pass@]host:port``; the host must be loopback."""
    parts = urlsplit(url.strip())
    host = parts.hostname or ""
    if parts.scheme != "nats" or not (host == "localhost" or host == "::1" or host.startswith("127.")):
        raise ValueError("the NATS URL must be nats:// with a loopback host")
    auth: dict = {}
    if parts.username and parts.password is None:
        auth = {"auth_token": unquote(parts.username)}
    elif parts.username:
        auth = {"user": unquote(parts.username), "pass": unquote(parts.password or "")}
    return host, parts.port or 4222, auth


class NatsClient:
    def __init__(self, url: str, timeout_s: float = 2.0) -> None:
        self._host, self._port, self._auth = parse_url(url)
        self._timeout = timeout_s

    def request(self, subject: str, payload: bytes) -> bytes:
        """Publish with a reply inbox and return the first reply."""
        inbox = f"_INBOX.{uuid.uuid4().hex}"
        connect = {"verbose": False, "pedantic": False, "lang": "python-stdlib", "version": "1",
                   "protocol": 1, "name": "session-provider", **self._auth}
        with socket.create_connection((self._host, self._port), self._timeout) as sock:
            sock.settimeout(self._timeout)
            reader = sock.makefile("rb")
            if not reader.readline().startswith(b"INFO "):
                raise NatsError("not a NATS server")
            sock.sendall(
                b"CONNECT " + json.dumps(connect).encode() + b"\r\n"
                + f"SUB {inbox} 1\r\nPUB {subject} {inbox} {len(payload)}\r\n".encode()
                + payload + b"\r\n"
            )
            while True:
                line = reader.readline()
                if not line:
                    raise NatsError("the broker closed the connection")
                if line.startswith(b"MSG "):
                    size = int(line.split()[-1])
                    data = reader.read(size + 2)
                    if len(data) != size + 2:
                        raise NatsError("short read from the broker")
                    return data[:-2]
                if line.startswith(b"-ERR"):
                    raise NatsError(line.decode(errors="replace").strip())
                if line.startswith(b"PING"):
                    sock.sendall(b"PONG\r\n")


def subject_for(key: str) -> str:
    """The subject of one dispatch; the caller's idempotency key is hashed into a single safe token."""
    return SUBJECT_PREFIX + hashlib.sha256(key.encode("utf-8", "surrogatepass")).hexdigest()


class DispatchStore:
    """One current record per idempotency key."""

    def __init__(self, client: NatsClient) -> None:
        self._client = client
        self._ensured = False

    def _api(self, operation: str, body: dict | None) -> dict:
        reply = json.loads(self._client.request(f"$JS.API.{operation}", b"" if body is None else json.dumps(body).encode()))
        error = reply.get("error")
        if error:
            raise NatsError(str(error.get("description", "JetStream error")), error.get("err_code"))
        return reply

    def ensure_stream(self) -> None:
        if self._ensured:
            return
        try:
            self._api(f"STREAM.INFO.{STREAM}", None)
        except NatsError as error:
            if error.code != _NO_STREAM:
                raise
            self._api(f"STREAM.CREATE.{STREAM}", {
                "name": STREAM, "subjects": [SUBJECT_PREFIX + ">"], "retention": "limits", "storage": "file",
                "max_msgs_per_subject": 1, "discard": "old", "max_age": MAX_AGE_S * 10**9,
                "max_bytes": MAX_BYTES, "num_replicas": 1,
            })
        self._ensured = True

    def put(self, key: str, record: dict) -> None:
        self.ensure_stream()
        reply = json.loads(self._client.request(subject_for(key), json.dumps(record).encode()))
        if reply.get("stream") != STREAM:
            raise NatsError("the dispatch record was not stored")

    def drop(self, key: str) -> None:
        self.ensure_stream()
        self._api(f"STREAM.PURGE.{STREAM}", {"filter": subject_for(key)})

    def load(self) -> list[dict]:
        """Every current record, oldest first."""
        self.ensure_stream()
        records: list[dict] = []
        seq = 1
        while True:
            try:
                message = self._api(f"STREAM.MSG.GET.{STREAM}", {"seq": seq, "next_by_subj": SUBJECT_PREFIX + ">"})["message"]
            except NatsError as error:
                if error.code == _NO_MESSAGE:
                    return records
                raise
            seq = message["seq"] + 1
            try:
                record = json.loads(base64.b64decode(message.get("data", "")))
            except ValueError:
                continue
            if isinstance(record, dict) and record.get("v") == 1:
                records.append(record)
