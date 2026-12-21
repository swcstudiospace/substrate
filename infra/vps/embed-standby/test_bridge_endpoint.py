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

    def _restore_timeout_env(self):
        for name, prev in (
            ("BRIDGE_DISPATCH_TIMEOUT_S", self._prev_dispatch_timeout),
            ("BRIDGE_SEND_TIMEOUT_S", self._prev_send_timeout),
        ):
            if prev is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = prev

    def setUp(self):
        self._wait_no_live_bridge()
        self._prev_dispatch_timeout = os.environ.get("BRIDGE_DISPATCH_TIMEOUT_S")
        self._prev_send_timeout = os.environ.get("BRIDGE_SEND_TIMEOUT_S")
        # Clear both for every test: a prior test that set a shortened
        # (0.2/0.6) timeout must never leak into this one, even if its
        # own cleanup did not run. tearDown (after draining threads) and
        # the addCleanup backstop both restore the saved values.
        os.environ.pop("BRIDGE_DISPATCH_TIMEOUT_S", None)
        os.environ.pop("BRIDGE_SEND_TIMEOUT_S", None)
        self.addCleanup(self._restore_timeout_env)

    def tearDown(self):
        # Drain any background dispatch/reader threads from this test
        # BEFORE restoring the timeout env vars they re-read per call,
        # so a lingering thread cannot observe the next test's values.
        self._wait_no_live_bridge()
        self._restore_timeout_env()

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
            self._restore_timeout_env()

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

    def test_surrogate_prompt_rejected_400(self):
        self.assertEqual(
            standby._bridge_dispatch("\ud800hi"), (400, {"error": "prompt invalid"})
        )
        status, _payload = self._post_dispatch(prompt="\ud800hi")
        self.assertEqual(status, 400)

    def test_prompt_c0_rejected_but_c1_bidi_zero_width_accepted(self):
        # C0 (except prose whitespace) and DEL are rejected.
        for prompt in ("bad\x00text", "bad\x1btext", "bad\x7ftext", "bad\x08text"):
            self.assertEqual(
                standby._bridge_dispatch(prompt), (400, {"error": "prompt invalid"}), repr(prompt)
            )
            status, payload = self._post_dispatch(prompt=prompt)
            self.assertEqual((status, payload), (400, {"error": "prompt invalid"}), repr(prompt))
        # C1 (incl. U+0085 NEL), bidi marks, and zero-width characters
        # occur in legitimate international prompts: accepted (503 here
        # means validation passed and no live bridge is connected).
        for prompt in ("bad\u202etext", "bad\u2066text", "bad\x85text", "bad\ufefftext",
                       "bad\u061ctext", "bad\u200etext", "bad\u200ftext", "bad\u202atext",
                       "bad\u2069text", "bad\x80text", "bad\x9ftext", "a\u200db", "a\u200cc", "a\u2060b"):
            self.assertEqual(standby._bridge_dispatch(prompt)[0], 503, repr(prompt))
        # Ordinary prose whitespace is not a control rejection.
        self.assertEqual(standby._bridge_dispatch("a\tb\nc\r\nd")[0], 503)  # passes validation, no live bridge

    def test_reply_valid_rejects_surrogate_bidi_and_c1(self):
        for text in ("bad\ud800text", "bad\u202etext", "bad\x85text", "bad\ufefftext",
                     "bad\u061ctext", "bad\u200etext", "bad\u200ftext", "bad\x80text", "bad\x9ftext"):
            msg = {"type": "link.dispatch.result", "id": "x", "text": text, "ok": True}
            self.assertFalse(standby._bridge_reply_valid(msg), repr(text))
        # dispatch_id gets the same surrogate/bidi/C1 rejection as text.
        for bad_id in ("x\u202e", "x\x85", "x\ufeff", "x\u061c", "x\u200f", "\ud800x", "x\x00",
                       "x\ty", "x\ny", "x\ry"):
            msg = {"type": "link.dispatch.result", "id": bad_id, "text": "fine", "ok": True}
            self.assertFalse(standby._bridge_reply_valid(msg), repr(bad_id))
        good = {"type": "link.dispatch.result", "id": "x", "text": "fine", "ok": True}
        self.assertTrue(standby._bridge_reply_valid(good))
        # Id bound is 64 UTF-8 bytes, not characters, and ids are ASCII.
        for bad_id in ("\u00e9" * 33, "\u00e9" * 32, "caf\u00e9", "x" * 65):
            msg = {"type": "link.dispatch.result", "id": bad_id, "text": "fine", "ok": True}
            self.assertFalse(standby._bridge_reply_valid(msg), repr(bad_id))
        # Forward-compatible extra fields are tolerated by validation
        # (they are stripped before storage/echo; see integration test),
        # but the whole serialized reply is bounded: a huge extra field
        # must not bypass BRIDGE_REPLY_MAX_BYTES.
        extra = dict(good, meta={"v": 2}, error="boom")
        self.assertTrue(standby._bridge_reply_valid(extra))
        self.assertEqual(set(standby._bridge_reply_stripped(extra)), standby._BRIDGE_REPLY_KEYS)
        for huge in (dict(good, meta="x" * (standby.BRIDGE_REPLY_MAX_BYTES + 1)),
                     dict(good, meta={"nested": ["x" * standby.BRIDGE_REPLY_MAX_BYTES]}),
                     dict(good, meta="\ud800")):
            self.assertFalse(standby._bridge_reply_valid(huge))
            self.assertIsNone(standby._bridge_reply_stripped(huge))
        # Text exactly at the UTF-8 cap passes even when >512 chars
        # expand under JSON escaping: the bound is on the text's UTF-8
        # bytes, not its escaped serialization (extras get no allowance).
        for escapable in ("\n" * 600, '"' * 600, "\\" * 600, "\t" * 600):
            text = escapable + "x" * (standby.BRIDGE_REPLY_MAX_BYTES - 600)
            msg = {"type": "link.dispatch.result", "id": "x", "text": text, "ok": True}
            self.assertTrue(standby._bridge_reply_valid(msg), repr(escapable[:1]))
        self.assertFalse(standby._bridge_reply_valid(
            dict(good, meta="\n" * (standby.BRIDGE_REPLY_MAX_BYTES + 1))))
        # F-37: id length is subtracted from the whole-reply overhead
        # allowance, so text at cap + 64B id + an extra within its own
        # 512B bound cannot stack past cap+512; without the extra passes.
        stacked = {"type": "link.dispatch.result", "id": "x" * 64,
                   "text": "x" * standby.BRIDGE_REPLY_MAX_BYTES, "ok": True, "meta": "y" * 340}
        self.assertFalse(standby._bridge_reply_valid(stacked))
        self.assertTrue(standby._bridge_reply_valid(
            {k: v for k, v in stacked.items() if k != "meta"}))

    def test_send_frame_with_timeout_joins_timed_out_worker(self):
        # sock.shutdown() is what releases the blocked writer. The
        # worker may need a scheduling turn past the 0.25s grace join
        # under CI load, so wait (bounded) for it to observe the
        # shutdown instead of asserting finished immediately on return.
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        release = threading.Event()
        finished = threading.Event()

        class BlockingWfile:
            def write(self, data):
                release.wait(timeout=5)
                finished.set()

            def flush(self):
                pass

        class ReleasingSock:
            def __init__(self):
                self.shutdown_calls = []
                self.close_calls = []

            def shutdown(self, how):
                self.shutdown_calls.append(how)
                release.set()

            def close(self):
                self.close_calls.append(True)

        sock = ReleasingSock()
        try:
            self.assertFalse(standby._send_frame_with_timeout(BlockingWfile(), 0x1, b"x", sock))
            self.assertTrue(finished.wait(timeout=5))
            self.assertEqual(sock.shutdown_calls, [socket.SHUT_RDWR])
            # Never close under a still-running writer: fd-reuse race.
            self.assertEqual(sock.close_calls, [])
        finally:
            release.set()
            self._restore_timeout_env()

    def test_send_frame_with_timeout_permanently_blocked_writer_returns(self):
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.2"
        release = threading.Event()
        finished = threading.Event()
        writes = []

        class BlockingWfile:
            def write(self, data):
                writes.append(data)
                release.wait(timeout=10)
                finished.set()

            def flush(self):
                pass

        class RecordingSock:
            def __init__(self):
                self.shutdown_calls = []
                self.close_calls = []

            def shutdown(self, how):
                self.shutdown_calls.append(how)

            def close(self):
                self.close_calls.append(True)

        sock = RecordingSock()
        try:
            start = time.monotonic()
            self.assertFalse(standby._send_frame_with_timeout(BlockingWfile(), 0x1, b"x", sock))
            # Bounded by timeout+grace, not the writer's 10s block; the
            # 5s bound leaves loaded-CI slack while still proving it.
            self.assertLess(time.monotonic() - start, 5)
            self.assertEqual(sock.shutdown_calls, [socket.SHUT_RDWR])
            self.assertEqual(sock.close_calls, [])
            release.set()
            # The abandoned writer completes exactly its one write and
            # never interleaves a second frame.
            self.assertTrue(finished.wait(timeout=5))
            self.assertEqual(len(writes), 1)
        finally:
            release.set()

    def test_close_echo_retries_transient_failure_before_success(self):
        # Filter to close frames (opcode 0x8) so concurrent handler
        # sends (pong/link.received) cannot pollute the count; delegate
        # the retry to the real sender and assert the 1000 echo bytes
        # actually arrive on the wire.
        real_send = standby._try_send_frame
        close_attempts = []

        def fake_send(wfile, send_lock, opcode, payload, sock=None, timeout_s=None):
            if opcode != 0x8:
                return real_send(wfile, send_lock, opcode, payload, sock, timeout_s=timeout_s)
            close_attempts.append(1)
            if len(close_attempts) == 1:
                return False  # first close attempt transiently fails
            return real_send(wfile, send_lock, opcode, payload, sock, timeout_s=timeout_s)

        standby._try_send_frame = fake_send
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            sock.sendall(_masked_frame(0x8, struct.pack("!H", 1000)))
            opcode, payload = _read_frame(sock)
            self.assertEqual(opcode, 0x8)
            self.assertEqual(struct.unpack("!H", payload[:2])[0], 1000)
            self.assertEqual(len(close_attempts), 2)
        finally:
            standby._try_send_frame = real_send
            sock.close()

    def test_dispatch_reply_extra_fields_accepted_and_stripped(self):
        sock, _ = self._connect()
        try:
            self._hello(sock, TOKEN)
            result = {}
            thread = threading.Thread(target=lambda: result.__setitem__("value", self._post_dispatch()))
            thread.start()
            dispatch = json.loads(_read_frame(sock)[1].decode())
            sock.sendall(_masked_frame(0x1, json.dumps({
                "type": "link.dispatch.result", "id": dispatch["id"], "text": "ok",
                "ok": True, "meta": {"v": 2}, "error": "boom"}).encode()))
            thread.join(timeout=10)
            self.assertEqual(result["value"][0], 200)
            self.assertEqual(set(result["value"][1]["reply"]), standby._BRIDGE_REPLY_KEYS)
        finally:
            sock.close()

    def test_raw_byte_surrogate_and_invalid_utf8_prompts_rejected_400(self):
        # Raw wire bytes, not a Python str through json.dumps: a literal
        # \ud800 JSON escape and invalid UTF-8 inside the prompt string.
        def post_raw(body):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            conn.request("POST", "/bridge/dispatch", body=body,
                         headers={"Content-Type": "application/json",
                                  "Authorization": f"Bearer {TOKEN}"})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            return resp.status

        self.assertEqual(post_raw(b'{"prompt": "\\ud800hi"}'), 400)
        self.assertEqual(post_raw(b'{"prompt": "\xffhi"}'), 400)

    def test_close_helper_stops_on_poisoned_lock(self):
        calls = []
        real_send = standby._try_send_frame
        lock = threading.Lock()
        standby._poison_bridge_connection(object(), lock)
        standby._try_send_frame = lambda *a, **k: calls.append(1) or True
        try:
            self.assertFalse(standby._try_send_close_frame(object(), lock, b"", None))
            self.assertEqual(calls, [])
        finally:
            standby._try_send_frame = real_send
            standby._discard_poisoned_lock(lock)

    def test_close_helper_budget_includes_grace_join(self):
        # A sender that spends its whole timeout plus the grace join
        # must not be retried past one send-timeout budget in total.
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.6"
        attempts = []
        real_send = standby._try_send_frame

        def fake_send(wfile, send_lock, opcode, payload, sock=None, timeout_s=None):
            attempts.append(timeout_s)
            time.sleep((timeout_s or 0) + standby._SEND_GRACE_S)
            return False

        standby._try_send_frame = fake_send
        try:
            start = time.monotonic()
            self.assertFalse(standby._try_send_close_frame(object(), threading.Lock(), b"", None))
            elapsed = time.monotonic() - start
        finally:
            standby._try_send_frame = real_send
            self._restore_timeout_env()
        self.assertEqual(len(attempts), 1)
        self.assertLessEqual(attempts[0], 0.6 - standby._SEND_GRACE_S + 0.05)
        self.assertLess(elapsed, 0.6 + 0.5)

    def test_close_helper_minimum_budget_still_attempts_once(self):
        # F-36: 0.1s floor is below the 0.30s reserve, so the divided
        # slice is <=0; one full-budget attempt must still be made.
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "0.1"
        writes = []

        class FastWfile:
            def write(self, data):
                writes.append(data)

            def flush(self):
                pass

        try:
            self.assertTrue(standby._try_send_close_frame(FastWfile(), threading.Lock(), b"\x03\xe8", None))
            self.assertEqual(len(writes), 1)
            calls = []
            real_send = standby._try_send_frame
            standby._try_send_frame = lambda *a, **k: calls.append(k.get("timeout_s")) or False
            try:
                self.assertFalse(standby._try_send_close_frame(object(), threading.Lock(), b"", None))
            finally:
                standby._try_send_frame = real_send
            self.assertEqual(len(calls), 1)
            self.assertGreater(calls[0], 0)
        finally:
            self._restore_timeout_env()

    def test_close_helper_succeeds_after_lock_contention(self):
        # Lock held past the first attempts' slices, then freed with
        # budget to spare: a later attempt acquires it and still has
        # meaningful worker time to complete the (slow) write.
        os.environ["BRIDGE_SEND_TIMEOUT_S"] = "3"
        lock = threading.Lock()
        lock.acquire()
        timer = threading.Timer(1.4, lock.release)
        writes = []

        class SlowWfile:
            def write(self, data):
                writes.append(data)
                time.sleep(0.2)

            def flush(self):
                pass

        try:
            timer.start()
            self.assertTrue(standby._try_send_close_frame(SlowWfile(), lock, b"\x03\xe8", None))
            self.assertEqual(len(writes), 1)
        finally:
            timer.cancel()
            if lock.locked():
                lock.release()
            self._restore_timeout_env()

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
            self._restore_timeout_env()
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


if __name__ == "__main__":
    unittest.main()
