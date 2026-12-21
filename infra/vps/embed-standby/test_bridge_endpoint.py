"""Option A bridge endpoint tests (stdlib only, loopback, no model load).

Run: python3 -m unittest test_bridge_endpoint -v
"""
import base64
import http.client
import json
import os
import socket
import struct
import sys
import tempfile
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

    def setUp(self):
        self._prev_dispatch_timeout = os.environ.get("BRIDGE_DISPATCH_TIMEOUT_S")

    def tearDown(self):
        if self._prev_dispatch_timeout is None:
            os.environ.pop("BRIDGE_DISPATCH_TIMEOUT_S", None)
        else:
            os.environ["BRIDGE_DISPATCH_TIMEOUT_S"] = self._prev_dispatch_timeout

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
                        {"type": "link.dispatch.result", "id": dispatch["id"], "text": "Hello World received"}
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
                {"type": "link.dispatch.result", "id": dispatch["id"], "text": "real"}).encode()))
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


if __name__ == "__main__":
    unittest.main()
