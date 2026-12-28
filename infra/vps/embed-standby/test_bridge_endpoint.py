"""Option A bridge endpoint tests (stdlib only, loopback, no model load).

Run: python3 -m unittest test_bridge_endpoint -v
"""
import base64
import contextlib
import http.client
import json
import os
import select
import socket
import struct
import sys
import tempfile
import time
import threading
import unittest
import unittest.mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TOKEN = "test-bridge-token-0123456789"
with tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer") as _token_file:
    _token_file.write(TOKEN + "\n")
os.environ["BEARER_TOKEN_FILE"] = _token_file.name

import bridge_lifecycle  # noqa: E402
import standby  # noqa: E402


def _masked_frame(opcode: int, payload: bytes) -> bytes:
    mask = b"\x01\x02\x03\x04"
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    header = bytes([0x80 | opcode])
    if len(payload) < 126:
        header += bytes([0x80 | len(payload)])
    elif len(payload) < 65536:
        header += bytes([0x80 | 126]) + struct.pack("!H", len(payload))
    else:
        header += bytes([0x80 | 127]) + struct.pack("!Q", len(payload))
    return header + mask + masked


def _recv_exact(sock: socket.socket, length: int) -> bytes:
    data = b""
    while len(data) < length:
        chunk = sock.recv(length - len(data))
        if not chunk:
            break
        data += chunk
    return data


def _read_frame(sock: socket.socket):
    header = _recv_exact(sock, 2)
    if len(header) < 2:
        return None
    opcode = header[0] & 0x0F
    length = header[1] & 0x7F
    if length == 126:
        length = struct.unpack("!H", _recv_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _recv_exact(sock, 8))[0]
    return opcode, _recv_exact(sock, length)


def _send_json_frame(sock: socket.socket, message: dict) -> None:
    sock.sendall(_masked_frame(0x1, json.dumps(message).encode()))


def _read_json_frame(sock: socket.socket) -> dict:
    return json.loads(_read_frame(sock)[1].decode())


def _send_invoke_result(sock, invoke, body, status=202) -> None:
    _send_json_frame(sock, {
        "type": "invoke.result", "invoke_id": invoke["invoke_id"], "status": status, "body": body})


def _send_event(sock, dispatch_id, seq, event_class, payload) -> None:
    _send_json_frame(sock, {
        "type": "event", "dispatch_id": dispatch_id, "seq": seq,
        "class": event_class, "author": "bridge", "payload": payload, "ts": "2026-12-23T00:00:00Z"})


def _fulfil(sock, invoke, text="ok", dispatch_id="dispatch-1", terminal="COMPLETED") -> None:
    """Play the bridge side of one contract v1 dispatch, start to finish."""
    _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": dispatch_id})
    _send_event(sock, dispatch_id, 1, "message", {"text": text})
    _send_event(sock, dispatch_id, 2, "job.stage", {"status": terminal})


def _message_texts(payload: dict) -> list:
    return [e["payload"]["text"] for e in payload["events"] if e["class"] == "message"]


class _RecordingStore:
    """The durable store as the lifecycle uses it, keeping every write in order."""

    def __init__(self, records=()):
        self.records = {record["key"]: record for record in records}
        self.writes = []

    def put(self, key, record):
        self.records[key] = dict(record)
        self.writes.append((record["state"], "prompt" in record.get("arguments", {})))

    def drop(self, key):
        self.records.pop(key, None)
        self.writes.append(("drop", False))

    def note(self, what, dispatch_id):
        pass

    def load(self):
        return [dict(record) for record in self.records.values()]


class BridgeEndpointTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = standby.ThreadingHTTPServer(("127.0.0.1", 0), standby.StandbyHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def _wait_no_live_bridge(self, timeout=5):
        # A prior test's handler may not have run its finally block yet;
        # poll briefly, then force-clear so no test inherits global state.
        deadline = threading.Event()
        for _ in range(int(timeout * 20)):
            with standby._BRIDGE_STATE_LOCK:
                if standby._BRIDGE_LIVE.get("wfile") is None:
                    break
            deadline.wait(0.05)
        self._reset_bridge_state()

    def _reset_bridge_state(self):
        with standby._BRIDGE_STATE_LOCK:
            standby._BRIDGE_LIVE["wfile"] = None
            standby._BRIDGE_LIVE["send_lock"] = None
            standby._BRIDGE_LIVE["sock"] = None
            standby._BRIDGE_UNCLAIMED_EVENTS.clear()
            standby._BRIDGE_INVOKE_PENDING.clear()
            standby._BRIDGE_EVENT_BUFFERS.clear()
            standby._DRIVER_HANDOFFS.clear()
            standby._BRIDGE_POISONED_LOCKS.clear()

    def setUp(self):
        self._socks = []
        self._wait_no_live_bridge()
        self._prev_dispatch_timeout = os.environ.get("BRIDGE_DISPATCH_TIMEOUT_S")
        self._prev_send_timeout = os.environ.get("BRIDGE_SEND_TIMEOUT_S")
        self._prev_event_timeout = os.environ.get("BRIDGE_EVENT_TIMEOUT_S")
        # The production default (240 s) would outlive the HTTP client if a
        # terminal event went missing; fail such a test in seconds instead.
        os.environ["BRIDGE_EVENT_TIMEOUT_S"] = "5"

    def tearDown(self):
        for sock in self._socks:
            sock.close()
        # Drain any background dispatch/reader threads from this test
        # BEFORE restoring the timeout env vars they re-read per call,
        # so a lingering thread cannot observe the next test's values.
        self._wait_no_live_bridge()
        for name, prev in (
            ("BRIDGE_DISPATCH_TIMEOUT_S", self._prev_dispatch_timeout),
            ("BRIDGE_SEND_TIMEOUT_S", self._prev_send_timeout),
            ("BRIDGE_EVENT_TIMEOUT_S", self._prev_event_timeout),
        ):
            if prev is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = prev

    def _connect(self):
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        key = base64.b64encode(b"0123456789abcdef").decode()
        req = (
            "GET /bridge/v1 HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{self.port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "Sec-WebSocket-Protocol: kanbanos-bridge.v1\r\n"
            "\r\n"
        )
        sock.sendall(req.encode())
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = sock.recv(4096)
            if not chunk:
                break
            response += chunk
        return sock, response.decode("latin1")

    def _hello(self, sock, auth):
        sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": auth}).encode()))
        return _read_frame(sock)

    def test_bare_upgrade_accepted_with_subprotocol(self):
        sock, response = self._connect()
        try:
            self.assertTrue(response.startswith("HTTP/1.1 101"), response)
            self.assertIn("Sec-WebSocket-Protocol: kanbanos-bridge.v1", response)
        finally:
            sock.close()

    def test_wrong_token_hello_refused_1008(self):
        sock, _ = self._connect()
        try:
            opcode, payload = self._hello(sock, "wrong-token")
            self.assertEqual(opcode, 0x8)
            self.assertEqual(struct.unpack("!H", payload[:2])[0], 1008)
            self.assertNotIn(b"wrong-token", payload)
        finally:
            sock.close()

    def test_correct_token_hello_acknowledged_despite_whitespace(self):
        sock, _ = self._connect()
        try:
            opcode, payload = self._hello(sock, f"  {TOKEN}\n")
            self.assertEqual(opcode, 0x1)
            ack = json.loads(payload.decode())
            self.assertEqual(ack["type"], "link.hello.ack")
            self.assertTrue(ack["accepted"])
        finally:
            sock.close()

    def test_ping_pong_after_hello(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            sock.sendall(_masked_frame(0x9, b"ping-1"))
            opcode, payload = _read_frame(sock)
            self.assertEqual(opcode, 0xA)
            self.assertEqual(payload, b"ping-1")
        finally:
            sock.close()

    def test_kill_switch_refuses_even_correct_hello(self):
        os.environ["BRIDGE_KILL_SWITCH"] = "1"
        try:
            sock, _ = self._connect()
            try:
                opcode, payload = self._hello(sock, TOKEN)
                self.assertEqual(opcode, 0x8)
                self.assertEqual(struct.unpack("!H", payload[:2])[0], 1008)
            finally:
                sock.close()
        finally:
            del os.environ["BRIDGE_KILL_SWITCH"]

    def test_stripped_bridge_path_accepted_when_strip_prefix_set(self):
        os.environ["BRIDGE_STRIP_PREFIX"] = "/bridge"
        try:
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
                key = base64.b64encode(b"0123456789abcdef").decode()
                sock.sendall(
                    (
                        "GET /v1 HTTP/1.1\r\n"
                        f"Host: 127.0.0.1:{self.port}\r\n"
                        "Upgrade: websocket\r\n"
                        "Connection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\n"
                        "Sec-WebSocket-Version: 13\r\n"
                        "\r\n"
                    ).encode()
                )
                response = sock.recv(4096).decode("latin1")
                self.assertTrue(response.startswith("HTTP/1.1 101"), response)
        finally:
            del os.environ["BRIDGE_STRIP_PREFIX"]

    def test_blanket_gate_still_applies_to_other_routes(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
            sock.sendall(b"GET /health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            response = sock.recv(4096).decode("latin1")
            self.assertTrue(response.startswith("HTTP/1.1 401"), response)

    def test_bridge_path_without_upgrade_is_426(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
            sock.sendall(b"GET /bridge/v1 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            response = sock.recv(4096).decode("latin1")
            self.assertTrue(response.startswith("HTTP/1.1 426"), response)


    def _post_dispatch_raw(self, prompt="Hello World", auth=True):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = f"Bearer {TOKEN}"
        try:
            conn.request("POST", "/bridge/dispatch", body=json.dumps({"prompt": prompt}), headers=headers)
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def _post_dispatch(self, prompt="Hello World", auth=True):
        status, raw = self._post_dispatch_raw(prompt=prompt, auth=auth)
        return status, json.loads(raw.decode() or "{}")

    def _start_dispatch(self, prompt="Hello World"):
        """POST in the background; _finish_dispatch returns its (status, payload)."""
        result = {}
        thread = threading.Thread(
            target=lambda: result.__setitem__("value", self._post_dispatch(prompt=prompt)), daemon=True)
        thread.start()
        return thread, result

    def _finish_dispatch(self, pending):
        thread, result = pending
        thread.join(timeout=10)
        self.assertFalse(thread.is_alive(), "dispatch did not return")
        self.assertIn("value", result, "dispatch raised instead of returning")
        return result["value"]

    def _read_invoke(self, sock):
        opcode, payload = _read_frame(sock)
        self.assertEqual(opcode, 0x1)
        invoke = json.loads(payload.decode())
        self.assertEqual(invoke["type"], "invoke")
        self.assertTrue(invoke["invoke_id"])
        return invoke

    def test_a_dispatch_without_live_bridge_returns_503(self):
        status, payload = self._post_dispatch()
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"error": "no live bridge"})

    def test_dispatch_requires_bearer(self):
        status, _payload = self._post_dispatch(auth=False)
        self.assertEqual(status, 401)

    def test_dispatch_round_trip_correlates_reply_by_id(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            self.assertEqual((invoke["method"], invoke["path"]), ("POST", "/dispatch"))
            self.assertEqual(invoke["body"]["contract_version"], "1.0.0")
            self.assertEqual(invoke["body"]["tool"], "session.dispatch")
            self.assertTrue(invoke["body"]["correlation_id"])
            self.assertTrue(invoke["body"]["idempotency_key"])
            self.assertEqual(invoke["body"]["arguments"]["prompt"], "Hello World")
            self.assertEqual(invoke["body"]["arguments"]["tier"], "ember")
            # A result for some other invoke is not consumed.
            _send_invoke_result(sock, {"invoke_id": "not-this-one"}, {"dispatch_id": "spoofed"})
            self.assertEqual(_read_json_frame(sock)["type"], "link.received")
            # Events for some other dispatch, even terminal, are not ours.
            _send_event(sock, "someone-else", 1, "message", {"text": "spoofed"})
            _send_event(sock, "someone-else", 2, "job.stage", {"status": "FAILED"})
            _fulfil(sock, invoke, text="Hello World received", dispatch_id="minted-1")
            status, payload = self._finish_dispatch(pending)
            self.assertEqual(status, 200)
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["invoke_id"], invoke["invoke_id"])
            self.assertEqual(payload["dispatch_id"], "minted-1")
            self.assertEqual(payload["terminal_status"], "COMPLETED")
            self.assertEqual(_message_texts(payload), ["Hello World received"])
            self.assertEqual([e["seq"] for e in payload["events"]], [1, 2])
            with standby._BRIDGE_STATE_LOCK:
                self.assertEqual(standby._BRIDGE_INVOKE_PENDING, {})
        finally:
            sock.close()

    def test_events_arriving_before_invoke_result_are_kept(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            _send_event(sock, "early-1", 1, "message", {"text": "early"})
            _send_event(sock, "early-1", 2, "job.stage", {"status": "COMPLETED"})
            _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": "early-1"})
            status, payload = self._finish_dispatch(pending)
            self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
            self.assertEqual(_message_texts(payload), ["early"])
        finally:
            sock.close()

    def test_event_deadline_reports_stage_reached_not_completion(self):
        os.environ["BRIDGE_EVENT_TIMEOUT_S"] = "0.5"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            # Event first, so it is buffered before the deadline can start.
            _send_event(sock, "slow-1", 1, "job.stage", {"status": "RUNNING"})
            _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": "slow-1"})
            status, payload = self._finish_dispatch(pending)
            self.assertEqual(status, 200)  # accepted and still running, never cancelled
            self.assertIsNone(payload["terminal_status"])
            self.assertEqual([e["payload"]["status"] for e in payload["events"]], ["RUNNING"])
        finally:
            sock.close()

    def test_dispatch_without_reply_times_out_504(self):
        # BRIDGE_DISPATCH_TIMEOUT_S is restored by tearDown even on failure.
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "1"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            self.assertEqual(
                self._finish_dispatch(pending),
                (504, {"error": "invoke timeout", "invoke_id": invoke["invoke_id"]}))
            with standby._BRIDGE_STATE_LOCK:
                self.assertEqual(standby._BRIDGE_INVOKE_PENDING, {})
            # A result landing after the deadline is not consumed.
            _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": "late"})
            self.assertEqual(_read_json_frame(sock)["type"], "link.received")
        finally:
            sock.close()

    def test_wrong_type_reply_does_not_satisfy_dispatch(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "5"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            invoke_id = invoke["invoke_id"]
            body = {"outcome": "accepted", "dispatch_id": "spoofed"}
            for wrong in (
                {"type": "link.received", "invoke_id": invoke_id, "body": body},
                {"type": "invoke", "invoke_id": invoke_id, "body": body},
                {"type": "invoke.result", "id": invoke_id, "body": body},
                {"type": "invoke.result", "invoke_id": [invoke_id], "body": body},
                # The pre-v1 reply shape must not satisfy a v1 invoke.
                {"type": "link.dispatch.result", "id": invoke_id, "text": "spoofed", "ok": True},
            ):
                _send_json_frame(sock, wrong)
                # Not consumed: ordinary ack.
                self.assertEqual(_read_json_frame(sock)["type"], "link.received", wrong)
                self.assertTrue(pending[0].is_alive(), wrong)
            _fulfil(sock, invoke, text="real")
            status, payload = self._finish_dispatch(pending)
            self.assertEqual(status, 200)
            self.assertEqual(payload["dispatch_id"], "dispatch-1")
            self.assertEqual(_message_texts(payload), ["real"])
        finally:
            sock.close()

    def test_disconnect_fails_pending_dispatch_503(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "5"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            result = {}

            def post():
                result["status"], result["payload"] = self._post_dispatch()

            thread = threading.Thread(target=post)
            thread.start()
            self._read_invoke(sock)
            sock.close()
            thread.join(timeout=10)
            self.assertEqual(result["status"], 503)
        finally:
            sock.close()


    def test_two_concurrent_dispatches_correlate_by_id(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = {prompt: self._start_dispatch(prompt) for prompt in ("one", "two")}
            invokes = [self._read_invoke(sock) for _ in range(2)]
            self.assertNotEqual(invokes[0]["invoke_id"], invokes[1]["invoke_id"])
            by_prompt = {i["body"]["arguments"]["prompt"]: i for i in reversed(invokes)}
            self.assertEqual(set(by_prompt), {"one", "two"})
            # Accept out of order, then interleave the two event streams.
            for prompt, invoke in by_prompt.items():
                _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": f"d-{prompt}"})
            for prompt in by_prompt:
                _send_event(sock, f"d-{prompt}", 1, "message", {"text": f"reply-{prompt}"})
            for prompt in by_prompt:
                _send_event(sock, f"d-{prompt}", 2, "job.stage", {"status": "COMPLETED"})
            for prompt, invoke in by_prompt.items():
                status, payload = self._finish_dispatch(pending[prompt])
                self.assertEqual(status, 200)
                self.assertEqual(payload["invoke_id"], invoke["invoke_id"])
                self.assertEqual(payload["dispatch_id"], f"d-{prompt}")
                self.assertEqual(_message_texts(payload), [f"reply-{prompt}"])
                self.assertEqual(payload["terminal_status"], "COMPLETED")
        finally:
            sock.close()

    def test_dispatch_result_on_other_connection_ignored(self):
        sock_a, _ = self._connect()
        sock_b = None
        try:
            self._hello(sock_a, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock_a)
            sock_b, _ = self._connect()
            self._hello(sock_b, TOKEN)
            # Valid invoke_id on the WRONG connection must not satisfy the dispatch.
            _send_invoke_result(sock_b, invoke, {"outcome": "accepted", "dispatch_id": "spoofed"})
            self.assertEqual(_read_json_frame(sock_b)["type"], "link.received")
            self.assertTrue(pending[0].is_alive())
            _fulfil(sock_a, invoke, text="real", dispatch_id="genuine")
            status, payload = self._finish_dispatch(pending)
            self.assertEqual(status, 200)
            self.assertEqual(payload["dispatch_id"], "genuine")
            self.assertEqual(_message_texts(payload), ["real"])
        finally:
            sock_a.close()
            if sock_b is not None:
                sock_b.close()

    def test_bridge_write_failure_returns_503(self):
        class BrokenWfile:
            def write(self, data):
                raise OSError("broken pipe")

            def flush(self):
                raise OSError("broken pipe")

        fake = BrokenWfile()
        with standby._BRIDGE_STATE_LOCK:
            standby._BRIDGE_LIVE["wfile"] = fake
            standby._BRIDGE_LIVE["send_lock"] = threading.Lock()
            standby._BRIDGE_LIVE["sock"] = None
        try:
            status, payload = standby._bridge_dispatch("hi")
            self.assertEqual((status, payload), (503, {"error": "bridge write failed"}))
            with standby._BRIDGE_STATE_LOCK:
                self.assertIsNone(standby._BRIDGE_LIVE["wfile"])
                self.assertEqual(standby._BRIDGE_INVOKE_PENDING, {})
        finally:
            self._reset_bridge_state()

    def test_dispatch_send_lock_timeout_returns_503(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        held = threading.Lock()
        held.acquire()
        try:
            with standby._BRIDGE_STATE_LOCK:
                standby._BRIDGE_LIVE["wfile"] = object()
                standby._BRIDGE_LIVE["send_lock"] = held
                standby._BRIDGE_LIVE["sock"] = None
            status, payload = standby._bridge_dispatch("hi")
            self.assertEqual((status, payload), (503, {"error": "bridge write failed"}))
        finally:
            held.release()
            self._reset_bridge_state()

    def test_repeat_hello_reuses_live_send_lock(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                lock_before = standby._BRIDGE_LIVE["send_lock"]
            self.assertIsNotNone(lock_before)
            sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": TOKEN}).encode()))
            opcode, payload = _read_frame(sock)
            # Post-greet hello is an ordinary frame, not a re-auth/ack.
            ack = json.loads(payload.decode())
            self.assertEqual(ack["type"], "link.received")
            self.assertTrue(ack["accepted"])
            with standby._BRIDGE_STATE_LOCK:
                self.assertIs(standby._BRIDGE_LIVE["send_lock"], lock_before)
            # Dispatch still round-trips on the reused lock.
            pending = self._start_dispatch()
            _fulfil(sock, self._read_invoke(sock))
            status, payload = self._finish_dispatch(pending)
            self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
            with standby._BRIDGE_STATE_LOCK:
                self.assertIs(standby._BRIDGE_LIVE["send_lock"], lock_before)
        finally:
            sock.close()

    def test_invalid_dispatch_reply_rejected_502(self):
        # An acceptance must carry a usable dispatch_id in an object body;
        # nothing else may be reported to the caller as a success.
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            bad_bodies = [
                None,
                "looks fine",
                ["looks fine"],
                {},
                {"error": "boom"},
                {"text": "looks fine", "ok": True},  # pre-v1 reply fields, no dispatch_id
                {"outcome": "accepted"},
                {"outcome": "accepted", "dispatch_id": None},
                {"outcome": "accepted", "dispatch_id": ""},
                {"outcome": "accepted", "dispatch_id": 42},
                {"outcome": "accepted", "dispatch_id": True},
                {"outcome": "accepted", "dispatch_id": ["d-1"]},
                {"outcome": "accepted", "dispatch_id": {"id": "d-1"}},
            ]
            for bad in bad_bodies:
                with self.subTest(body=bad):
                    pending = self._start_dispatch()
                    invoke = self._read_invoke(sock)
                    _send_invoke_result(sock, invoke, bad)
                    status, payload = self._finish_dispatch(pending)
                    self.assertEqual(status, 502)
                    self.assertEqual(payload["error"], "invalid invoke result")
                    self.assertEqual(payload["invoke_id"], invoke["invoke_id"])
                    self.assertNotIn("ok", payload)
                    self.assertNotIn("dispatch_id", payload)
            with standby._BRIDGE_STATE_LOCK:
                self.assertEqual(standby._BRIDGE_INVOKE_PENDING, {})
                self.assertEqual(standby._BRIDGE_EVENT_BUFFERS, {})
        finally:
            sock.close()

    def test_oversize_reply_frame_fails_dispatch_503(self):
        # A frame over WS_MAX_FRAME_BYTES is refused from its header alone:
        # the connection drops and the pending dispatch fails promptly.
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            sock.sendall(bytes([0x81, 0x80 | 127]) + struct.pack("!Q", standby.WS_MAX_FRAME_BYTES + 1))
            self.assertEqual(
                self._finish_dispatch(pending),
                (503, {"error": "no live bridge", "invoke_id": invoke["invoke_id"]}))
        finally:
            sock.close()

    def test_control_characters_in_reply_never_reach_caller(self):
        # Stripped from the text, and no raw control byte on the wire either.
        text = "bad\x00text \x1b[31mred\x7f\r\nX-Injected: 1"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            result = {}
            thread = threading.Thread(
                target=lambda: result.__setitem__("value", self._post_dispatch_raw()), daemon=True)
            thread.start()
            _fulfil(sock, self._read_invoke(sock), text=text)
            status, raw = self._finish_dispatch((thread, result))
            self.assertEqual(status, 200)
            self.assertEqual([b for b in raw if b < 0x20 or b == 0x7F], [])
            self.assertEqual(_message_texts(json.loads(raw.decode())), ["badtext [31mred\r\nX-Injected: 1"])
        finally:
            sock.close()


    def test_dispatch_ok_false_is_failure_not_success(self):
        # v1 spells "ok: false" as outcome "refused": the bridge's own HTTP
        # error status is passed on, and an unusable one becomes 502.
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            for sent, expected in ((409, 409), (503, 503), (None, 502), ("409", 502), (99, 502), (600, 502)):
                with self.subTest(status=sent):
                    pending = self._start_dispatch()
                    invoke = self._read_invoke(sock)
                    # A dispatch_id beside a refusal must not turn it into success.
                    _send_invoke_result(sock, invoke, {
                        "outcome": "refused", "error_code": "NOPE", "detail": "nope",
                        "dispatch_id": "ignored"}, status=sent)
                    status, payload = self._finish_dispatch(pending)
                    self.assertEqual(status, expected)
                    self.assertIs(payload["ok"], False)
                    self.assertEqual((payload["error"], payload["detail"]), ("NOPE", "nope"))
                    self.assertEqual(payload["invoke_id"], invoke["invoke_id"])
                    self.assertNotIn("terminal_status", payload)
        finally:
            sock.close()

    def test_unsuccessful_terminal_stage_is_reported_to_caller(self):
        # Accepted but not completed: terminal_status is the caller's signal
        # and must carry the real outcome, never COMPLETED.
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            for terminal in ("FAILED", "CANCELLED"):
                with self.subTest(terminal=terminal):
                    pending = self._start_dispatch()
                    _fulfil(sock, self._read_invoke(sock), dispatch_id=f"d-{terminal}", terminal=terminal)
                    _status, payload = self._finish_dispatch(pending)
                    self.assertEqual(payload["terminal_status"], terminal)
        finally:
            sock.close()

    def test_oversize_prompt_rejected_and_boundary_allowed(self):
        status, payload = self._post_dispatch(prompt="x" * (standby.BRIDGE_PROMPT_MAX_BYTES + 1))
        self.assertEqual((status, payload), (400, {"error": "prompt too large"}))
        status, _ = self._post_dispatch(prompt="x" * standby.BRIDGE_PROMPT_MAX_BYTES)
        self.assertEqual(status, 503)  # passes validation, no live bridge

    def test_try_send_frame_does_not_mutate_socket_timeout(self):
        class RecordingSock:
            def __init__(self):
                self.settimeout_calls = []

            def gettimeout(self):
                return 7

            def settimeout(self, value):
                self.settimeout_calls.append(value)

        fake_sock = RecordingSock()
        a, b = socket.socketpair()
        try:
            a.settimeout(7)
            wfile = a.makefile("wb")
            try:
                self.assertTrue(standby._try_send_frame(wfile, threading.Lock(), 0x1, b"hi", fake_sock))
            finally:
                wfile.close()
            self.assertEqual(fake_sock.settimeout_calls, [])
            self.assertEqual(a.gettimeout(), 7)
        finally:
            a.close()
            b.close()

    def test_dispatch_send_does_not_hold_bridge_state_lock(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "0.5"
        entered = threading.Event()
        release = threading.Event()

        class BlockingWfile:
            def write(self, data):
                entered.set()
                release.wait(timeout=5)

            def flush(self):
                pass

        with standby._BRIDGE_STATE_LOCK:
            standby._BRIDGE_LIVE["wfile"] = BlockingWfile()
            standby._BRIDGE_LIVE["send_lock"] = threading.Lock()
            standby._BRIDGE_LIVE["sock"] = None
        result = {}
        thread = threading.Thread(target=lambda: result.__setitem__("value", standby._bridge_dispatch("hi")))
        thread.start()
        try:
            self.assertTrue(entered.wait(timeout=5))
            acquired = standby._BRIDGE_STATE_LOCK.acquire(timeout=1)
            try:
                self.assertTrue(acquired)
            finally:
                if acquired:
                    standby._BRIDGE_STATE_LOCK.release()
        finally:
            release.set()
            thread.join(timeout=5)
            self._reset_bridge_state()
        self.assertEqual(result["value"][0], 504)

    def test_hello_ack_precedes_dispatch_during_handshake(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "5"
        ack_entered = threading.Event()
        ack_release = threading.Event()
        real_send = standby._ws_send_frame

        def blocking_send(wfile, opcode, payload):
            if b"link.hello.ack" in payload:
                ack_entered.set()
                ack_release.wait(timeout=5)
            return real_send(wfile, opcode, payload)

        standby._ws_send_frame = blocking_send
        sock, _ = self._connect()
        pending = None
        try:
            sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": TOKEN}).encode()))
            self.assertTrue(ack_entered.wait(timeout=5))
            pending = self._start_dispatch()
            threading.Event().wait(0.3)  # let dispatch contend for send_lock mid-ack
            ack_release.set()
            first = json.loads(_read_frame(sock)[1].decode())
            self.assertEqual(first["type"], "link.hello.ack")
            _fulfil(sock, self._read_invoke(sock))
            status, payload = self._finish_dispatch(pending)
            self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
        finally:
            ack_release.set()
            standby._ws_send_frame = real_send
            sock.close()
            if pending is not None:
                pending[0].join(timeout=10)

    def test_repeat_hello_wrong_auth_is_ordinary_frame_not_close(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                live_send_lock = standby._BRIDGE_LIVE["send_lock"]
            self.assertTrue(live_send_lock.acquire(timeout=5))
            try:
                sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": "wrong"}).encode()))
                readable, _, _ = select.select([sock], [], [], 0.3)
                self.assertEqual(readable, [])  # close waits for send_lock, never interleaves unlocked
            finally:
                live_send_lock.release()
            opcode, payload = _read_frame(sock)
            # Wrong-auth repeat hello post-greet: ordinary frame, no 1008.
            self.assertEqual(opcode, 0x1)
            self.assertEqual(json.loads(payload.decode())["type"], "link.received")
        finally:
            sock.close()

    def test_dispatch_reply_text_at_max_bytes_accepted(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            pending = self._start_dispatch()
            text = "x" * standby.BRIDGE_REPLY_MAX_BYTES
            _fulfil(sock, self._read_invoke(sock), text=text)
            status, payload = self._finish_dispatch(pending)
            self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
            self.assertEqual(_message_texts(payload), [text])
        finally:
            sock.close()

    def test_bridge_dispatch_timeout_sanity(self):
        for raw, expected in (("0", 30.0), ("-5", 30.0), ("abc", 30.0), ("inf", 30.0),
                              ("99999", 120.0), ("0.5", 0.5), ("2", 2.0)):
            os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = raw
            self.assertEqual(standby._bridge_dispatch_timeout_s(), expected, raw)
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "nan"
        self.assertEqual(standby._bridge_send_timeout_s(), 5.0)
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "99999"
        self.assertEqual(standby._bridge_send_timeout_s(), 30.0)

    def test_try_send_frame_stuck_write_times_out_and_releases_lock(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        release = threading.Event()

        class BlockingWfile:
            def write(self, data):
                release.wait(timeout=5)

            def flush(self):
                pass

        lock = threading.Lock()
        start = time.monotonic()
        try:
            sent = standby._try_send_frame(BlockingWfile(), lock, 0x1, b"x", None)
        finally:
            release.set()
        self.assertFalse(sent)
        self.assertLess(time.monotonic() - start, 3)
        self.assertTrue(lock.acquire(timeout=1))
        lock.release()

    def test_stuck_write_timeout_poisons_lock_no_interleave(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        release = threading.Event()
        writes = []

        class BlockingWfile:
            def write(self, data):
                writes.append(data)
                release.wait(timeout=5)

            def flush(self):
                pass

        lock = threading.Lock()
        wfile = BlockingWfile()
        try:
            self.assertFalse(standby._try_send_frame(wfile, lock, 0x1, b"first", None))
            # While the first writer is still blocked, a second send must
            # fail without writing (no interleaved/split frame).
            self.assertFalse(standby._try_send_frame(wfile, lock, 0x1, b"second", None))
            self.assertEqual(len(writes), 1)
        finally:
            release.set()
        self.assertTrue(lock.acquire(timeout=2))
        lock.release()

    def test_dispatch_stuck_write_failure_clears_live_bridge(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        release = threading.Event()
        writes = []

        class BlockingWfile:
            def write(self, data):
                writes.append(data)
                release.wait(timeout=5)

            def flush(self):
                pass

        with standby._BRIDGE_STATE_LOCK:
            standby._BRIDGE_LIVE["wfile"] = BlockingWfile()
            standby._BRIDGE_LIVE["send_lock"] = threading.Lock()
            standby._BRIDGE_LIVE["sock"] = None
        try:
            status, payload = standby._bridge_dispatch("hi")
            self.assertEqual((status, payload), (503, {"error": "bridge write failed"}))
            with standby._BRIDGE_STATE_LOCK:
                self.assertIsNone(standby._BRIDGE_LIVE["wfile"])
                self.assertEqual(standby._BRIDGE_INVOKE_PENDING, {})
            status, payload = standby._bridge_dispatch("hi")
            self.assertEqual((status, payload), (503, {"error": "no live bridge"}))
            self.assertEqual(len(writes), 1)
        finally:
            release.set()
            self._reset_bridge_state()

    def test_stray_hello_lock_timeout_keeps_reader_alive(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                live_lock = standby._BRIDGE_LIVE["send_lock"]
            self.assertTrue(live_lock.acquire(timeout=5))
            try:
                sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": "wrong"}).encode()))
                time.sleep(0.6)  # beyond send timeout: ack dropped, reader survives
            finally:
                live_lock.release()
            sock.sendall(_masked_frame(0x9, b"ping-2"))
            opcode, payload = _read_frame(sock)
            self.assertEqual((opcode, payload), (0xA, b"ping-2"))
        finally:
            sock.close()

    def test_ping_pong_survives_send_lock_contention(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                live_lock = standby._BRIDGE_LIVE["send_lock"]
            self.assertTrue(live_lock.acquire(timeout=5))
            try:
                sock.sendall(_masked_frame(0x9, b"ping-contended"))
                time.sleep(0.6)  # beyond send timeout: pong dropped, reader survives
            finally:
                live_lock.release()
            sock.sendall(_masked_frame(0x9, b"ping-3"))
            opcode, payload = _read_frame(sock)
            self.assertEqual((opcode, payload), (0xA, b"ping-3"))
        finally:
            sock.close()

    def test_poison_during_dispatch_wait_fails_promptly_and_prunes(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "5"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                wfile = standby._BRIDGE_LIVE["wfile"]
                send_lock = standby._BRIDGE_LIVE["send_lock"]
            result = {}
            thread = threading.Thread(target=lambda: result.__setitem__("value", self._post_dispatch()))
            thread.start()
            self._read_invoke(sock)  # invoke sent, now waiting on its result
            standby._poison_bridge_connection(wfile, send_lock)
            thread.join(timeout=10)
            self.assertEqual(result["value"][0], 503)
        finally:
            sock.close()
        # Disconnect cleanup prunes the poisoned lock (no unbounded leak).
        for _ in range(40):
            with standby._BRIDGE_STATE_LOCK:
                if send_lock not in standby._BRIDGE_POISONED_LOCKS:
                    break
            time.sleep(0.05)
        with standby._BRIDGE_STATE_LOCK:
            self.assertNotIn(send_lock, standby._BRIDGE_POISONED_LOCKS)

    def test_poison_with_socket_fails_pending_dispatch_promptly(self):
        # Every production caller passes the socket: shutting it down wakes
        # the reader, whose cleanup must fail the waiting dispatch at once.
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            with standby._BRIDGE_STATE_LOCK:
                live = dict(standby._BRIDGE_LIVE)
            pending = self._start_dispatch()
            invoke = self._read_invoke(sock)
            start = time.monotonic()
            standby._poison_bridge_connection(live["wfile"], live["send_lock"], live["sock"])
            self.assertEqual(
                self._finish_dispatch(pending),
                (503, {"error": "no live bridge", "invoke_id": invoke["invoke_id"]}))
            self.assertLess(time.monotonic() - start, 3)  # default dispatch timeout is 30 s
        finally:
            sock.close()

    def test_poison_laid_mid_write_survives_successful_send(self):
        # External poison landing during a healthy write must not be
        # pruned by that writer's finally, or a later send on the same
        # connection would resurrect the dead lock and write again.
        lock = threading.Lock()

        class PoisoningWfile:
            def __init__(self, send_lock):
                self.send_lock = send_lock
                self.writes = 0

            def write(self, data):
                self.writes += 1
                standby._poison_bridge_connection(self, self.send_lock)

            def flush(self):
                pass

        wfile = PoisoningWfile(lock)
        try:
            self.assertTrue(standby._try_send_frame(wfile, lock, 0x1, b"hi", None))
            self.assertTrue(standby._is_lock_poisoned(lock))
            self.assertFalse(standby._try_send_frame(wfile, lock, 0x1, b"again", None))
            self.assertEqual(wfile.writes, 1)
        finally:
            standby._discard_poisoned_lock(lock)

    def test_in_lock_poisoned_check_does_not_discard_poison(self):
        # Poison present at the in-lock check: the finally releases the
        # lock but must keep the poison entry (disconnect prunes it).
        lock = threading.Lock()
        wfile = object()
        standby._poison_bridge_connection(wfile, lock)
        real_check = standby._is_lock_poisoned
        calls = []

        def fake_check(send_lock):
            calls.append(send_lock)
            # Miss poison at the pre-acquire checks, see it in-lock.
            return False if len(calls) <= 2 else real_check(send_lock)

        standby._is_lock_poisoned = fake_check
        try:
            self.assertFalse(standby._try_send_frame(wfile, lock, 0x1, b"x", None))
        finally:
            standby._is_lock_poisoned = real_check
            try:
                self.assertTrue(real_check(lock))
                self.assertTrue(lock.acquire(timeout=1))  # finally released it
                lock.release()
            finally:
                standby._discard_poisoned_lock(lock)

    def test_poison_shuts_down_socket(self):
        class RecordingSock:
            def __init__(self):
                self.shutdown_calls = []

            def shutdown(self, how):
                self.shutdown_calls.append(how)

        sock = RecordingSock()
        lock = threading.Lock()
        try:
            standby._poison_bridge_connection(object(), lock, sock)
            self.assertEqual(sock.shutdown_calls, [socket.SHUT_RDWR])
            self.assertTrue(standby._is_lock_poisoned(lock))
        finally:
            standby._discard_poisoned_lock(lock)

    def test_ping_at_max_frame_size_is_ponged_not_disconnected(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            payload = b"p" * standby.WS_MAX_FRAME_BYTES
            sock.sendall(_masked_frame(0x9, payload))
            opcode, echoed = _read_frame(sock)
            self.assertEqual(opcode, 0xA)
            self.assertEqual(echoed, payload)
        finally:
            sock.close()

    def test_try_send_frame_poison_poll_backs_off(self):
        # While blocked on a held send_lock, poison re-checks (each takes
        # _BRIDGE_STATE_LOCK) must back off, not spin every 50ms; poison
        # landing mid-wait must still fail the send promptly.
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "5"
        lock = threading.Lock()
        lock.acquire()
        real_check = standby._is_lock_poisoned
        calls = []

        def counting_check(send_lock):
            calls.append(send_lock)
            return real_check(send_lock)

        standby._is_lock_poisoned = counting_check
        result = {}
        thread = threading.Thread(
            target=lambda: result.__setitem__("sent", standby._try_send_frame(object(), lock, 0x1, b"x", None))
        )
        try:
            thread.start()
            time.sleep(1.1)
            standby._poison_bridge_connection(object(), lock)
            thread.join(timeout=3)
            self.assertFalse(thread.is_alive())
            self.assertFalse(result["sent"])
            self.assertLess(len(calls), 12)
        finally:
            standby._is_lock_poisoned = real_check
            standby._discard_poisoned_lock(lock)
            if lock.locked():
                lock.release()

    def test_oversize_fragmented_message_disconnects(self):
        # Each fragment is within WS_MAX_FRAME_BYTES, but the reassembled
        # message exceeds it: the reader must drop the connection (live
        # registration cleared by disconnect cleanup), never parse it.
        def fragment(fin, opcode, payload):
            mask = b"\x01\x02\x03\x04"
            masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            header = bytes([(0x80 if fin else 0) | opcode, 0x80 | 127]) + struct.pack("!Q", len(payload))
            return header + mask + masked

        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            chunk = b"x" * (standby.WS_MAX_FRAME_BYTES // 2 + 1)
            sock.sendall(fragment(False, 0x1, chunk))
            sock.sendall(fragment(True, 0x0, chunk))
            for _ in range(40):
                with standby._BRIDGE_STATE_LOCK:
                    if standby._BRIDGE_LIVE.get("wfile") is None:
                        break
                time.sleep(0.05)
            with standby._BRIDGE_STATE_LOCK:
                self.assertIsNone(standby._BRIDGE_LIVE["wfile"])
        finally:
            sock.close()


    def test_bridge_health_requires_bearer_and_reports_shape(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
            sock.sendall(b"GET /bridge/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            response = sock.recv(4096).decode("latin1")
            self.assertTrue(response.startswith("HTTP/1.1 401"), response)
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", "/bridge/health", headers={"Authorization": f"Bearer {TOKEN}"})
        resp = conn.getresponse()
        payload = json.loads(resp.read().decode())
        conn.close()
        self.assertEqual(resp.status, 200)
        self.assertEqual(payload["status"], "ok")
        self.assertIsInstance(payload["live_bridge"], bool)
        self.assertIn("uptime_s", payload)
        self.assertEqual(payload["version"], "embed-standby-bridge/1")

    def test_bridge_health_accepts_query_string_and_trailing_slash(self):
        for path in ("/bridge/health?probe=1", "/bridge/health/"):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            conn.request("GET", path, headers={"Authorization": f"Bearer {TOKEN}"})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            self.assertEqual(resp.status, 200, path)
        # Only the single documented trailing slash is normalised; extra
        # slashes are non-canonical and must not alias the health route.
        for path in ("/bridge/health//", "/bridge/health////"):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            conn.request("GET", path, headers={"Authorization": f"Bearer {TOKEN}"})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            self.assertEqual(resp.status, 404, path)

    def test_unreadable_link_token_file_falls_back_to_bearer_token(self):
        import unittest.mock as mock

        bearer_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer2")  # noqa: SIM115 - delete=False; closed and unlinked by the test
        try:
            bearer_file.write("bearer-token-value\n")
            bearer_file.close()
            # Missing configured file (fresh install) must degrade
            # gracefully: fall back to BEARER_TOKEN, else '' (hellos
            # refused) -- never raise at import/startup.
            with mock.patch.dict(os.environ, {"LINK_TOKEN_FILE": bearer_file.name + ".missing", "BEARER_TOKEN": "env-token"}, clear=True):
                self.assertEqual(standby._load_bearer_token(), "env-token")
            with mock.patch.dict(os.environ, {"LINK_TOKEN_FILE": bearer_file.name + ".missing"}, clear=True):
                self.assertEqual(standby._load_bearer_token(), "")
        finally:
            bearer_file.close()
            with contextlib.suppress(FileNotFoundError):
                os.unlink(bearer_file.name)

    def test_link_token_file_preferred_over_bearer_token_file(self):
        import unittest.mock as mock

        link_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".link")  # noqa: SIM115 - delete=False; closed and unlinked by the test
        bearer_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer2")  # noqa: SIM115 - delete=False; closed and unlinked by the test
        try:
            link_file.write("link-token-value\n")
            link_file.close()
            bearer_file.write("bearer-token-value\n")
            bearer_file.close()
            with mock.patch.dict(os.environ, {"LINK_TOKEN_FILE": link_file.name, "BEARER_TOKEN_FILE": bearer_file.name, "BEARER_TOKEN": "env-token"}, clear=True):
                self.assertEqual(standby._load_bearer_token(), "link-token-value")
            # clear=True so a real LINK_TOKEN_FILE in the outer env can
            # never leak into this sub-case (no in-place pop needed).
            with mock.patch.dict(os.environ, {"BEARER_TOKEN_FILE": bearer_file.name, "BEARER_TOKEN": "env-token"}, clear=True):
                self.assertEqual(standby._load_bearer_token(), "bearer-token-value")
        finally:
            link_file.close()
            bearer_file.close()
            for path in (link_file.name, bearer_file.name):
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(path)

    # --- Hardening of the invoke/event path -------------------------------

    def _greeted(self):
        sock, _ = self._connect()
        self._socks.append(sock)
        self._hello(sock, TOKEN)
        return sock

    def _sync(self, sock):
        """Return once the endpoint has processed every frame sent so far."""
        sock.sendall(_masked_frame(0x9, b"sync"))
        self.assertEqual(_read_frame(sock), (0xA, b"sync"))

    def _accept(self, sock, dispatch_id, **extra):
        """Start a dispatch and accept it on sock."""
        pending = self._start_dispatch()
        invoke = self._read_invoke(sock)
        _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": dispatch_id, **extra})
        self._sync(sock)
        return pending

    def _wait_owner_gone(self, dispatch_id):
        for _ in range(100):
            with standby._BRIDGE_STATE_LOCK:
                if standby._BRIDGE_EVENT_BUFFERS[dispatch_id]["owner"] is None:
                    return
            time.sleep(0.02)
        self.fail("disconnect was not noticed")

    def _request(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(method, path, body=None if body is None else json.dumps(body),
                         headers={"Authorization": f"Bearer {TOKEN}"})
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read().decode())
        finally:
            conn.close()

    def test_oversize_reply_text_is_dropped_and_not_ok(self):
        sock = self._greeted()
        for name, text in (("ascii", "x" * (standby.BRIDGE_REPLY_MAX_BYTES + 1)),
                           ("multibyte", "\u20ac" * (standby.BRIDGE_REPLY_MAX_BYTES // 3 + 1))):
            with self.subTest(name):
                pending = self._start_dispatch()
                _fulfil(sock, self._read_invoke(sock), text=text, dispatch_id=f"big-{name}")
                status, payload = self._finish_dispatch(pending)
                self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
                self.assertIs(payload["ok"], False)
                self.assertEqual(payload["error"], "reply truncated")
                self.assertIs(payload["events_truncated"], True)
                self.assertEqual(_message_texts(payload), [])

    def test_full_size_reply_that_escapes_to_more_json_is_accepted(self):
        sock = self._greeted()
        text = "\u00e9" * (standby.BRIDGE_REPLY_MAX_BYTES // 2)
        pending = self._start_dispatch()
        _fulfil(sock, self._read_invoke(sock), text=text)
        _status, payload = self._finish_dispatch(pending)
        self.assertIs(payload["ok"], True)
        self.assertEqual(_message_texts(payload), [text])

    def test_oversize_or_deeply_nested_event_is_dropped_and_connection_survives(self):
        deep = "leaf"
        for _ in range(400):
            deep = [deep]
        sock = self._greeted()
        pending = self._accept(sock, "odd-1")
        _send_event(sock, "odd-1", 1, "tool", {"items": ["x" * 1000] * 500})
        _send_event(sock, "odd-1", 2, "tool", {"deep": deep})
        sock.sendall(_masked_frame(0x1, b"[" * 200_000))  # not even parseable
        self.assertEqual(_read_json_frame(sock)["type"], "link.received")
        _send_event(sock, "odd-1", 3, "message", {"text": "whole reply"})
        _send_event(sock, "odd-1", 4, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual([e["seq"] for e in payload["events"]], [3, 4])
        # The reply itself is whole, so the dispatch succeeded.
        self.assertEqual((payload["ok"], payload["events_truncated"]), (True, True))

    def test_total_event_bytes_per_dispatch_are_bounded(self):
        sock = self._greeted()
        pending = self._accept(sock, "bulk-1")
        text = "x" * standby.BRIDGE_REPLY_MAX_BYTES
        for seq in range(1, 31):
            _send_event(sock, "bulk-1", seq, "message", {"text": text})
        _send_event(sock, "bulk-1", 31, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual(payload["terminal_status"], "COMPLETED")
        self.assertEqual((payload["ok"], payload["error"]), (False, "reply truncated"))
        self.assertGreater(len(payload["events"]), 10)
        self.assertLessEqual(sum(len(json.dumps(e)) for e in payload["events"]), standby.BRIDGE_EVENTS_MAX_BYTES)

    def test_control_characters_stripped_from_refusal_and_event_fields(self):
        sock = self._greeted()
        pending = self._start_dispatch()
        _send_invoke_result(sock, self._read_invoke(sock), {
            "outcome": "refused", "error_code": "NO\x1bPE", "detail": "a\x00b\tc", "k\x07": ["\x7fd"]}, status=409)
        status, payload = self._finish_dispatch(pending)
        self.assertEqual((status, payload["error"], payload["detail"]), (409, "NOPE", "ab\tc"))
        self.assertEqual(payload["invoke_result"]["body"]["k"], ["d"])
        pending = self._accept(sock, "ctl-1")
        _send_event(sock, "ctl-1", 1, "message", {"text": "ok", "n\x00": {"deep\x1b": ["\x08v"]}})
        _send_event(sock, "ctl-1", 2, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual(payload["events"][0]["payload"], {"text": "ok", "n": {"deep": ["v"]}})

    def test_oversize_invoke_result_body_is_rejected_502(self):
        sock = self._greeted()
        pending = self._start_dispatch()
        _send_invoke_result(sock, self._read_invoke(sock), {
            "outcome": "accepted", "dispatch_id": "d-1", "junk": "x" * (standby.BRIDGE_REPLY_MAX_BYTES + 1)})
        status, payload = self._finish_dispatch(pending)
        self.assertEqual((status, payload["error"]), (502, "invalid invoke result"))
        self.assertEqual(payload["invoke_result"]["body"], {})

    def test_malformed_dispatch_id_rejected_502(self):
        os.environ["BRIDGE_EVENT_TIMEOUT_S"] = "0.2"
        sock = self._greeted()
        longest = "d" * standby.BRIDGE_DISPATCH_ID_MAX_CHARS
        for bad in ("   ", "a\x00b", "a\nb", "a\x7fb", "a\u202eb", longest + "d"):
            with self.subTest(dispatch_id=bad):
                status, payload = self._finish_dispatch(self._accept(sock, bad))
                self.assertEqual((status, payload["error"]), (502, "invalid invoke result"))
                _send_event(sock, bad, 1, "message", {"text": "x"})
                self._sync(sock)
        with standby._BRIDGE_STATE_LOCK:
            self.assertEqual((standby._BRIDGE_EVENT_BUFFERS, standby._BRIDGE_UNCLAIMED_EVENTS), ({}, {}))
        status, payload = self._finish_dispatch(self._accept(sock, longest))
        self.assertEqual((status, payload["dispatch_id"]), (200, longest))

    def test_completed_without_content_is_not_ok(self):
        sock = self._greeted()
        cases = (
            ("none", [], False),
            ("blank", [("message", {"text": " \n"})], False),
            ("blank-with-metadata", [("message", {"text": "", "role": "assistant"})], False),
            ("only-controls", [("message", {"text": "\x00\x1b"})], False),
            ("only-stages", [("job.stage", {"status": "RUNNING"})], False),
            ("other-text-field", [("message", {"content": [{"body": "hi"}]})], True),
            ("other-class", [("tool", {"output": "done"})], True),
            ("stage-text", [("job.stage", {"status": "RUNNING", "text": "hi"})], True),
        )
        for name, events, ok in cases:
            with self.subTest(name):
                pending = self._accept(sock, f"c-{name}")
                for seq, (event_class, body) in enumerate(events):
                    _send_event(sock, f"c-{name}", seq, event_class, body)
                _send_event(sock, f"c-{name}", 9, "job.stage", {"status": "COMPLETED"})
                status, payload = self._finish_dispatch(pending)
                self.assertEqual((status, payload["terminal_status"]), (200, "COMPLETED"))
                self.assertIs(payload["ok"], ok)
                self.assertEqual(payload.get("error"), None if ok else "empty reply")

    def test_failed_or_cancelled_job_is_not_ok(self):
        sock = self._greeted()
        for terminal in ("FAILED", "CANCELLED"):
            with self.subTest(terminal=terminal):
                pending = self._start_dispatch()
                _fulfil(sock, self._read_invoke(sock), dispatch_id=f"f-{terminal}", terminal=terminal)
                status, payload = self._finish_dispatch(pending)
                self.assertEqual((status, payload["terminal_status"]), (200, terminal))
                self.assertIs(payload["ok"], False)
                self.assertEqual(payload["error"], f"job {terminal.lower()}")

    def test_error_status_with_dispatch_id_is_not_accepted(self):
        sock = self._greeted()
        for sent, expected in ((400, 400), (500, 500), (599, 599), (600, 502), (199, 502), ("202", 502), (True, 502)):
            with self.subTest(status=sent):
                pending = self._start_dispatch()
                _send_invoke_result(sock, self._read_invoke(sock),
                                    {"outcome": "accepted", "dispatch_id": f"e-{sent}"}, status=sent)
                status, payload = self._finish_dispatch(pending)
                self.assertEqual((status, payload["ok"]), (expected, False))
                self.assertNotIn("dispatch_id", payload)
        with standby._BRIDGE_STATE_LOCK:
            self.assertEqual(standby._BRIDGE_EVENT_BUFFERS, {})
        # A bridge that sends no status at all is still understood.
        pending = self._start_dispatch()
        invoke = self._read_invoke(sock)
        _send_json_frame(sock, {"type": "invoke.result", "invoke_id": invoke["invoke_id"],
                                "body": {"outcome": "accepted", "dispatch_id": "no-status"}})
        _send_event(sock, "no-status", 1, "message", {"text": "hi"})
        _send_event(sock, "no-status", 2, "job.stage", {"status": "COMPLETED"})
        self.assertIs(self._finish_dispatch(pending)[1]["ok"], True)

    def test_refusal_never_becomes_a_success_status(self):
        sock = self._greeted()
        for sent in (100, 200, 202, 302, 399):
            with self.subTest(status=sent):
                pending = self._start_dispatch()
                _send_invoke_result(sock, self._read_invoke(sock), {"outcome": "refused"}, status=sent)
                self.assertEqual(self._finish_dispatch(pending)[0], 502)

    def test_other_connection_cannot_inject_events(self):
        owner = self._greeted()
        pending = self._start_dispatch()
        invoke = self._read_invoke(owner)
        other = self._greeted()  # now the live connection
        # Before acceptance, and after it.
        _send_event(other, "mine", 1, "message", {"text": "spoofed"})
        _send_event(other, "mine", 2, "job.stage", {"status": "COMPLETED"})
        self._sync(other)
        _send_event(owner, "mine", 1, "message", {"text": "early"})
        _send_invoke_result(owner, invoke, {"outcome": "accepted", "dispatch_id": "mine"})
        self._sync(owner)
        _send_event(other, "mine", 3, "message", {"text": "spoofed"})
        _send_event(other, "mine", 4, "job.stage", {"status": "COMPLETED"})
        self._sync(other)
        self.assertTrue(pending[0].is_alive())
        other.close()  # what it sent dies with it
        _send_event(owner, "mine", 2, "message", {"text": "real"})
        _send_event(owner, "mine", 3, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual(_message_texts(payload), ["early", "real"])

    def test_reconnected_bridge_flushes_its_events(self):
        first = self._greeted()
        pending = self._accept(first, "flush-1")
        _send_event(first, "flush-1", 1, "message", {"text": "before"})
        self._sync(first)
        first.close()
        self._wait_owner_gone("flush-1")
        second = self._greeted()
        _send_event(second, "flush-1", 2, "message", {"text": "after"})
        _send_event(second, "flush-1", 3, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertIs(payload["ok"], True)
        self.assertEqual(_message_texts(payload), ["before", "after"])

    def test_events_flushed_before_old_connection_is_reaped_are_kept(self):
        # A half-open socket: the bridge is back before its loss is noticed.
        first = self._greeted()
        pending = self._accept(first, "flush-2")
        second = self._greeted()
        _send_event(second, "flush-2", 1, "message", {"text": "flushed"})
        _send_event(second, "flush-2", 2, "job.stage", {"status": "COMPLETED"})
        self._sync(second)
        self.assertTrue(pending[0].is_alive())
        first.close()
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual((payload["ok"], payload["terminal_status"]), (True, "COMPLETED"))
        self.assertEqual(_message_texts(payload), ["flushed"])

    def test_only_the_live_connection_takes_over_a_lost_dispatch(self):
        stale = self._greeted()
        first = self._greeted()
        pending = self._accept(first, "lost-1")
        first.close()
        self._wait_owner_gone("lost-1")
        _send_event(stale, "lost-1", 1, "message", {"text": "spoofed"})
        _send_event(stale, "lost-1", 2, "job.stage", {"status": "COMPLETED"})
        self._sync(stale)
        second = self._greeted()
        _send_event(second, "lost-1", 1, "message", {"text": "real"})
        _send_event(second, "lost-1", 2, "job.stage", {"status": "COMPLETED"})
        self.assertEqual(_message_texts(self._finish_dispatch(pending)[1]), ["real"])

    def test_events_for_unknown_ids_are_bounded_and_spare_accepted_dispatches(self):
        sock = self._greeted()
        pending = self._accept(sock, "kept")
        for i in range(standby.BRIDGE_EVENT_BUFFERS_MAX + 50):
            _send_event(sock, f"unknown-{i}", 1, "message", {"text": "x"})
        self._sync(sock)
        with standby._BRIDGE_STATE_LOCK:
            self.assertLessEqual(len(standby._BRIDGE_UNCLAIMED_EVENTS), standby.BRIDGE_UNCLAIMED_EVENTS_MAX)
            self.assertEqual(list(standby._BRIDGE_EVENT_BUFFERS), ["kept"])
        newest = f"unknown-{standby.BRIDGE_EVENT_BUFFERS_MAX + 49}"
        _status, payload = self._request("GET", f"/bridge/driver/events/{newest}")
        self.assertEqual(_message_texts(payload), ["x"])
        _send_event(sock, "kept", 1, "message", {"text": "hi"})
        _send_event(sock, "kept", 2, "job.stage", {"status": "COMPLETED"})
        self.assertEqual(_message_texts(self._finish_dispatch(pending)[1]), ["hi"])

    def test_buffer_eviction_never_takes_an_awaited_dispatch(self):
        slots = {}

        def accept(name):
            slots[name] = {"wfile": self}
            standby._accept_dispatch_locked(slots[name], name)
            return slots[name]["buffer"]

        with standby._BRIDGE_STATE_LOCK:
            # Finished, but its waiter has not read it yet.
            standby._finish_event_buffer_locked(accept("unread"), "COMPLETED")
            for i in range(standby.BRIDGE_EVENT_BUFFERS_MAX - 1):
                accept(f"b-{i}")
            accept("over")  # every buffer awaited: none may go
            self.assertEqual(len(standby._BRIDGE_EVENT_BUFFERS), standby.BRIDGE_EVENT_BUFFERS_MAX + 1)
            standby._release_buffer_locked(slots["b-0"])
            standby._release_buffer_locked(slots["b-1"])
            standby._finish_event_buffer_locked(standby._BRIDGE_EVENT_BUFFERS["b-1"], "FAILED")
            accept("next")  # finished and read goes before unfinished
            self.assertNotIn("b-1", standby._BRIDGE_EVENT_BUFFERS)
            accept("next-2")
            self.assertNotIn("b-0", standby._BRIDGE_EVENT_BUFFERS)
            self.assertIn("unread", standby._BRIDGE_EVENT_BUFFERS)

    def test_dispatches_leave_no_waiters_behind(self):
        os.environ["BRIDGE_EVENT_TIMEOUT_S"] = "0.2"
        sock = self._greeted()
        self._finish_dispatch(self._accept(sock, "w-timeout"))
        pending = self._start_dispatch()
        _fulfil(sock, self._read_invoke(sock), dispatch_id="w-done")
        self._finish_dispatch(pending)
        self._kanbanos_dispatch(sock, "w-kanbanos")
        with standby._BRIDGE_STATE_LOCK:
            self.assertEqual({i: b["waiters"] for i, b in standby._BRIDGE_EVENT_BUFFERS.items()},
                             {"w-timeout": 0, "w-done": 0, "w-kanbanos": 0})

    def _kanbanos_dispatch(self, sock, dispatch_id, before_result=None):
        result = {}
        thread = threading.Thread(daemon=True, target=lambda: result.__setitem__("value", self._request(
            "POST", "/bridge/dispatch", {"prompt": "hi", "tool_surface": "kanbanos"})))
        thread.start()
        invoke = self._read_invoke(sock)
        if before_result:
            before_result()
        _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": dispatch_id})
        return self._finish_dispatch((thread, result))

    def test_driver_handoff_dropped_when_dispatch_ends(self):
        sock = self._greeted()
        status, payload = self._kanbanos_dispatch(sock, "k-1")
        self.assertEqual((status, payload["ok"], payload["fulfilment_async"]), (202, True, True))
        self.assertEqual([h["dispatch_id"] for h in self._request("GET", "/bridge/driver/pending")[1]["handoffs"]],
                         ["k-1"])
        self.assertEqual(self._request("POST", "/bridge/driver/claim", {"dispatch_id": "k-1"})[0], 200)
        self.assertEqual(self._request("POST", "/bridge/driver/claim", {"dispatch_id": "k-1"})[0], 409)
        _send_event(sock, "k-1", 1, "job.stage", {"status": "COMPLETED"})
        self._sync(sock)
        with standby._BRIDGE_STATE_LOCK:
            self.assertEqual(standby._DRIVER_HANDOFFS, {})
        # The driver can still read how it ended.
        self.assertEqual(self._request("GET", "/bridge/driver/events/k-1")[1]["terminal_status"], "COMPLETED")
        # One that is over before it is accepted is never handed off.
        status, payload = self._kanbanos_dispatch(
            sock, "k-2", lambda: _send_event(sock, "k-2", 1, "job.stage", {"status": "CANCELLED"}))
        self.assertEqual((status, payload["ok"], payload["terminal_status"]), (200, False, "CANCELLED"))
        with standby._BRIDGE_STATE_LOCK:
            self.assertEqual(standby._DRIVER_HANDOFFS, {})

    def test_driver_handoffs_are_bounded_claimed_ones_go_first(self):
        with standby._BRIDGE_STATE_LOCK:
            for i in range(standby.BRIDGE_DRIVER_HANDOFFS_MAX):
                standby._add_driver_handoff_locked({"dispatch_id": f"h-{i}", "claimed": i == 5})
            standby._add_driver_handoff_locked({"dispatch_id": "new-1", "claimed": False})
            self.assertNotIn("h-5", standby._DRIVER_HANDOFFS)
            self.assertIn("h-0", standby._DRIVER_HANDOFFS)
            standby._add_driver_handoff_locked({"dispatch_id": "new-2", "claimed": False})
            self.assertNotIn("h-0", standby._DRIVER_HANDOFFS)
            self.assertEqual(len(standby._DRIVER_HANDOFFS), standby.BRIDGE_DRIVER_HANDOFFS_MAX)

    def test_terminal_stage_counts_after_the_event_cap(self):
        sock = self._greeted()
        pending = self._accept(sock, "long-1")
        _send_event(sock, "long-1", 0, "message", {"text": "the reply"})
        for seq in range(1, standby.BRIDGE_EVENTS_MAX_PER_DISPATCH + 5):
            _send_event(sock, "long-1", seq, "tool", {"n": seq})
        start = time.monotonic()
        _send_event(sock, "long-1", 9999, "job.stage", {"status": "COMPLETED"})
        _status, payload = self._finish_dispatch(pending)
        self.assertLess(time.monotonic() - start, 3)
        self.assertEqual((payload["terminal_status"], payload["ok"]), ("COMPLETED", True))
        self.assertEqual(len(payload["events"]), standby.BRIDGE_EVENTS_MAX_PER_DISPATCH)
        self.assertIs(payload["events_truncated"], True)

    def test_first_terminal_stage_wins(self):
        sock = self._greeted()
        pending = self._start_dispatch()
        invoke = self._read_invoke(sock)
        for seq, terminal in enumerate(("FAILED", "COMPLETED")):
            _send_event(sock, "twice", seq, "job.stage", {"status": terminal})
        _send_invoke_result(sock, invoke, {"outcome": "accepted", "dispatch_id": "twice"})
        _status, payload = self._finish_dispatch(pending)
        self.assertEqual((payload["ok"], payload["terminal_status"]), (False, "FAILED"))
        _send_event(sock, "twice", 3, "job.stage", {"status": "CANCELLED"})
        self._sync(sock)
        self.assertEqual(self._request("GET", "/bridge/driver/events/twice")[1]["terminal_status"], "FAILED")

    def test_poison_alone_fails_waiting_invokes_promptly(self):
        # No socket to shut down, so no disconnect cleanup helps here.
        sock = self._greeted()
        with standby._BRIDGE_STATE_LOCK:
            live = dict(standby._BRIDGE_LIVE)
        pending = self._start_dispatch()
        self._read_invoke(sock)
        start = time.monotonic()
        standby._poison_bridge_connection(live["wfile"], live["send_lock"])
        self.assertEqual(self._finish_dispatch(pending)[0], 503)
        self.assertLess(time.monotonic() - start, 3)  # default dispatch timeout is 30 s

    def _with_lifecycle(self, store):
        events = []
        standby._LIFECYCLE = bridge_lifecycle.Lifecycle(store, events.append)
        self.addCleanup(setattr, standby, "_LIFECYCLE", None)
        return events

    def test_a_dispatch_is_recorded_until_it_ends_without_its_prompt_after_acceptance(self):
        store = _RecordingStore()
        events = self._with_lifecycle(store)
        sock = self._greeted()
        pending = self._start_dispatch("a secret prompt")
        _fulfil(sock, self._read_invoke(sock), dispatch_id="d-1")
        self.assertEqual(self._finish_dispatch(pending)[0], 200)
        self.assertTrue(standby._LIFECYCLE.drain())
        # Write-ahead with the prompt, accepted without it, then gone.
        self.assertEqual(store.writes, [("pending", True), ("accepted", False), ("drop", False)])
        self.assertEqual([(e["kind"], e["surface"], e["payload"]["action"]) for e in events],
                         [("note", "substrate", "dispatch"), ("note", "substrate", "complete")])
        self.assertNotIn("a secret prompt", json.dumps(events))

    def test_a_dispatch_the_caller_saw_refused_is_not_kept_for_replay(self):
        store = _RecordingStore()
        events = self._with_lifecycle(store)
        sock = self._greeted()
        pending = self._start_dispatch()
        _send_invoke_result(sock, self._read_invoke(sock), {"error_code": "busy"}, status=429)
        self.assertEqual(self._finish_dispatch(pending)[0], 429)
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(store.records, {})
        self.assertEqual(events, [])

    def test_a_retry_after_the_dispatch_ended_leaves_nothing_to_replay(self):
        store = _RecordingStore()
        events = self._with_lifecycle(store)
        sock = self._greeted()
        body = {"prompt": "once", "idempotency_key": "k-retry", "tool_surface": "kanbanos"}
        for attempt, outcome in enumerate(({}, {"duplicate_suppressed": True})):
            result = {}
            thread = threading.Thread(
                target=lambda result=result: result.__setitem__("value", self._request("POST", "/bridge/dispatch", body)))
            thread.start()
            _send_invoke_result(sock, self._read_invoke(sock),
                                {"outcome": "accepted", "dispatch_id": "d-r", **outcome})
            thread.join(timeout=10)
            self.assertIn(result["value"][0], (200, 202), attempt)
            if not attempt:
                _send_event(sock, "d-r", 1, "job.stage", {"status": "COMPLETED"})
                self._sync(sock)
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(store.records, {})
        self.assertEqual([e["payload"]["action"] for e in events], ["dispatch", "complete"])

    def test_after_a_restart_handoffs_return_and_unsent_dispatches_are_sent_with_their_key(self):
        store = _RecordingStore([
            {"v": 1, "state": "accepted", "key": "k-old", "correlation_id": "c-old", "dispatch_id": "d-old",
             "tool_surface": "kanbanos", "claimed": False, "arguments": {"prompt": "resume me", "tier": "ember"}},
            {"v": 1, "state": "pending", "key": "k-unsent", "correlation_id": "c-unsent",
             "arguments": {"prompt": "never sent", "tier": "ember", "reason": ""}},
        ])
        events = self._with_lifecycle(store)
        standby._restore_dispatches(standby._LIFECYCLE)
        status, payload = self._request("GET", "/bridge/driver/pending")
        self.assertEqual([(h["dispatch_id"], h["prompt"]) for h in payload["handoffs"]], [("d-old", "resume me")])
        sock = self._greeted()
        invoke = self._read_invoke(sock)
        self.assertEqual((invoke["body"]["idempotency_key"], invoke["body"]["arguments"]["prompt"]),
                         ("k-unsent", "never sent"))
        _fulfil(sock, invoke, dispatch_id="d-new")
        _send_event(sock, "d-old", 1, "job.stage", {"status": "COMPLETED"})
        self._sync(sock)
        deadline = time.monotonic() + 5
        while store.records and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(store.records, {})
        self.assertEqual(sorted((e["payload"]["dispatch_id"], e["payload"]["action"]) for e in events),
                         [("d-new", "complete"), ("d-new", "dispatch"), ("d-old", "complete")])

    def test_an_unsent_dispatch_past_its_age_is_given_up_without_touching_its_key(self):
        record = {"v": 1, "state": "pending", "key": "k-stale", "correlation_id": "c", "arguments": {"prompt": "old"},
                  "at": time.time() - standby._REPLAY_MAX_AGE_S - 1}
        store = _RecordingStore([record])
        self._with_lifecycle(store)
        replay = threading.Thread(target=standby._replay_dispatch, args=(record,), daemon=True)
        replay.start()
        replay.join(timeout=5)  # no bridge is connected: it must give up, not wait
        self.assertFalse(replay.is_alive())
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(store.writes, [])  # a new attempt under this key may hold the record by now

    def test_a_dispatch_that_raises_after_the_write_ahead_is_not_replayed(self):
        store = _RecordingStore()
        self._with_lifecycle(store)
        self._greeted()
        with unittest.mock.patch.object(standby, "_try_send_frame", side_effect=RuntimeError("boom")), \
                self.assertRaises(RuntimeError):
            standby._bridge_dispatch("p", idempotency_key="k-raise")
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(store.records, {})

    def test_a_replay_that_raises_keeps_its_record_for_the_next_start(self):
        record = {"v": 1, "state": "pending", "key": "k-raise", "correlation_id": "c", "arguments": {"prompt": "p"}}
        store = _RecordingStore([record])
        self._with_lifecycle(store)
        self._greeted()
        with unittest.mock.patch.object(standby, "_try_send_frame", side_effect=RuntimeError("boom")):
            standby._replay_dispatch(record)
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertIn("k-raise", store.records)

    def test_a_replay_keeps_its_record_on_a_transient_answer_and_drops_it_on_a_final_one(self):
        record = {"v": 1, "state": "pending", "key": "k-busy", "correlation_id": "c", "arguments": {"prompt": "p"}}
        store = _RecordingStore([record])
        self._with_lifecycle(store)
        sock = self._greeted()
        for status, kept in ((408, True), (429, True), (500, True), (502, True), (400, False)):
            thread = threading.Thread(target=standby._replay_dispatch, args=(record,))
            thread.start()
            _send_invoke_result(sock, self._read_invoke(sock), {"error_code": "no"}, status=status)
            thread.join(timeout=10)
            self.assertTrue(standby._LIFECYCLE.drain())
            self.assertEqual("k-busy" in store.records, kept, status)

    def test_a_replay_muse_already_had_is_not_offered_now_or_after_another_restart(self):
        # The pending record may be a copy, or its accepted write may have failed after a driver had the prompt.
        store = _RecordingStore([
            {"v": 1, "state": "pending", "key": "k-had", "correlation_id": "c-had",
             "arguments": {"prompt": "done before", "tier": "ember", "tool_surface": "kanbanos"}},
        ])
        self._with_lifecycle(store)
        standby._restore_dispatches(standby._LIFECYCLE)
        sock = self._greeted()
        _send_invoke_result(sock, self._read_invoke(sock),
                            {"outcome": "accepted", "dispatch_id": "d-had", "duplicate_suppressed": True})
        self._sync(sock)
        self.assertTrue(standby._LIFECYCLE.drain())
        self.assertEqual(self._request("GET", "/bridge/driver/pending")[1]["handoffs"], [])
        record = store.records["k-had"]
        self.assertEqual((record["state"], "arguments" in record), ("accepted", False))
        _send_event(sock, "d-had", 1, "job.stage", {"status": "COMPLETED"})  # ends the replay's wait
        self._sync(sock)


if __name__ == "__main__":
    unittest.main()
