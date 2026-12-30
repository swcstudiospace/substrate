"""A minimal JetStream client over the standard library, and the durable dispatch queue built on it.

The bridge is stdlib-only, so this speaks the NATS client protocol itself: one TCP connection per request, to a
loopback broker only. Dispatch records live in their own stream holding one message per dispatch
(``max_msgs_per_subject=1``): each new state replaces the last. The stream is created when absent and never altered.

Every record is sealed with keys derived from the bridge token (an HMAC-SHA256 counter keystream, then an HMAC tag over
the subject and ciphertext). Whoever holds the broker token can neither read a queued prompt nor add a dispatch of
their own. A record that does not verify, that the broker stored long after it was sealed (a copy published again), or
that is older than the stream keeps records, is ignored.

The broker token can still put an earlier sealed state back, so what must not happen twice (a claimed handoff, a
finished or refused dispatch) is also noted in a local file the broker cannot reach, and that note wins over the stream.
"""
import base64
import calendar
import contextlib
import hashlib
import hmac
import ipaddress
import json
import os
import socket
import time
import uuid
from urllib.parse import unquote, urlsplit

STREAM = "SESSION_DISPATCH"
SUBJECT_PREFIX = "session.dispatch."
MAX_AGE_S = 24 * 3600
MAX_BYTES = 64 * 1024 * 1024
_NO_MESSAGE = 10037
_NO_STREAM = 10059
_LOAD_LIMIT = 10_000  # messages one restore examines
_LOAD_ATTEMPTS = 3
_STORE_SKEW_S = 60  # sealing to storing: one request, on one host's clock
_SEALED_V1 = b"\x01"  # then a 16-byte nonce, a 32-byte tag and the ciphertext


class NatsError(Exception):
    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code


def is_loopback(host: str) -> bool:
    """``localhost`` or a loopback address; a name that merely starts with ``127.`` is not one."""
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def parse_url(url: str) -> tuple[str, int, dict]:
    """Host, port and credential of ``nats://[token@|user:pass@]host:port``; the host must be loopback."""
    parts = urlsplit(url.strip())
    host = parts.hostname or ""
    if parts.scheme != "nats" or not is_loopback(host):
        raise ValueError("the NATS URL must be nats:// with a loopback host")
    auth: dict = {}
    if parts.username and parts.password is None:  # nats://token@host; user:pass@ is a password login
        auth = {"auth_token": unquote(parts.username)}
    elif parts.username:
        auth = {"user": unquote(parts.username), "pass": unquote(parts.password or "")}
    return host, parts.port or 4222, auth


class _Reader:
    """Lines and payloads off one socket, all of them within one deadline: a trickling peer cannot extend it.
    Both read on until whole, however the bytes are split."""

    def __init__(self, sock: socket.socket, timeout_s: float) -> None:
        self._sock = sock
        self._deadline = time.monotonic() + timeout_s
        self._buffer = bytearray()

    def _fill(self) -> None:
        remaining = self._deadline - time.monotonic()
        if remaining <= 0:
            raise NatsError("the broker took too long")
        self._sock.settimeout(remaining)
        chunk = self._sock.recv(65536)
        if not chunk:
            raise NatsError("the broker closed the connection")
        self._buffer += chunk

    def exact(self, size: int) -> bytes:
        while len(self._buffer) < size:
            self._fill()
        data = bytes(self._buffer[:size])
        del self._buffer[:size]
        return data

    def line(self) -> bytes:
        while (end := self._buffer.find(b"\n")) < 0:
            self._fill()
        return self.exact(end + 1)


class NatsClient:
    def __init__(self, url: str, timeout_s: float = 2.0) -> None:
        self._host, self._port, self._auth = parse_url(url)
        self._timeout = timeout_s

    def request(self, subject: str, payload: bytes) -> bytes:
        """Publish with a reply inbox and return the first reply. The inbox is this connection's only subscription."""
        inbox = f"_INBOX.{uuid.uuid4().hex}"
        connect = {"verbose": False, "pedantic": False, "lang": "python-stdlib", "version": "1",
                   "protocol": 1, "name": "session-provider", **self._auth}  # clear text: parse_url allows loopback only
        with socket.create_connection((self._host, self._port), self._timeout) as sock:  # one per request
            reader = _Reader(sock, self._timeout)
            if not reader.line().startswith(b"INFO "):
                raise NatsError("not a NATS server")
            sock.sendall(
                b"CONNECT " + json.dumps(connect).encode() + b"\r\n"
                + f"SUB {inbox} 1\r\nPUB {subject} {inbox} {len(payload)}\r\n".encode()
                + payload + b"\r\n"
            )  # _Reader below reads each reply whole, however it is split, within one deadline
            while True:
                line = reader.line()
                if line.startswith(b"MSG "):  # MSG <subject> <sid> [reply-to] <size>, then the payload and CRLF
                    fields = line.split()
                    if len(fields) < 4 or fields[1] != inbox.encode() or not fields[-1].isdigit():
                        raise NatsError("not a reply to this request")
                    return reader.exact(int(fields[-1]) + 2)[:-2]
                if line.startswith(b"-ERR"):
                    raise NatsError(line.decode(errors="replace").strip())
                if line.startswith(b"PING"):  # a broker drops a client that leaves one unanswered
                    sock.sendall(b"PONG\r\n")


def subject_for(key: str) -> str:
    """The subject of one dispatch; the caller's idempotency key is hashed into a single safe token. ``load`` keeps
    one record per such subject, whatever per-subject limit the stream really has."""
    return SUBJECT_PREFIX + hashlib.sha256(key.encode("utf-8", "surrogatepass")).hexdigest()
# _open refuses a blob shorter than its 49-byte header, or one that does not verify, before any of it is decrypted.
# The subject is checked with it: subject_for makes the one length the tag framing relies on.
def _apply_keystream(key: bytes, nonce: bytes, data: bytes) -> bytes:  # secrecy only: load() judges freshness
    """``data`` XOR an HMAC-SHA256 counter keystream (its own inverse)."""
    stream = b"".join(hmac.digest(key, nonce + block.to_bytes(8, "big"), "sha256") for block in range((len(data) + 31) // 32))
    # One big-integer XOR. Base-256 conversion and XOR are linear in len(data) (only decimal text is quadratic).
    return (int.from_bytes(data, "big") ^ int.from_bytes(stream[: len(data)], "big")).to_bytes(len(data), "big")


def _digest(dispatch_id: str) -> str:
    return hashlib.sha256(dispatch_id.encode("utf-8", "surrogatepass")).hexdigest()


class DispatchStore:  # one process per notes file; only load() rewrites it, before any step is reported
    """One current, sealed record per idempotency key, and a local note of the dispatches claimed, finished or refused."""

    def __init__(self, client: NatsClient, secret: str, notes_path: str) -> None:
        if not secret:
            raise ValueError("BRIDGE_NATS_URL_FILE needs the bridge token (LINK_TOKEN_FILE or BEARER_TOKEN_FILE): records are sealed with it")
        self._notes_path = notes_path
        try:
            self._append_note("")  # an unwritable file refuses to start rather than failing at the first claim
            os.chmod(notes_path, 0o600)  # a file that was already there keeps its mode otherwise
        except OSError as error:
            raise ValueError(f"BRIDGE_CLAIMS_FILE: cannot write {notes_path}: {error.strerror}") from None
        self._client = client
        self._ensured = False  # records are small (a prompt is at most 64 KiB) and sealing is linear in size
        self._encrypt = hmac.digest(secret.encode(), b"session-dispatch:encrypt", "sha256")
        self._authenticate = hmac.digest(secret.encode(), b"session-dispatch:authenticate", "sha256")

    def _append_note(self, line: str) -> None:
        handle = os.open(self._notes_path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            os.write(handle, line.encode())  # one appending write: safe from any thread
        finally:  # nothing buffered here: os.write already handed the line to the kernel
            os.close(handle)

    def note(self, what: str, dispatch_id: str) -> None:
        """Remember, off the broker, that a dispatch was ``claimed`` by a driver or is ``done`` (by dispatch id), or
        that its idempotency key has ``ended`` or was ``refused`` (by key)."""
        self._append_note(f"{time.time()} {what} {_digest(dispatch_id)}\n")

    def _notes(self) -> dict[str, dict[str, float]]:
        """The noted dispatches still young enough to have a record, each with when it was last noted; older lines
        are dropped from the file."""
        found: dict[str, dict[str, float]] = {"claimed": {}, "done": {}, "ended": {}, "refused": {}}
        oldest = time.time() - MAX_AGE_S
        kept = []
        with open(self._notes_path, encoding="utf-8", errors="replace") as handle:
            for line in handle:
                parts = line.split()
                if len(parts) != 3 or parts[1] not in found:
                    continue
                try:
                    at = float(parts[0])
                except ValueError:
                    continue
                if at > oldest:
                    found[parts[1]][parts[2]] = at
                    kept.append(line)
        fresh = f"{self._notes_path}.new"
        with open(os.open(fresh, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as handle:
            handle.writelines(kept)
            handle.flush()
            os.fsync(handle.fileno())  # on disk before it replaces the only copy
        os.replace(fresh, self._notes_path)
        return found

    def _seal(self, subject: str, record: dict) -> bytes:
        nonce = os.urandom(16)  # fresh for every record: a keystream is never used twice
        body = _apply_keystream(self._encrypt, nonce, json.dumps(record).encode())  # encrypt, then authenticate
        return _SEALED_V1 + nonce + hmac.digest(self._authenticate, subject.encode() + nonce + body, "sha256") + body
    # A stream without the per-subject limit keeps superseded blobs that verify too: load() takes the latest.
    def _open(self, subject: str, blob: bytes) -> dict | None:
        """The record, when this bridge sealed it for this subject; None otherwise."""
        # The tag covers subject then nonce, so both lengths must be fixed; 49 bytes are version, nonce and tag.
        if len(subject) != len(SUBJECT_PREFIX) + 64 or len(blob) < 49:
            return None
        version, nonce, tag, body = blob[:1], blob[1:17], blob[17:49], blob[49:]
        expected = hmac.digest(self._authenticate, subject.encode() + nonce + body, "sha256")
        if version != _SEALED_V1 or not hmac.compare_digest(tag, expected):
            return None
        return json.loads(_apply_keystream(self._encrypt, nonce, body))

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
        subject = subject_for(key)  # of the fixed length _open requires
        reply = json.loads(self._client.request(subject, self._seal(subject, {**record, "sealed_at": time.time()})))
        if reply.get("stream") != STREAM:
            raise NatsError("the dispatch record was not stored")

    def drop(self, key: str) -> None:  # raises when refused: the lifecycle owes the drop and repeats it
        self.ensure_stream()
        self._api(f"STREAM.PURGE.{STREAM}", {"filter": subject_for(key)})

    def _next_message(self, seq: int) -> dict | None:
        """The first record message at or after ``seq``, or None. A broker fault is retried: giving up at the first
        would leave every queued dispatch unrestored."""
        for attempt in range(1, _LOAD_ATTEMPTS + 1):
            try:
                return self._api(f"STREAM.MSG.GET.{STREAM}", {"seq": seq, "next_by_subj": SUBJECT_PREFIX + ">"})["message"]
            except (NatsError, OSError) as error:
                if isinstance(error, NatsError) and error.code == _NO_MESSAGE:
                    return None
                if attempt == _LOAD_ATTEMPTS:
                    raise

    def load(self) -> list[dict]:
        """Every current record this bridge sealed, oldest first; one that does not verify is removed.

        The local notes overrule the stream: a finished dispatch is removed, not returned, as is a record made before
        its key was refused, and a claimed one comes back claimed and without its prompt, whatever state the broker
        holds.

        Bounded to what the stream held when it started and to ``_LOAD_LIMIT`` messages, so nothing written while
        it runs can keep the bridge from starting.
        """
        self.ensure_stream()
        last = self._api(f"STREAM.INFO.{STREAM}", None)["state"]["last_seq"]
        records: dict[str, tuple] = {}  # (record, id digest, key digest) by subject: the latest wins, whatever the stream retains
        ignored = malformed = 0
        seq = 1  # one GET each, never past last_seq or _LOAD_LIMIT; unverified ones are deleted as met
        for _ in range(_LOAD_LIMIT):
            message = self._next_message(seq)
            if message is None or message["seq"] > last:
                break
            seq = message["seq"] + 1
            try:  # one malformed reply or record is skipped, and left where it is: it must not cost the others
                record = self._open(message["subject"], base64.b64decode(message.get("data", "")))
                # The broker's own UTC time of storing, to the second.
                stored_at = calendar.timegm(time.strptime(message["time"][:19], "%Y-%m-%dT%H:%M:%S"))
                if record is None or stored_at - record.pop("sealed_at", 0) > _STORE_SKEW_S:
                    ignored += 1
                    # This message only, by sequence: it is not a record of ours, so nothing replayable goes with it,
                    # and another message of this subject may still verify. Whoever can write to the broker can still
                    # displace or remove a queued record (accepted: that loses it, and can forge nothing). A delete the
                    # broker refuses does not stop the restore.
                    with contextlib.suppress(NatsError, OSError):
                        self._api(f"STREAM.MSG.DELETE.{STREAM}", {"seq": message["seq"]})
                elif record["at"] > time.time() - MAX_AGE_S:
                    if not isinstance(record.get("arguments", {}), dict):
                        raise TypeError("arguments")
                    entry = (record, _digest(record.get("dispatch_id", "")), _digest(record["key"]))
                    records.pop(message["subject"], None)
                    records[message["subject"]] = entry
            except (AttributeError, KeyError, TypeError, ValueError):
                malformed += 1
        else:
            print(f"session provider: stopped after {_LOAD_LIMIT} dispatch records; any after them are not restored", flush=True)
        if ignored:
            print(f"session provider: removed {ignored} dispatch records that did not verify", flush=True)
        if malformed:
            print(f"session provider: skipped {malformed} malformed dispatch records", flush=True)
        notes = self._notes()
        current = []
        for record, noted, key in records.values():
            if noted in notes["done"] or key in notes["ended"] or record["at"] <= notes["refused"].get(key, 0):
                with contextlib.suppress(NatsError, OSError):  # left on the broker, the note still overrules it
                    self.drop(record["key"])
                continue
            if noted in notes["claimed"]:
                record["claimed"] = True
                record.pop("arguments", None)
            current.append(record)
        return current
