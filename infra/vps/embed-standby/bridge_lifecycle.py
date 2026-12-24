"""What happens to each dispatch: kept on JetStream across restarts, and recorded with Substrate.

``standby.py`` reports transitions here. A dispatch's write-ahead record is stored before it is sent; everything after
runs on one worker thread, so no caller or WebSocket reader waits on the broker or Substrate, and one dispatch's
transitions are handled in the order reported. Both halves are off unless configured:

- ``BRIDGE_NATS_URL_FILE``: a file holding ``nats://[token@]127.0.0.1:port``; the durable dispatch queue.
- ``BRIDGE_SUBSTRATE_URL`` with ``BRIDGE_SUBSTRATE_TOKEN_FILE``: each step is recorded as a Substrate event under the
  ``substrate`` surface (runtime ``session-provider``), so it reaches JetStream and Databend with every other event.

A broker or Substrate that does not answer never refuses a dispatch: the failure is logged, and events are retried.
"""
import hashlib
import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from bridge_store import DispatchStore, NatsClient

RUNTIME = "session-provider"
_QUEUE_MAX = 1000
_EVENT_ATTEMPTS = 3
_RETRY_DELAY_S = 1.0
_VERBS = {"dispatch": "accepted", "claim": "claimed by a driver", "complete": "completed", "fail": "failed", "cancel": "cancelled"}
_TERMINAL_ACTIONS = {"COMPLETED": "complete", "CANCELLED": "cancel"}


def _log(message: str) -> None:
    print(f"session provider: {message}", flush=True)


def event_for(action: str, dispatch_id: str, record: dict) -> dict:
    """The Substrate event for one step: ids and enums only, never the prompt or a reply."""
    payload = {"action": action, "runtime": RUNTIME, "dispatch_id": dispatch_id}
    for name in ("tier", "tool_surface", "correlation_id"):
        if record.get(name):
            payload[name] = record[name]
    return {
        "surface": "substrate",
        "kind": "warning" if action in ("fail", "cancel") else "note",
        "actor": "agent",
        "session_id": f"dispatch:{dispatch_id}",
        "summary": f"session provider dispatch {_VERBS[action]}: {dispatch_id}",
        "payload": payload,
        "idempotency_key": "sp:" + hashlib.sha256(f"{dispatch_id}\n{action}".encode()).hexdigest()[:40],
    }


class SubstrateEmitter:
    def __init__(self, url: str, token: str, timeout_s: float = 5.0) -> None:
        parts = urlsplit(url)
        host = parts.hostname or ""
        loopback = host == "localhost" or host == "::1" or host.startswith("127.")
        if parts.scheme not in ("http", "https") or not host or (parts.scheme == "http" and not loopback):
            raise ValueError("BRIDGE_SUBSTRATE_URL must be https://, or http:// with a loopback host")
        if not token:
            raise ValueError("BRIDGE_SUBSTRATE_TOKEN_FILE is empty")
        self._url = url.rstrip("/") + "/events"
        self._token = token
        self._timeout = timeout_s
        # No proxy: the server is this host or an operator-named https one.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def __call__(self, event: dict) -> None:
        request = urllib.request.Request(self._url, data=json.dumps(event).encode(), method="POST", headers={
            "Authorization": f"Bearer {self._token}", "Content-Type": "application/json"})
        with self._opener.open(request, timeout=self._timeout) as response:
            response.read()


class Lifecycle:
    def __init__(self, store: DispatchStore | None = None, emit=None) -> None:
        self.store = store
        self._emit = emit
        self._lock = threading.Lock()
        self._records: dict[str, dict] = {}  # accepted, unfinished dispatches by dispatch id
        self._queue: queue.Queue = queue.Queue(maxsize=_QUEUE_MAX)
        threading.Thread(target=self._run, daemon=True).start()

    def pending(self, key: str, correlation_id: str, arguments: dict) -> None:
        """Write-ahead, called before a dispatch is sent. Never raises."""
        if self.store is None:
            return
        with self._lock:
            if any(record["key"] == key for record in self._records.values()):
                return  # a retry of an accepted dispatch: its record must not go back to pending
        self._store_put({"v": 1, "state": "pending", "key": key, "correlation_id": correlation_id,
                         "arguments": arguments, "at": time.time()})

    def accepted(self, dispatch_id: str, sent: dict) -> None:
        self._post(self._accepted, dispatch_id, sent)

    def claimed(self, dispatch_id: str) -> None:
        self._post(self._claimed, dispatch_id)

    def finished(self, dispatch_id: str, status: str) -> None:
        self._post(self._finished, dispatch_id, status)

    def abandoned(self, key: str) -> None:
        """Drop a write-ahead record that must not be replayed: the caller was told the dispatch was not accepted,
        or it had already ended."""
        self._post(self._abandoned, key)

    def restore(self) -> tuple[list[dict], list[dict]]:
        """The accepted and the never-accepted dispatches an earlier process left behind."""
        if self.store is None:
            return [], []
        try:
            records = self.store.load()
        except Exception as error:  # a broker fault must not stop the bridge
            _log(f"could not load dispatch records ({type(error).__name__}); starting empty")
            return [], []
        accepted = [r for r in records if r.get("state") == "accepted" and r.get("dispatch_id")]
        with self._lock:
            self._records.update({r["dispatch_id"]: r for r in accepted})
        return accepted, [r for r in records if r.get("state") == "pending" and isinstance(r.get("arguments"), dict)]

    def drain(self, timeout_s: float = 5.0) -> bool:
        """Wait until every transition reported so far has been handled."""
        done = threading.Event()
        self._queue.put((done.set, ()))
        return done.wait(timeout_s)

    def _post(self, handler, *args) -> None:
        try:
            self._queue.put_nowait((handler, args))
        except queue.Full:
            _log("too many transitions waiting; one was dropped")

    def _run(self) -> None:
        while True:
            handler, args = self._queue.get()
            try:
                handler(*args)
            except Exception as error:  # one failed transition must not end the worker
                _log(f"{handler.__name__} failed: {type(error).__name__}")

    def _store_put(self, record: dict) -> None:
        if self.store is None:
            return
        try:
            self.store.put(record["key"], record)
        except Exception as error:
            _log(f"could not store a {record['state']} dispatch ({type(error).__name__})")

    def _accepted(self, dispatch_id: str, sent: dict) -> None:
        arguments = sent["arguments"]
        record = {"v": 1, "state": "accepted", "key": sent["key"], "correlation_id": sent["correlation_id"],
                  "dispatch_id": dispatch_id, "tier": arguments.get("tier", ""),
                  "tool_surface": arguments.get("tool_surface", ""), "claimed": False, "at": time.time()}
        with self._lock:
            known = self._records.get(dispatch_id)
            if known is not None and known.get("claimed"):
                record["claimed"] = True
            elif record["tool_surface"] == "kanbanos":
                record["arguments"] = arguments  # the driver still needs the prompt
            self._records[dispatch_id] = record
        self._store_put(record)
        if known is None:
            self._record_event("dispatch", dispatch_id, record)

    def _claimed(self, dispatch_id: str) -> None:
        with self._lock:
            record = self._records.get(dispatch_id)
            if record is not None:
                record["claimed"] = True
                record.pop("arguments", None)
        if record is not None:
            self._store_put(record)
        self._record_event("claim", dispatch_id, record or {})

    def _finished(self, dispatch_id: str, status: str) -> None:
        with self._lock:
            record = self._records.pop(dispatch_id, None)
        if record is None:
            return
        if self.store is not None:
            self.store.drop(record["key"])
        self._record_event(_TERMINAL_ACTIONS.get(status, "fail"), dispatch_id, record)

    def _abandoned(self, key: str) -> None:
        with self._lock:
            if any(record["key"] == key for record in self._records.values()):
                return
        if self.store is not None:
            self.store.drop(key)

    def _record_event(self, action: str, dispatch_id: str, record: dict) -> None:
        if self._emit is None:
            return
        event = event_for(action, dispatch_id, record)
        for attempt in range(1, _EVENT_ATTEMPTS + 1):
            try:
                self._emit(event)
                return
            except urllib.error.HTTPError as error:
                error.close()
                if error.code < 500:
                    _log(f"Substrate refused a {action} event: HTTP {error.code}")
                    return
            except OSError:
                pass
            if attempt < _EVENT_ATTEMPTS:
                time.sleep(_RETRY_DELAY_S * attempt)
        _log(f"Substrate did not record a {action} event after {_EVENT_ATTEMPTS} attempts")


def from_env(env=None) -> "Lifecycle | None":
    """The configured lifecycle, or None when neither half is configured. A bad value refuses to start, by name."""
    env = os.environ if env is None else env
    store = emit = None
    nats_file = env.get("BRIDGE_NATS_URL_FILE", "").strip()
    if nats_file:
        with open(nats_file, encoding="utf-8") as handle:
            store = DispatchStore(NatsClient(handle.read()))
    url = env.get("BRIDGE_SUBSTRATE_URL", "").strip()
    token_file = env.get("BRIDGE_SUBSTRATE_TOKEN_FILE", "").strip()
    if url or token_file:
        if not (url and token_file):
            raise ValueError("set both BRIDGE_SUBSTRATE_URL and BRIDGE_SUBSTRATE_TOKEN_FILE")
        with open(token_file, encoding="utf-8") as handle:
            emit = SubstrateEmitter(url, handle.read().strip())
    if store is None and emit is None:
        return None
    return Lifecycle(store, emit)
