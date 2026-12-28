"""What happens to each dispatch: kept on JetStream across restarts, and recorded with Substrate.

``standby.py`` reports transitions here. Store work runs in order on one thread: the write-ahead record is stored
before the dispatch is sent (the caller waits for it), and no transition is ever dropped, so a finished dispatch does not
linger on the broker. Events are sent on a second thread with a bounded queue: a slow Substrate costs events, never
cleanup. Both halves are off unless configured:

- ``BRIDGE_NATS_URL_FILE``: a file holding ``nats://[token@]127.0.0.1:port``; the durable dispatch queue, whose records
  are sealed with the bridge token. ``BRIDGE_CLAIMS_FILE`` is the local note of claimed and finished dispatches
  (default: the URL file's path plus ``.claims``).
- ``BRIDGE_SUBSTRATE_URL`` with ``BRIDGE_SUBSTRATE_TOKEN_FILE``: each step is recorded as a Substrate event under the
  ``substrate`` surface (runtime ``session-provider``), so it reaches JetStream and Databend with every other event.

A broker or Substrate that does not answer never refuses a dispatch: the failure is logged, then the store write and
the event are tried again.
"""
import hashlib
import http.client
import json
import os
import queue
import re
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from bridge_store import MAX_AGE_S, DispatchStore, NatsClient, is_loopback

RUNTIME = "session-provider"
_EVENT_QUEUE_MAX = 1000
_STORE_WAIT_S = 5.0  # how long a dispatch waits for the store before going ahead without it
_STORE_RETRY_S = 5.0  # how long an idle store thread waits before it repeats a write the broker did not take
_EVENT_ATTEMPTS = 3
_RETRY_DELAY_S = 1.0
_VERBS = {"dispatch": "accepted", "claim": "claimed by a driver", "complete": "completed", "fail": "failed", "cancel": "cancelled"}
_TERMINAL_ACTIONS = {"COMPLETED": "complete", "CANCELLED": "cancel"}


def _log(message: str) -> None:
    print(f"session provider: {message}", flush=True)  # the only trace of a failed store write or an unsent event
# Callers pass _log fixed text, exception type names and cleaned event fields, never a prompt, token or URL.

# Everything else, control characters and spaces included, so no id or label can pass for more of a summary.
_UNSAFE_IN_LABEL = re.compile(r"[^A-Za-z0-9._:@/+-]")


def _clean(value, limit: int = 64) -> str:
    """A caller- or peer-supplied id or label, safe to put in a ledger summary or session id."""
    return _UNSAFE_IN_LABEL.sub("_", str(value))[:limit]


def event_for(action: str, dispatch_id: str, record: dict) -> dict:
    """The Substrate event for one step: ids and labels only, never the prompt or a reply.
    Every id and label, ``dispatch_id`` and the session id built from it included, passes ``_clean`` first.
    Databend keeps the summary, not the payload, so tier and tool surface are in both. Ids and labels are cleaned
    and cut short (what a caller spells in the allowed characters is still only its claim); the idempotency key
    hashes the id as received, so two ids that clean alike stay two events."""
    received, dispatch_id = str(dispatch_id), _clean(dispatch_id, 200)
    payload = {"action": action, "runtime": RUNTIME, "dispatch_id": dispatch_id}
    for name in ("tier", "tool_surface", "correlation_id"):
        if record.get(name):
            payload[name] = _clean(record[name])
    labels = ", ".join(payload[name] for name in ("tier", "tool_surface") if name in payload)
    return {
        "surface": "substrate",
        "kind": "warning" if action in ("fail", "cancel") else "note",
        "actor": "agent",
        "session_id": f"dispatch:{dispatch_id}",
        "summary": f"session provider dispatch {_VERBS[action]}{f' ({labels})' if labels else ''}: {dispatch_id}",
        "payload": payload,
        "idempotency_key": "sp:" + hashlib.sha256(f"{received}\n{action}".encode("utf-8", "surrogatepass")).hexdigest()[:40],
    }  # ids and labels only; SubstrateEmitter sends it, over http:// to a loopback address alone

# The emitter side: one POST per event, to the configured address and nowhere else.
class _RefuseRedirects(urllib.request.HTTPRedirectHandler):
    """A followed redirect turns the POST into a GET without the event, and takes the token along to wherever it
    points: refused, so it surfaces as an ``HTTPError``."""
    def redirect_request(self, *args):
        return None
# Loopback is decided by parsing the address (is_loopback), and the token is checked before it reaches a header.
class SubstrateEmitter:
    """Posts events with the surface token. Plain http:// is for loopback only, and trusts whoever holds that port
    on this host; use https:// where other local users or processes are not trusted."""

    def __init__(self, url: str, token: str, timeout_s: float = 5.0) -> None:
        parts = urlsplit(url)
        host = parts.hostname or ""
        # is_loopback parses the address, so 127.evil.example and 127.0.0.1.evil.example are not loopback.
        if parts.scheme not in ("http", "https") or not host or (parts.scheme == "http" and not is_loopback(host)):
            raise ValueError("BRIDGE_SUBSTRATE_URL must be https://, or http:// with a loopback host")
        if not token or not token.isascii() or not token.isprintable() or " " in token:  # it goes into a header
            raise ValueError("BRIDGE_SUBSTRATE_TOKEN_FILE must hold one ASCII token, without spaces or line breaks")
        self._url = url.rstrip("/") + "/events"
        self._token = token
        self._timeout = timeout_s
        # No proxy: the server is this host or an operator-named https one.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _RefuseRedirects())

    def __call__(self, event: dict) -> None:
        request = urllib.request.Request(self._url, data=json.dumps(event).encode(), method="POST", headers={  # noqa: S310 - __init__ allows only https, or http to loopback
            "Authorization": f"Bearer {self._token}", "Content-Type": "application/json"})
        with self._opener.open(request, timeout=self._timeout) as response:
            response.read()


class Lifecycle:
    def __init__(self, store: DispatchStore | None = None, emit=None) -> None:
        self.store = store  # None: nothing survives a restart. Claims and ends are also noted off the broker
        self._emit = emit
        self._records: dict[str, dict] = {}  # accepted, unfinished dispatches by id; only the store thread writes it
        self._first_at: dict[str, float] = {}  # restored unsent dispatches: a replay keeps their original age
        # Accepted, unfinished dispatch ids to their keys, set as soon as they are reported: ends and refusals are
        # noted on the reporting thread, which cannot wait for the store thread to have written _records.
        self._keys: dict[str, str] = {}
        # Writes the broker has not taken, by key: the record to put, or None to drop. Only the store thread uses it.
        self._owed: dict[str, dict | None] = {}
        self._steps: queue.Queue = queue.Queue()  # unbounded: a dropped step would leave a dispatch on the broker
        self._events: queue.Queue = queue.Queue(maxsize=_EVENT_QUEUE_MAX)
        for work in (self._steps, self._events):
            threading.Thread(target=self._run, args=(work,), daemon=True).start()

    def pending(self, key: str, correlation_id: str, arguments: dict) -> None:
        """Write-ahead, called before a dispatch is sent: returns once it is stored, or storing failed or outlasted
        ``_STORE_WAIT_S``, each of which is logged and lets the dispatch go on: the caller may wait that long, and a
        dispatch sent without a stored record is not replayed after a restart. Never raises."""
        if self.store is not None:
            # Stamped here, not when the store thread gets to it: a refusal noted meanwhile must be newer than the record.
            self._steps.put((self._pending, (key, correlation_id, arguments, time.time())))
            self.flush()

    def accepted(self, dispatch_id: str, sent: dict) -> None:
        self._keys.setdefault(dispatch_id, sent["key"])
        self._steps.put((self._accepted, (dispatch_id, sent)))

    def claimed(self, dispatch_id: str) -> None:
        """A driver took the handoff. Noted locally before this returns, so a restart does not offer it again even if
        the broker never takes the claimed record. Never raises."""
        self._note("claimed", dispatch_id)
        self._steps.put((self._claimed, (dispatch_id,)))
    # Reporting a step never blocks: the step queue is unbounded, and only flush() and drain() wait, with a timeout.

    def _note(self, what: str, dispatch_id: str) -> None:
        if self.store is None:
            return
        try:
            self.store.note(what, dispatch_id)
        except OSError as error:
            _log(f"could not note a {what} dispatch locally ({type(error).__name__})")

    def finished(self, dispatch_id: str, status: str) -> None:
        """A dispatch ended. Noted locally before this returns: neither a crash before the store thread gets to it, a
        drop the broker refuses, nor an earlier state put back (the accepted record, or the pending one, which has
        only the key) may bring it back."""
        key = self._keys.pop(dispatch_id, None)
        if key is not None:
            self._note("done", dispatch_id)
            self._note("ended", key)
        self._steps.put((self._finished, (dispatch_id, status)))

    def abandoned(self, key: str) -> None:
        """Drop a write-ahead record that must not be replayed: the caller was told the dispatch was not accepted,
        or it had already ended. Noted locally before this returns; the note covers only records made until now, so
        a later attempt under the same key is kept."""
        if key not in list(self._keys.values()):  # a retry of an accepted dispatch leaves its record be
            self._note("refused", key)
        self._steps.put((self._abandoned, (key,)))

    def flush(self, timeout_s: float = _STORE_WAIT_S) -> bool:
        """Wait until every step reported so far has been tried; a slow store is logged and not waited for. A write
        the broker did not take stays owed: True does not say the broker has it."""
        done = threading.Event()
        self._steps.put((done.set, ()))
        if done.wait(timeout_s):
            return True
        _log(f"the dispatch store took over {timeout_s:g} s; going on without it")
        return False

    def drain(self, timeout_s: float = 5.0) -> bool:
        """Also wait until their events have been sent."""
        if not self.flush(timeout_s):
            return False
        done = threading.Event()
        try:
            self._events.put((done.set, ()), timeout=timeout_s)
        except queue.Full:
            return False
        return done.wait(timeout_s)

    def restore(self) -> tuple[list[dict], list[dict]]:
        """The accepted and the never-accepted dispatches an earlier process left behind. Call before reporting steps."""
        if self.store is None:
            return [], []
        try:
            records = self.store.load()
        except Exception as error:  # noqa: BLE001 - any broker fault: start empty; must not stop the bridge
            _log(f"could not load dispatch records ({type(error).__name__}); starting empty")
            return [], []
        accepted = [r for r in records if r.get("state") == "accepted" and r.get("dispatch_id")]
        self._records.update({r["dispatch_id"]: r for r in accepted})
        self._keys.update({r["dispatch_id"]: r["key"] for r in accepted})
        unsent = [r for r in records if r.get("state") == "pending" and isinstance(r.get("arguments"), dict)]
        self._first_at.update({r["key"]: r["at"] for r in unsent if "at" in r})
        return accepted, unsent
    # A finished id reported accepted again would be recorded anew, with the same event idempotency keys as before,
    # so Substrate keeps one of each.

    def _run(self, work: queue.Queue) -> None:
        while True:
            try:
                handler, args = work.get(timeout=_STORE_RETRY_S if work is self._steps and self._owed else None)
            except queue.Empty:  # idle with writes owed: repeat them
                handler, args = self._settle, ()
            try:
                handler(*args)
            except Exception as error:  # noqa: BLE001 - the worker thread must outlive a failed step
                _log(f"{handler.__name__} failed: {type(error).__name__}")

    def _write(self, key: str, record: dict | None) -> bool:
        """Put the record, or drop it when None; a write the broker does not take is kept to be repeated."""
        self._owed.pop(key, None)  # a newer write supersedes; a failed one goes behind the others
        if self.store is None:  # events only: nothing is kept across restarts
            return True
        try:
            if record is None:
                self.store.drop(key)
            else:
                self.store.put(key, record)
        except Exception as error:  # noqa: BLE001 - any broker fault: the write is kept and repeated
            what = "drop a dispatch record" if record is None else f"store a {record['state']} dispatch"
            _log(f"could not {what} ({type(error).__name__}); trying again later")
            self._owed[key] = record  # in this process only; after a restart the local notes are what holds
            return False
        return True

    def _store(self, key: str, record: dict | None) -> None:
        if self._write(key, record):
            self._settle()  # the broker answers

    def _settle(self) -> None:
        for key, record in list(self._owed.items()):
            if not self._write(key, record):  # still failing: the rest keep their turn
                return

    def _pending(self, key: str, correlation_id: str, arguments: dict, now: float) -> None:
        if any(record["key"] == key for record in self._records.values()):  # none once finished
            return  # a retry of an accepted dispatch: its record must not go back to pending
        first = self._first_at.get(key, 0)
        self._store(key, {"v": 1, "state": "pending", "key": key, "correlation_id": correlation_id, "arguments": arguments,
                          "at": first if first > now - MAX_AGE_S else now})  # an expired age is not kept

    def _accepted(self, dispatch_id: str, sent: dict) -> None:
        arguments = sent["arguments"]
        record = {"v": 1, "state": "accepted", "key": sent["key"], "correlation_id": sent["correlation_id"],
                  "dispatch_id": dispatch_id, "tier": arguments.get("tier", ""),
                  "tool_surface": arguments.get("tool_surface", ""), "claimed": False, "at": time.time()}
        if dispatch_id in self._records:
            # A retry, perhaps with other arguments under the same key: the first acceptance stands, or its prompt
            # and labels could be swapped. A write-ahead under another key goes; this one's own record stays.
            self._abandoned(sent["key"])
            return
        if record["tool_surface"] == "kanbanos" and not sent.get("duplicate"):
            # The driver still needs the prompt. A duplicate this process does not know is never handed off, so a
            # restart must not offer it either.
            record["arguments"] = arguments
        self._records[dispatch_id] = record  # should its drop fail later, the "done" note keeps it dead
        self._store(record["key"], record)
        # A retry of an ended dispatch does not get here: standby abandons it instead.
        self._record_event("dispatch", dispatch_id, record)

    def _claimed(self, dispatch_id: str) -> None:
        record = self._records.get(dispatch_id)
        if record is not None:
            record["claimed"] = True
            record.pop("arguments", None)
            self._store(record["key"], record)
        self._record_event("claim", dispatch_id, record or {})
    # Each step records its event after its store work, so a full or stalled event queue costs the event alone.
    def _finished(self, dispatch_id: str, status: str) -> None:
        record = self._records.pop(dispatch_id, None)
        if record is None:
            return
        self._store(record["key"], None)
        self._record_event(_TERMINAL_ACTIONS.get(status, "fail"), dispatch_id, record)
    # Both drops go through _store, which owes a refused one and does not raise: the end is still recorded.
    def _abandoned(self, key: str) -> None:  # no event; an unqueued or refused event elsewhere is logged whole by _unsent
        if not any(record["key"] == key for record in self._records.values()):
            self._first_at.pop(key, None)  # a later attempt is new: the refusal note must not cover it
            self._store(key, None)

    def _record_event(self, action: str, dispatch_id: str, record: dict) -> None:
        if self._emit is None:
            return
        event = event_for(action, dispatch_id, record)
        try:
            # Accepted risk: cleanup never waits for Substrate, so when it stalls or is flooded past the queue bound
            # the event is not sent. _unsent logs it whole.
            self._events.put_nowait((self._send_event, (event,)))
        except queue.Full:
            self._unsent(event, "too many events waiting")

    def _unsent(self, event: dict, why: str) -> None:
        """The log keeps what Substrate will not get, whole (ids and labels only), so no step goes untraced."""
        _log(f"a {event['payload']['action']} event was not recorded ({why}): {json.dumps(event)}")

    def _send_event(self, event: dict) -> None:
        for attempt in range(1, _EVENT_ATTEMPTS + 1):
            try:
                self._emit(event)
                return
            except urllib.error.HTTPError as error:
                error.close()
                if error.code < 500:  # a redirect included: the event did not arrive
                    self._unsent(event, f"Substrate refused it: HTTP {error.code}")
                    return
            except (OSError, http.client.HTTPException):  # unreachable, or an answer that is not HTTP
                pass
            except Exception as error:  # noqa: BLE001 - any other fault is reported as unsent, not raised: a retry will not mend it
                self._unsent(event, type(error).__name__)
                return
            if attempt < _EVENT_ATTEMPTS:
                time.sleep(_RETRY_DELAY_S * attempt)
        self._unsent(event, f"{_EVENT_ATTEMPTS} attempts failed")


def from_env(secret: str, env=None) -> "Lifecycle | None":
    """The configured lifecycle, or None when neither half is configured. A bad value refuses to start, by name."""
    env = os.environ if env is None else env
    store = emit = None
    nats_file = env.get("BRIDGE_NATS_URL_FILE", "").strip()
    if nats_file:
        with open(nats_file, encoding="utf-8") as handle:
            notes = env.get("BRIDGE_CLAIMS_FILE", "").strip() or f"{nats_file}.claims"
            store = DispatchStore(NatsClient(handle.read()), secret, notes)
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
