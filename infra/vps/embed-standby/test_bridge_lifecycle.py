"""The dispatch lifecycle worker, its Substrate emitter and the JetStream store.

The store test runs only when SUBSTRATE_TEST_NATS_URL names a JetStream broker; it is skipped otherwise.
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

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

    def load(self):
        return list(self.records.values())


def _sent(key="k", surface="kanbanos"):
    return {"key": key, "correlation_id": "c", "arguments": {"prompt": "p", "tier": "ember", "tool_surface": surface}}


class LifecycleTest(unittest.TestCase):
    def setUp(self):
        self.store, self.events = _Store(), []
        self.lifecycle = bridge_lifecycle.Lifecycle(self.store, self.events.append)

    def test_a_retried_accept_after_a_claim_keeps_the_claim_and_emits_once(self):
        self.lifecycle.accepted("d", _sent())
        self.lifecycle.claimed("d")
        self.lifecycle.accepted("d", _sent())
        self.assertTrue(self.lifecycle.drain())
        record = self.store.records["k"]
        self.assertEqual((record["state"], record["claimed"], "arguments" in record), ("accepted", True, False))
        self.assertEqual([e["payload"]["action"] for e in self.events], ["dispatch", "claim"])

    def test_a_retry_of_an_accepted_dispatch_neither_regresses_nor_drops_its_record(self):
        self.lifecycle.accepted("d", _sent())
        self.assertTrue(self.lifecycle.drain())
        self.lifecycle.pending("k", "c", {"prompt": "p"})
        self.lifecycle.abandoned("k")
        self.assertTrue(self.lifecycle.drain())
        self.assertEqual(self.store.records["k"]["state"], "accepted")

    def test_failed_and_cancelled_dispatches_are_warnings(self):
        for dispatch_id, status in (("f", "FAILED"), ("x", "CANCELLED")):
            self.lifecycle.accepted(dispatch_id, _sent(key=dispatch_id, surface=""))
            self.lifecycle.finished(dispatch_id, status)
        self.assertTrue(self.lifecycle.drain())
        ends = [(e["payload"]["action"], e["kind"]) for e in self.events if e["payload"]["action"] != "dispatch"]
        self.assertEqual(ends, [("fail", "warning"), ("cancel", "warning")])
        self.assertEqual(self.store.records, {})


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


class ConfigTest(unittest.TestCase):
    def test_nothing_configured_means_no_lifecycle(self):
        self.assertIsNone(bridge_lifecycle.from_env({}))

    def test_a_half_configured_or_non_loopback_setup_refuses_to_start(self):
        with self.assertRaises(ValueError):
            bridge_lifecycle.from_env({"BRIDGE_SUBSTRATE_URL": "http://127.0.0.1:1"})
        with tempfile.NamedTemporaryFile("w", suffix=".url", delete=False) as handle:
            handle.write("nats://token@broker.example:4222\n")
        self.addCleanup(os.unlink, handle.name)
        with self.assertRaises(ValueError) as raised:
            bridge_lifecycle.from_env({"BRIDGE_NATS_URL_FILE": handle.name})
        self.assertNotIn("token", str(raised.exception))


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
        store = bridge_store.DispatchStore(bridge_store.NatsClient(os.environ["SUBSTRATE_TEST_NATS_URL"]))
        first, second = uuid.uuid4().hex, uuid.uuid4().hex
        store.put(first, {"v": 1, "state": "pending", "key": first})
        store.put(second, {"v": 1, "state": "pending", "key": second})
        store.put(first, {"v": 1, "state": "accepted", "key": first})
        mine = [(r["key"], r["state"]) for r in store.load() if r["key"] in (first, second)]
        self.assertEqual(sorted(mine), sorted([(first, "accepted"), (second, "pending")]))
        store.drop(first)
        store.drop(second)
        self.assertEqual([r for r in store.load() if r["key"] in (first, second)], [])


if __name__ == "__main__":
    unittest.main()
