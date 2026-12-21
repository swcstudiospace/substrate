"""Option A bridge endpoint tests (stdlib only, loopback, no model load).

Run: python3 -m unittest test_bridge_endpoint -v
"""
import base64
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TOKEN = "test-bridge-token-0123456789"
_token_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer")
_token_file.write(TOKEN + "\n")
_token_file.close()
os.environ["BEARER_TOKEN_FILE"] = _token_file.name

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


def _read_frame(sock: socket.socket):
    header = sock.recv(2)
    if len(header) < 2:
        return None
    opcode = header[0] & 0x0F
    length = header[1] & 0x7F
    if length == 126:
        length = struct.unpack("!H", sock.recv(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", sock.recv(8))[0]
    payload = b""
    while len(payload) < length:
        chunk = sock.recv(length - len(payload))
        if not chunk:
            break
        payload += chunk
    return opcode, payload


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
            standby._BRIDGE_PENDING.clear()
            standby._BRIDGE_POISONED_LOCKS.clear()

    def setUp(self):
        self._wait_no_live_bridge()
        self._prev_dispatch_timeout = os.environ.get("BRIDGE_DISPATCH_TIMEOUT_S")
        self._prev_send_timeout = os.environ.get("BRIDGE_SEND_TIMEOUT_S")

    def tearDown(self):
        # Drain any background dispatch/reader threads from this test
        # BEFORE restoring the timeout env vars they re-read per call,
        # so a lingering thread cannot observe the next test's values.
        self._wait_no_live_bridge()
        for name, prev in (
            ("BRIDGE_DISPATCH_TIMEOUT_S", self._prev_dispatch_timeout),
            ("BRIDGE_SEND_TIMEOUT_S", self._prev_send_timeout),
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


    def _post_dispatch(self, prompt="Hello World", auth=True):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = f"Bearer {TOKEN}"
        conn.request("POST", "/bridge/dispatch", body=json.dumps({"prompt": prompt}), headers=headers)
        resp = conn.getresponse()
        payload = json.loads(resp.read().decode() or "{}")
        conn.close()
        return resp.status, payload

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
            result = {}

            def post():
                result["status"], result["payload"] = self._post_dispatch()

            thread = threading.Thread(target=post)
            thread.start()
            opcode, payload = _read_frame(sock)
            self.assertEqual(opcode, 0x1)
            dispatch = json.loads(payload.decode())
            self.assertEqual(dispatch["type"], "link.dispatch")
            self.assertEqual(dispatch["prompt"], "Hello World")
            sock.sendall(
                _masked_frame(
                    0x1,
                    json.dumps(
                        {"type": "link.dispatch.result", "id": dispatch["id"], "text": "Hello World received", "ok": True}
                    ).encode(),
                )
            )
            thread.join(timeout=10)
            self.assertEqual(result["status"], 200)
            self.assertTrue(result["payload"]["ok"])
            self.assertEqual(result["payload"]["reply"]["text"], "Hello World received")
        finally:
            sock.close()

    def test_dispatch_without_reply_times_out_504(self):
        # BRIDGE_DISPATCH_TIMEOUT_S is restored by tearDown even on failure.
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "1"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            status, payload = self._post_dispatch()
            self.assertEqual(status, 504)
            self.assertEqual(payload, {"error": "dispatch timeout"})
        finally:
            sock.close()

    def test_wrong_type_reply_does_not_satisfy_dispatch(self):
        os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = "5"
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            result = {}

            def post():
                result["status"], result["payload"] = self._post_dispatch()

            thread = threading.Thread(target=post)
            thread.start()
            _opcode, payload = _read_frame(sock)
            dispatch = json.loads(payload.decode())
            sock.sendall(_masked_frame(0x1, json.dumps(
                {"type": "link.received", "id": dispatch["id"], "text": "spoofed"}).encode()))
            opcode, payload = _read_frame(sock)  # not consumed: ordinary ack
            self.assertEqual(json.loads(payload.decode())["type"], "link.received")
            sock.sendall(_masked_frame(0x1, json.dumps(
                {"type": "link.dispatch.result", "id": dispatch["id"], "text": "real", "ok": True}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["status"], 200)
            self.assertEqual(result["payload"]["reply"]["text"], "real")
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
            _read_frame(sock)  # link.dispatch
            sock.close()
            thread.join(timeout=10)
            self.assertEqual(result["status"], 503)
        finally:
            sock.close()


    def test_two_concurrent_dispatches_correlate_by_id(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            results = {}

            def post(prompt):
                results[prompt] = self._post_dispatch(prompt=prompt)

            threads = [threading.Thread(target=post, args=(p,)) for p in ("one", "two")]
            for t in threads:
                t.start()
            frames = [json.loads(_read_frame(sock)[1].decode()) for _ in range(2)]
            for dispatch in reversed(frames):  # reply out of order
                sock.sendall(_masked_frame(0x1, json.dumps({
                    "type": "link.dispatch.result", "id": dispatch["id"],
                    "text": f"reply-{dispatch['prompt']}", "ok": True}).encode()))
            for t in threads:
                t.join(timeout=10)
            for prompt in ("one", "two"):
                status, payload = results[prompt]
                self.assertEqual(status, 200)
                self.assertEqual(payload["reply"]["text"], f"reply-{prompt}")
        finally:
            sock.close()

    def test_dispatch_result_on_other_connection_ignored(self):
        sock_a, _ = self._connect()
        sock_b = None
        try:
            self._hello(sock_a, TOKEN)
            result = {}

            def post():
                result["status"], result["payload"] = self._post_dispatch()

            thread = threading.Thread(target=post)
            thread.start()
            dispatch = json.loads(_read_frame(sock_a)[1].decode())
            sock_b, _ = self._connect()
            self._hello(sock_b, TOKEN)
            # Valid id on the WRONG connection must not satisfy the dispatch.
            sock_b.sendall(_masked_frame(0x1, json.dumps({
                "type": "link.dispatch.result", "id": dispatch["id"], "text": "spoofed"}).encode()))
            opcode, payload = _read_frame(sock_b)
            self.assertEqual(json.loads(payload.decode())["type"], "link.received")
            self.assertTrue(thread.is_alive())
            sock_a.sendall(_masked_frame(0x1, json.dumps({
                "type": "link.dispatch.result", "id": dispatch["id"], "text": "real", "ok": True}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["status"], 200)
            self.assertEqual(result["payload"]["reply"]["text"], "real")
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
                self.assertEqual(standby._BRIDGE_PENDING, {})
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
            result = {}

            def post():
                result["status"], result["payload"] = self._post_dispatch()

            thread = threading.Thread(target=post)
            thread.start()
            dispatch = json.loads(_read_frame(sock)[1].decode())
            sock.sendall(_masked_frame(0x1, json.dumps({
                "type": "link.dispatch.result", "id": dispatch["id"], "text": "ok", "ok": True}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["status"], 200)
        finally:
            sock.close()

    def test_invalid_dispatch_reply_rejected_502(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            bad_replies = [
                {"type": "link.dispatch.result", "error": "boom"},  # extra/error field, no text
                {"type": "link.dispatch.result", "text": "x" * (standby.BRIDGE_REPLY_MAX_BYTES + 1)},
                {"type": "link.dispatch.result", "text": ""},  # empty content
                {"type": "link.dispatch.result", "text": "", "ok": True},  # ok:true, no content
                {"type": "link.dispatch.result", "text": "   \n\t "},  # whitespace-only
                {"type": "link.dispatch.result", "text": "  ", "ok": True},  # ok:true, whitespace-only
                {"type": "link.dispatch.result", "text": "looks fine"},  # missing ok, valid text
                {"type": "link.dispatch.result", "text": "looks fine", "ok": True, "error": "boom"},  # extra field + valid text/ok
                {"type": "link.dispatch.result", "text": "looks fine", "ok": "yes"},  # ok present but non-boolean
                {"type": "link.dispatch.result", "text": "bad\x00text", "ok": True},  # NUL control char
                {"type": "link.dispatch.result", "text": "bad\x1b[31mred\x7f", "ok": True},  # ESC + DEL controls
            ]
            for bad in bad_replies:
                result = {}

                def post():
                    result["status"], result["payload"] = self._post_dispatch()

                thread = threading.Thread(target=post)
                thread.start()
                dispatch = json.loads(_read_frame(sock)[1].decode())
                bad = dict(bad, id=dispatch["id"])
                sock.sendall(_masked_frame(0x1, json.dumps(bad).encode()))
                thread.join(timeout=10)
                self.assertEqual((result["status"], result["payload"]),
                                 (502, {"error": "invalid bridge reply"}))
        finally:
            sock.close()


    def test_dispatch_ok_false_is_failure_not_success(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            result = {}
            def post():
                result["status"], result["payload"] = self._post_dispatch()
            thread = threading.Thread(target=post); thread.start()
            dispatch = json.loads(_read_frame(sock)[1].decode())
            sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.dispatch.result", "id": dispatch["id"], "text": "nope", "ok": False}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["status"], 502)
            self.assertFalse(result["payload"]["ok"])
            self.assertFalse(result["payload"]["reply"]["ok"])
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
            a.close(); b.close()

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
        result = {}
        thread = threading.Thread(target=lambda: result.__setitem__("value", self._post_dispatch()))
        try:
            sock.sendall(_masked_frame(0x1, json.dumps({"type": "link.hello", "auth": TOKEN}).encode()))
            self.assertTrue(ack_entered.wait(timeout=5))
            thread.start()
            threading.Event().wait(0.3)  # let dispatch contend for send_lock mid-ack
            ack_release.set()
            first = json.loads(_read_frame(sock)[1].decode())
            self.assertEqual(first["type"], "link.hello.ack")
            second = json.loads(_read_frame(sock)[1].decode())
            self.assertEqual(second["type"], "link.dispatch")
            sock.sendall(_masked_frame(0x1, json.dumps(
                {"type": "link.dispatch.result", "id": second["id"], "text": "ok", "ok": True}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["value"][0], 200)
        finally:
            ack_release.set()
            standby._ws_send_frame = real_send
            if thread.is_alive():
                thread.join(timeout=10)
            sock.close()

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
            result = {}
            thread = threading.Thread(target=lambda: result.__setitem__("value", self._post_dispatch()))
            thread.start()
            dispatch = json.loads(_read_frame(sock)[1].decode())
            text = "x" * standby.BRIDGE_REPLY_MAX_BYTES
            raw = json.dumps({"type": "link.dispatch.result", "id": dispatch["id"], "text": text, "ok": True}).encode()
            self.assertGreater(len(raw), standby.BRIDGE_REPLY_MAX_BYTES)
            sock.sendall(_masked_frame(0x1, raw))
            thread.join(timeout=10)
            self.assertEqual(result["value"][0], 200)
            self.assertEqual(result["value"][1]["reply"]["text"], text)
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
                self.assertEqual(standby._BRIDGE_PENDING, {})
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
            _read_frame(sock)  # link.dispatch sent, now waiting on reply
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

        bearer_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer2")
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
            try:
                os.unlink(bearer_file.name)
            except FileNotFoundError:
                pass

    def test_missing_or_empty_link_token_file_falls_back_to_bearer_token_file(self):
        import unittest.mock as mock

        bearer_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer2")
        empty_link = tempfile.NamedTemporaryFile("w", delete=False, suffix=".link-empty")
        try:
            bearer_file.write("bearer-token-value\n")
            bearer_file.close()
            empty_link.write("  \n\t ")
            empty_link.close()
            # Missing LINK must not shadow a valid legacy BEARER_TOKEN_FILE.
            env = {"LINK_TOKEN_FILE": bearer_file.name + ".missing",
                   "BEARER_TOKEN_FILE": bearer_file.name, "BEARER_TOKEN": "env-token"}
            with mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(standby._load_bearer_token(), "bearer-token-value")
            # Readable-but-empty (whitespace-only) LINK likewise.
            env["LINK_TOKEN_FILE"] = empty_link.name
            with mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(standby._load_bearer_token(), "bearer-token-value")
            # Both files unusable -> BEARER_TOKEN env, then ''.
            env["BEARER_TOKEN_FILE"] = bearer_file.name + ".missing2"
            with mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(standby._load_bearer_token(), "env-token")
            del env["BEARER_TOKEN"]
            with mock.patch.dict(os.environ, env, clear=True):
                self.assertEqual(standby._load_bearer_token(), "")
        finally:
            bearer_file.close()
            empty_link.close()
            for path in (bearer_file.name, empty_link.name):
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass

    def test_bridge_health_live_bridge_requires_dispatchable_lock(self):
        def health():
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            conn.request("GET", "/bridge/health", headers={"Authorization": f"Bearer {TOKEN}"})
            resp = conn.getresponse()
            payload = json.loads(resp.read().decode())
            conn.close()
            self.assertEqual(resp.status, 200)
            return payload["live_bridge"]

        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            self.assertTrue(health())
            with standby._BRIDGE_STATE_LOCK:
                send_lock = standby._BRIDGE_LIVE["send_lock"]
                standby._BRIDGE_POISONED_LOCKS.add(send_lock)
            try:
                self.assertFalse(health())  # poisoned: dispatch would fail fast
            finally:
                standby._discard_poisoned_lock(send_lock)
            self.assertTrue(health())
            with standby._BRIDGE_STATE_LOCK:
                standby._BRIDGE_LIVE["send_lock"] = None
            try:
                self.assertFalse(health())  # wfile alone is not dispatchable
            finally:
                self._reset_bridge_state()
        finally:
            sock.close()

    def test_link_token_file_preferred_over_bearer_token_file(self):
        import unittest.mock as mock

        link_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".link")
        bearer_file = tempfile.NamedTemporaryFile("w", delete=False, suffix=".bearer2")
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
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass


if __name__ == "__main__":
    unittest.main()
