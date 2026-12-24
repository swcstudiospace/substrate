"""The dispatch lifecycle worker, its Substrate emitter and the sealed JetStream store.

The broker test runs only when SUBSTRATE_TEST_NATS_URL names a JetStream broker; it is skipped otherwise.
"""
import base64
import contextlib
import http.client
import io
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bridge_lifecycle  # noqa: E402
import bridge_store  # noqa: E402


class _Store:
    def __init__(self):
        self.records = {}

    def put(self, key, record):
        self.records[key] = dict(record)

    def drop(self, key):
        self.records.pop(key, None)

    def note(self, what, dispatch_id):
        pass

    def load(self):
        return list(self.records.values())


def _sent(key="k", surface="kanbanos"):
    return {"key": key, "correlation_id": "c", "arguments": {"prompt": "p", "tier": "ember", "tool_surface": surface}}


class LifecycleTest(unittest.TestCase):
    def setUp(self):
        self.store, self.events = _Store(), []
        self.lifecycle = bridge_lifecycle.Lifecycle(self.store, self.events.append)

    def test_the_write_ahead_record_is_stored_before_pending_returns(self):
        self.lifecycle.pending("k", "c", {"prompt": "p"})
        self.assertEqual(self.store.records["k"]["state"], "pending")

    def test_a_retried_accept_after_a_claim_keeps_the_claim_and_emits_once(self):
        self.lifecycle.accepted("d", _sent())
        self.lifecycle.claimed("d")
        self.lifecycle.accepted("d", _sent())
        self.assertTrue(self.lifecycle.drain())
        record = self.store.records["k"]
        self.assertEqual((record["state"], record["claimed"], "arguments" in record), ("accepted", True, False))
        self.assertEqual([e["summary"] for e in self.events], [
            "session provider dispatch accepted (ember, kanbanos): d",
            "session provider dispatch claimed by a driver (ember, kanbanos): d",
        ])

    def test_a_retry_of_an_accepted_dispatch_neither_regresses_nor_drops_its_record(self):
        self.lifecycle.accepted("d", _sent())
        self.lifecycle.pending("k", "c", {"prompt": "p"})
        self.lifecycle.abandoned("k")
        self.assertTrue(self.lifecycle.drain())
        self.assertEqual(self.store.records["k"]["state"], "accepted")

    def test_a_retry_with_other_arguments_leaves_the_first_acceptance_standing(self):
        self.lifecycle.accepted("d", _sent())
        retry = _sent(surface="")
        retry["arguments"].update(prompt="swapped", tier="spark")
        self.lifecycle.accepted("d", {**retry, "duplicate": True})
        self.lifecycle.claimed("d")
        self.assertTrue(self.lifecycle.flush())
        self.lifecycle.accepted("e", _sent(key="k2"))
        self.lifecycle.accepted("e", {**retry, "key": "k2", "duplicate": True})
        self.assertTrue(self.lifecycle.drain())
        self.assertEqual(self.store.records["k2"]["arguments"], _sent()["arguments"])
        self.assertEqual({e["payload"]["tier"] for e in self.events}, {"ember"})

    def test_failed_and_cancelled_dispatches_are_warnings(self):
        for dispatch_id, status in (("f", "FAILED"), ("x", "CANCELLED")):
            self.lifecycle.accepted(dispatch_id, _sent(key=dispatch_id, surface=""))
            self.lifecycle.finished(dispatch_id, status)
        self.assertTrue(self.lifecycle.drain())
        ends = [(e["payload"]["action"], e["kind"]) for e in self.events if e["payload"]["action"] != "dispatch"]
        self.assertEqual(ends, [("fail", "warning"), ("cancel", "warning")])
        self.assertEqual(self.store.records, {})

    def test_a_broker_that_cannot_drop_still_records_the_end(self):
        class Stuck(_Store):
            def drop(self, key):
                raise OSError("unreachable")

        events = []
        lifecycle = bridge_lifecycle.Lifecycle(Stuck(), events.append)
        lifecycle.accepted("d", _sent())
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(lifecycle.drain())
        self.assertEqual([e["payload"]["action"] for e in events], ["dispatch", "complete"])

    def test_a_write_the_broker_did_not_take_is_repeated(self):
        # A claim and an end that stay unrecorded would be offered again after a restart.
        class Flaky(_Store):
            failures = 0

            def put(self, key, record):
                self._fail_once()
                super().put(key, record)

            def drop(self, key):
                self._fail_once()
                super().drop(key)

            def _fail_once(self):
                if self.failures:
                    self.failures -= 1
                    raise OSError("unreachable")

        previous = bridge_lifecycle._STORE_RETRY_S
        bridge_lifecycle._STORE_RETRY_S = 0.01
        self.addCleanup(setattr, bridge_lifecycle, "_STORE_RETRY_S", previous)
        store = Flaky()
        lifecycle = bridge_lifecycle.Lifecycle(store)

        def eventually(condition):
            deadline = time.monotonic() + 5
            while not condition() and time.monotonic() < deadline:
                time.sleep(0.01)
            return condition()

        lifecycle.accepted("d", _sent())
        self.assertTrue(lifecycle.flush())
        store.failures = 1
        lifecycle.claimed("d")
        self.assertTrue(eventually(lambda: store.records["k"]["claimed"]))
        store.failures = 1
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(eventually(lambda: not store.records))

    def test_a_stalled_substrate_does_not_delay_the_store(self):
        release = threading.Event()
        self.addCleanup(release.set)
        lifecycle = bridge_lifecycle.Lifecycle(self.store, lambda event: release.wait(10))
        lifecycle.accepted("d", _sent())
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(lifecycle.flush(2))
        self.assertEqual(self.store.records, {})


class _FakeBroker:
    """The JetStream calls the store makes, over an in-memory stream holding one message per subject."""

    def __init__(self, per_subject=True):
        self.messages = []  # (seq, subject, data)
        self.seq = 0
        self.per_subject = per_subject  # max_msgs_per_subject=1
        self.stored_at = {}  # seq -> time of storing, when not now

    def request(self, subject, payload):
        if subject.startswith("$JS.API.STREAM.CREATE."):
            return b"{}"
        if subject.startswith("$JS.API.STREAM.INFO."):
            return json.dumps({"state": {"last_seq": self.seq}}).encode()
        if subject.startswith("$JS.API.STREAM.PURGE."):
            self.messages = [m for m in self.messages if m[1] != json.loads(payload)["filter"]]
            return b"{}"
        if subject.startswith("$JS.API.STREAM.MSG.DELETE."):
            self.messages = [m for m in self.messages if m[0] != json.loads(payload)["seq"]]
            return b"{}"
        if subject.startswith("$JS.API.STREAM.MSG.GET."):
            start = json.loads(payload)["seq"]
            found = sorted(m for m in self.messages if m[0] >= start)
            if not found:
                return json.dumps({"error": {"err_code": 10037, "description": "no message found"}}).encode()
            seq, name, data = found[0]
            stored = time.strftime("%Y-%m-%dT%H:%M:%S.000000001Z", time.gmtime(self.stored_at.get(seq)))
            return json.dumps({"message": {"seq": seq, "subject": name, "time": stored,
                                           "data": base64.b64encode(data).decode()}}).encode()
        self.seq += 1
        if self.per_subject:
            self.messages = [m for m in self.messages if m[1] != subject]
        self.messages.append((self.seq, subject, payload))
        self.stored_at[self.seq] = time.time()
        return json.dumps({"stream": bridge_store.STREAM, "seq": self.seq}).encode()


def _notes_file(case):
    folder = tempfile.TemporaryDirectory()
    case.addCleanup(folder.cleanup)
    return os.path.join(folder.name, "claims")


class SealedStoreTest(unittest.TestCase):
    def setUp(self):
        self.broker = _FakeBroker()
        self.notes = _notes_file(self)
        self.store = bridge_store.DispatchStore(self.broker, "bridge-token", self.notes)

    def _accepted(self):
        lifecycle = bridge_lifecycle.Lifecycle(self.store)
        lifecycle.accepted("d", _sent())
        self.assertTrue(lifecycle.flush())
        ((_, subject, blob),) = self.broker.messages
        return lifecycle, subject, blob

    def _restart(self):
        return bridge_store.DispatchStore(self.broker, "bridge-token", self.notes).load()

    def test_an_earlier_state_put_back_at_once_cannot_undo_a_claim_or_an_end(self):
        lifecycle, subject, unclaimed = self._accepted()
        lifecycle.claimed("d")
        self.assertTrue(lifecycle.flush())
        self.broker.request(subject, unclaimed)
        (record,) = self._restart()
        self.assertEqual((record["claimed"], "arguments" in record), (True, False))
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(lifecycle.flush())
        self.broker.request(subject, unclaimed)
        self.assertEqual(self._restart(), [])
        self.assertEqual(self.broker.messages, [])

    def test_a_claim_or_an_end_the_broker_never_takes_survives_a_restart(self):
        lifecycle, _, _ = self._accepted()
        working = self.broker.request

        def down(subject, payload):
            raise OSError("unreachable")

        self.broker.request = down
        lifecycle.claimed("d")
        self.assertTrue(lifecycle.flush())
        self.broker.request = working
        (record,) = self._restart()
        self.assertEqual((record["claimed"], "arguments" in record), (True, False))
        self.broker.request = down
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(lifecycle.flush())
        self.broker.request = working
        self.assertEqual(self._restart(), [])

    def test_a_claim_is_noted_before_claimed_returns_even_with_the_store_stalled(self):
        release = threading.Event()
        self.addCleanup(release.set)
        lifecycle, _, _ = self._accepted()
        lifecycle._steps.put((release.wait, ()))
        lifecycle.claimed("d")
        (record,) = self._restart()
        self.assertTrue(record["claimed"])

    def test_an_end_is_noted_before_finished_returns_even_with_the_store_stalled(self):
        release = threading.Event()
        self.addCleanup(release.set)
        lifecycle = bridge_lifecycle.Lifecycle(self.store)
        lifecycle.pending("k", "c", _sent()["arguments"])
        lifecycle._steps.put((release.wait, ()))  # a crash here: the broker still holds only the pending record
        lifecycle.accepted("d", _sent())
        lifecycle.finished("d", "COMPLETED")
        self.assertEqual(self._restart(), [])

    def test_a_refused_dispatch_is_not_replayed_but_a_later_attempt_under_its_key_is_kept(self):
        release = threading.Event()
        self.addCleanup(release.set)
        lifecycle = bridge_lifecycle.Lifecycle(self.store)
        lifecycle.pending("k", "c", _sent()["arguments"])
        ((_, subject, refused),) = self.broker.messages
        lifecycle._steps.put((release.wait, ()))  # the purge never reaches the broker
        lifecycle.abandoned("k")
        self.assertEqual(self._restart(), [])
        self.broker.request(subject, refused)  # published again by whoever holds the broker token
        self.assertEqual(self._restart(), [])
        self.store.put("k", {"v": 1, "state": "pending", "key": "k", "at": time.time()})
        self.assertEqual([r["state"] for r in self._restart()], ["pending"])

    def test_a_write_ahead_stored_late_is_still_older_than_its_refusal(self):
        first, written, second = threading.Event(), threading.Event(), threading.Event()
        self.addCleanup(second.set)
        lifecycle = bridge_lifecycle.Lifecycle(self.store)
        lifecycle._steps.put((first.wait, ()))  # the store is behind: pending() gives up and the dispatch is sent
        with mock.patch.object(lifecycle, "flush", return_value=False):
            lifecycle.pending("k", "c", _sent()["arguments"])
        lifecycle._steps.put((written.set, ()))
        lifecycle._steps.put((second.wait, ()))  # a crash here: the record is stored, its drop is not
        lifecycle.abandoned("k")  # Muse refused it
        first.set()
        self.assertTrue(written.wait(5))
        self.assertEqual(self._restart(), [])

    def test_a_refused_retry_does_not_end_the_accepted_dispatch_under_its_key(self):
        lifecycle, _, _ = self._accepted()
        lifecycle.abandoned("k")
        self.assertTrue(lifecycle.flush())
        self.assertEqual([r["state"] for r in self._restart()], ["accepted"])

    def test_records_are_unreadable_on_the_broker_and_only_the_bridge_can_add_one(self):
        record = {"v": 1, "state": "pending", "key": "k", "arguments": {"prompt": "a private prompt"}, "at": time.time()}
        self.store.put("k", record)
        ((seq, subject, blob),) = self.broker.messages
        self.assertNotIn(b"private prompt", blob)
        self.assertEqual(self.store.load(), [record])
        # A plain forged record, a tampered one and a copy on another subject are all ignored.
        # So is one that moves subject bytes into the nonce, which leaves the tag valid.
        cut = len(bridge_store.SUBJECT_PREFIX) + 1
        tail = subject[cut:].encode() + blob[1:17]
        shifted = blob[:1] + tail[:16] + blob[17:49] + tail[16:] + blob[49:]
        other = bridge_store.subject_for("other")
        self.broker.messages += [
            (seq + 1, other, json.dumps(record).encode()),
            (seq + 2, bridge_store.subject_for("tampered"), blob[:-1] + bytes([blob[-1] ^ 1])),
            (seq + 3, bridge_store.subject_for("moved"), blob),
            (seq + 4, subject[:cut], shifted),
        ]
        self.broker.seq = seq + 4
        self.assertEqual(self.store.load(), [record])
        self.assertEqual([m[1] for m in self.broker.messages], [subject])
        self.assertEqual(bridge_store.DispatchStore(self.broker, "another-token", self.notes).load(), [])

    def test_only_the_latest_record_of_a_dispatch_is_restored(self):
        # A stream created elsewhere without the per-subject limit keeps superseded records too.
        store = bridge_store.DispatchStore(_FakeBroker(per_subject=False), "bridge-token", self.notes)
        for state in ("pending", "accepted"):
            store.put("k", {"v": 1, "state": state, "key": "k", "at": time.time()})
        self.assertEqual([r["state"] for r in store.load()], ["accepted"])

    def test_a_sealed_record_published_again_later_is_not_replayed(self):
        self.store.put("k", {"v": 1, "state": "pending", "key": "k", "at": time.time()})
        ((_, subject, blob),) = self.broker.messages
        self.store.drop("k")
        self.broker.request(subject, blob)
        self.broker.stored_at[self.broker.seq] = time.time() + 3600
        self.assertEqual(self.store.load(), [])
        self.assertEqual(self.broker.messages, [])

    def test_removing_what_does_not_verify_keeps_the_record_beside_it(self):
        broker = _FakeBroker(per_subject=False)
        store = bridge_store.DispatchStore(broker, "bridge-token", self.notes)
        broker.request(bridge_store.subject_for("k"), b"garbage")
        store.put("k", {"v": 1, "state": "pending", "key": "k", "at": time.time()})
        self.assertEqual([r["state"] for r in store.load()], ["pending"])
        self.assertEqual([r["state"] for r in store.load()], ["pending"])

    def test_a_record_older_than_the_stream_keeps_is_ignored(self):
        self.store.put("old", {"v": 1, "state": "pending", "key": "old", "at": time.time() - bridge_store.MAX_AGE_S - 1})
        self.assertEqual(self.store.load(), [])


class RestartAgeTest(unittest.TestCase):
    def test_a_replayed_dispatch_keeps_its_original_age(self):
        store = _Store()
        first = time.time() - 60
        store.put("k", {"v": 1, "state": "pending", "key": "k", "correlation_id": "c", "arguments": {}, "at": first})
        lifecycle = bridge_lifecycle.Lifecycle(store)
        lifecycle.restore()
        lifecycle.pending("k", "c", {"prompt": "p"})
        self.assertEqual(store.records["k"]["at"], first)

    def test_a_new_attempt_does_not_inherit_an_expired_age(self):
        store = _Store()
        first = time.time() - bridge_store.MAX_AGE_S - 1
        store.put("k", {"v": 1, "state": "pending", "key": "k", "arguments": {}, "at": first})
        lifecycle = bridge_lifecycle.Lifecycle(store)
        lifecycle.restore()
        lifecycle.pending("k", "c", {"prompt": "p"})
        self.assertGreater(store.records["k"]["at"], first + bridge_store.MAX_AGE_S)


class _Substrate(BaseHTTPRequestHandler):
    statuses = []
    seen = []

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        type(self).seen.append((self.path, self.headers["Authorization"], json.loads(body)))
        self.send_response(type(self).statuses.pop(0) if type(self).statuses else 201)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *args):
        pass


class EmitterTest(unittest.TestCase):
    def setUp(self):
        _Substrate.statuses, _Substrate.seen = [], []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Substrate)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        previous = bridge_lifecycle._RETRY_DELAY_S
        bridge_lifecycle._RETRY_DELAY_S = 0
        self.addCleanup(setattr, bridge_lifecycle, "_RETRY_DELAY_S", previous)
        emitter = bridge_lifecycle.SubstrateEmitter(f"http://127.0.0.1:{self.server.server_address[1]}", "tok")
        self.lifecycle = bridge_lifecycle.Lifecycle(None, emitter)

    def test_a_server_error_is_retried_with_the_same_key_and_a_refusal_is_not(self):
        _Substrate.statuses = [500, 201, 400]
        self.lifecycle.accepted("d", _sent())
        self.lifecycle.claimed("d")
        self.assertTrue(self.lifecycle.drain(10))
        paths = [(path, auth) for path, auth, _ in _Substrate.seen]
        self.assertEqual(paths, [("/events", "Bearer tok")] * 3)
        keys = [body["idempotency_key"] for _, _, body in _Substrate.seen]
        self.assertEqual(keys[0], keys[1])
        self.assertEqual([body["payload"]["action"] for _, _, body in _Substrate.seen], ["dispatch", "dispatch", "claim"])


class UnsentEventTest(unittest.TestCase):
    def test_an_event_dropped_from_a_full_queue_is_logged_whole(self):
        previous = bridge_lifecycle._EVENT_QUEUE_MAX
        bridge_lifecycle._EVENT_QUEUE_MAX = 1
        self.addCleanup(setattr, bridge_lifecycle, "_EVENT_QUEUE_MAX", previous)
        sending, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        lifecycle = bridge_lifecycle.Lifecycle(None, lambda event: (sending.set(), release.wait(10)))
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            lifecycle.accepted("a", _sent(key="a"))
            self.assertTrue(sending.wait(5))  # the sender holds "a", so "b" fills the queue and "c" finds it full
            for dispatch_id in ("b", "c"):
                lifecycle.accepted(dispatch_id, _sent(key=dispatch_id))
            self.assertTrue(lifecycle.flush())
        self.assertIn('"dispatch_id": "c"', output.getvalue())


class BrokerDeadlineTest(unittest.TestCase):
    def test_a_trickling_broker_cannot_hold_a_request_past_its_timeout(self):
        listener = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(listener.close)
        stop = threading.Event()
        self.addCleanup(stop.set)

        def trickle():
            connection, _ = listener.accept()
            with connection:
                connection.sendall(b"INFO {}\r\n")
                while not stop.wait(0.05):
                    try:
                        connection.sendall(b"+")
                    except OSError:
                        return

        threading.Thread(target=trickle, daemon=True).start()
        client = bridge_store.NatsClient(f"nats://127.0.0.1:{listener.getsockname()[1]}", timeout_s=0.3)
        start = time.monotonic()
        with self.assertRaises((bridge_store.NatsError, OSError)):
            client.request("x", b"")
        self.assertLess(time.monotonic() - start, 2)


class AnswerTest(unittest.TestCase):
    def test_an_answer_that_is_not_http_is_retried(self):
        sent = []

        def emit(event):
            sent.append(event)
            if len(sent) == 1:
                raise http.client.BadStatusLine("garbage")

        previous = bridge_lifecycle._RETRY_DELAY_S
        bridge_lifecycle._RETRY_DELAY_S = 0
        self.addCleanup(setattr, bridge_lifecycle, "_RETRY_DELAY_S", previous)
        lifecycle = bridge_lifecycle.Lifecycle(None, emit)
        lifecycle.accepted("d", _sent())
        self.assertTrue(lifecycle.drain())
        self.assertEqual(len(sent), 2)


class LabelTest(unittest.TestCase):
    def test_caller_supplied_labels_cannot_break_a_summary(self):
        event = bridge_lifecycle.event_for("fail", "d\n1", {"tier": "ember\nsession provider dispatch completed: x"})
        self.assertNotIn("\n", event["summary"] + event["session_id"])


class ConfigTest(unittest.TestCase):
    def _url_file(self, url):
        with tempfile.NamedTemporaryFile("w", suffix=".url", delete=False) as handle:
            handle.write(url + "\n")
        self.addCleanup(os.unlink, handle.name)
        return handle.name

    def test_nothing_configured_means_no_lifecycle(self):
        self.assertIsNone(bridge_lifecycle.from_env("token", {}))

    def test_a_half_configured_non_loopback_or_unsealed_setup_refuses_to_start(self):
        with self.assertRaises(ValueError):
            bridge_lifecycle.from_env("token", {"BRIDGE_SUBSTRATE_URL": "http://127.0.0.1:1"})
        with self.assertRaises(ValueError) as raised:
            bridge_lifecycle.from_env("token", {"BRIDGE_NATS_URL_FILE": self._url_file("nats://broker-secret@broker.example:4222")})
        self.assertNotIn("broker-secret", str(raised.exception))
        with self.assertRaises(ValueError):
            bridge_lifecycle.from_env("", {"BRIDGE_NATS_URL_FILE": self._url_file("nats://127.0.0.1:4222")})
        # A name that only looks like a loopback address is not one.
        with self.assertRaises(ValueError):
            bridge_store.parse_url("nats://127.evil.example:4222")
        with self.assertRaises(ValueError):
            bridge_lifecycle.SubstrateEmitter("http://127.evil.example", "tok")


class RefusalTest(unittest.TestCase):
    def test_a_redirect_is_not_followed_with_the_token_and_the_event_is_logged_unsent(self):
        seen = []

        class Redirect(BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append(self.path)
                self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(302)
                self.send_header("Location", "/elsewhere")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_GET(self):
                seen.append(self.path)
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        emitter = bridge_lifecycle.SubstrateEmitter(f"http://127.0.0.1:{server.server_address[1]}", "tok")
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            lifecycle = bridge_lifecycle.Lifecycle(None, emitter)
            lifecycle.accepted("d", _sent())
            self.assertTrue(lifecycle.drain())
        self.assertEqual(seen, ["/events"])
        self.assertIn("HTTP 302", output.getvalue())

    def test_names_that_only_look_like_loopback_are_not(self):
        for host in ("127.evil.example", "127.0.0.1.evil.example", "localhost.evil.example"):
            self.assertFalse(bridge_store.is_loopback(host), host)
        with self.assertRaises(ValueError):
            bridge_lifecycle.SubstrateEmitter("http://127.0.0.1@127.evil.example", "tok")

    def test_a_token_that_cannot_be_a_header_value_refuses_to_start(self):
        for token in ("two words", "line\r\nbreak"):
            with self.assertRaises(ValueError):
                bridge_lifecycle.SubstrateEmitter("http://127.0.0.1:1", token)

    def test_ids_that_clean_alike_stay_two_events(self):
        first, second = (bridge_lifecycle.event_for("fail", dispatch_id, {}) for dispatch_id in ("a b", "a_b"))
        self.assertNotEqual(first["idempotency_key"], second["idempotency_key"])


class RestoreFaultTest(unittest.TestCase):
    def setUp(self):
        self.broker = _FakeBroker()
        self.notes = _notes_file(self)
        self.store = bridge_store.DispatchStore(self.broker, "bridge-token", self.notes)

    def test_a_pending_state_put_back_after_the_end_is_not_replayed(self):
        lifecycle = bridge_lifecycle.Lifecycle(self.store)
        lifecycle.pending("k", "c", {"prompt": "p"})
        ((_, subject, unsent),) = self.broker.messages
        lifecycle.accepted("d", _sent())
        lifecycle.finished("d", "COMPLETED")
        self.assertTrue(lifecycle.flush())
        self.broker.request(subject, unsent)
        self.assertEqual(self.store.load(), [])

    def test_one_failed_read_does_not_discard_the_queue(self):
        self.store.put("k", {"v": 1, "state": "pending", "key": "k", "at": time.time()})
        working, failures = self.broker.request, [OSError("reset")]

        def flaky(subject, payload):
            if ".MSG.GET." in subject and failures:
                raise failures.pop()
            return working(subject, payload)

        self.broker.request = flaky
        self.assertEqual([r["key"] for r in self.store.load()], ["k"])

    def test_a_sealed_record_without_a_key_does_not_discard_the_queue(self):
        self.store.put("bad", {"v": 1, "state": "pending", "at": time.time()})
        self.store.put("k", {"v": 1, "state": "pending", "key": "k", "at": time.time()})
        self.assertEqual([r["key"] for r in self.store.load()], ["k"])

    def test_a_malformed_sealed_record_does_not_discard_the_queue(self):
        good = {"v": 1, "state": "pending", "key": "k", "at": time.time()}
        bad = ["text", ["list"], {**good, "at": "soon"}, {**good, "key": 7}, {**good, "dispatch_id": 7},
               {**good, "sealed_at": "now"}, {**good, "state": "accepted", "dispatch_id": "d", "arguments": "p"}]
        for number, record in enumerate(bad):
            subject = bridge_store.subject_for(str(number))
            if isinstance(record, dict):
                record = {"sealed_at": time.time(), **record}
            self.broker.request(subject, self.store._seal(subject, record))
        self.store.put("k", good)
        self.assertEqual(self.store.load(), [good])

    def test_an_existing_notes_file_is_closed_to_others(self):
        os.chmod(self.notes, 0o644)
        bridge_store.DispatchStore(self.broker, "bridge-token", self.notes)
        self.assertEqual(os.stat(self.notes).st_mode & 0o777, 0o600)


class BrokerReplyTest(unittest.TestCase):
    def _client(self, serve):
        listener = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(listener.close)

        def run():
            connection, _ = listener.accept()
            with connection, connection.makefile("rb") as received:
                connection.sendall(b"INFO {}\r\n")
                received.readline()  # CONNECT
                inbox = received.readline().split()[1]  # SUB <inbox> 1
                received.readline()  # PUB
                received.readline()  # its empty payload
                serve(connection, inbox)

        threading.Thread(target=run, daemon=True).start()
        return bridge_store.NatsClient(f"nats://127.0.0.1:{listener.getsockname()[1]}")

    def test_a_reply_split_across_packets_is_read_whole(self):
        def serve(connection, inbox):
            connection.sendall(b"MSG " + inbox + b" 1 6\r\nabc")
            time.sleep(0.05)
            connection.sendall(b"def\r\n")

        self.assertEqual(self._client(serve).request("x", b""), b"abcdef")

    def test_a_message_for_another_subject_is_not_taken_as_the_reply(self):
        client = self._client(lambda connection, inbox: connection.sendall(b"MSG other 1 2\r\nhi\r\n"))
        with self.assertRaises(bridge_store.NatsError):
            client.request("x", b"")


class LoneStandbyTest(unittest.TestCase):
    def test_standby_without_the_sibling_modules_still_starts(self):
        # The Mac and Windows installs run a single copied standby.py.
        with tempfile.TemporaryDirectory() as folder:
            shutil.copy(pathlib.Path(__file__).resolve().parent / "standby.py", folder)
            run = subprocess.run([sys.executable, os.path.join(folder, "standby.py"), "--help"],
                                 capture_output=True, text=True, timeout=30, cwd=folder, env={})
        self.assertEqual(run.returncode, 0, run.stderr)


@unittest.skipUnless(os.environ.get("SUBSTRATE_TEST_NATS_URL"), "SUBSTRATE_TEST_NATS_URL is unset")
class BrokerStoreTest(unittest.TestCase):
    def test_one_current_record_per_key_survives_and_is_dropped(self):
        client = bridge_store.NatsClient(os.environ["SUBSTRATE_TEST_NATS_URL"])
        store = bridge_store.DispatchStore(client, "scratch-bridge-token", _notes_file(self))
        first, second = uuid.uuid4().hex, uuid.uuid4().hex
        for key, state in ((first, "pending"), (second, "pending"), (first, "accepted")):
            store.put(key, {"v": 1, "state": state, "key": key, "at": time.time()})
        mine = [(r["key"], r["state"]) for r in store.load() if r["key"] in (first, second)]
        self.assertEqual(sorted(mine), sorted([(first, "accepted"), (second, "pending")]))
        store.drop(first)
        store.drop(second)
        self.assertEqual([r for r in store.load() if r["key"] in (first, second)], [])


if __name__ == "__main__":
    unittest.main()
