"""The miner's calls to the substrate data plane: MCP ``tools/call`` over HTTP, fail-closed to None.

Off unless ``SUBSTRATE_DATAPLANE`` is on. Every method answers the tool's own outcome
(``{"ok": True, ...}`` or a refusal) or None when the server did not answer with one.
"""

from __future__ import annotations

import json
import os
from typing import Any

import httpx

from . import bridge

ON = frozenset({"1", "true", "yes", "on"})


def enabled() -> bool:
    return (os.environ.get("SUBSTRATE_DATAPLANE") or "").strip().lower() in ON


def _envelope(text: str) -> dict[str, Any] | None:
    """A plain JSON body, or the ``data:`` line of an SSE reply that carries the result."""
    for candidate in [text, *(line[5:] for line in text.splitlines() if line.startswith("data:"))]:
        try:
            value = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(value, dict) and "result" in value:
            return value
    return None


class DataplaneClient:
    """Authenticates as the surface of the ProposeClient it is built from."""

    def __init__(self, client: bridge.ProposeClient) -> None:
        self._propose = client
        self._url = client.url.removesuffix("/skills/propose") + "/mcp"

    def _call(self, tool: str, arguments: dict[str, Any]) -> dict[str, Any] | None:
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": tool, "arguments": arguments}}
        try:
            text = self._propose.send(self._url, json.dumps(body).encode("utf-8"),
                                      {"accept": "application/json, text/event-stream"}).text
            envelope = _envelope(text)
            content = envelope["result"]["content"][0]["text"] if envelope else None
            outcome = json.loads(content) if content else None
        except (httpx.HTTPError, bridge.BridgeError, ValueError, KeyError, IndexError, TypeError):
            return None
        return outcome if isinstance(outcome, dict) else None

    def create(self, feature: str, data: dict[str, Any]) -> dict[str, Any] | None:
        return self._call("dataplane_act", {"feature": feature, "action": "create", "input": data})

    def act(self, feature: str, key: str, action: str,
            data: dict[str, Any] | None = None) -> dict[str, Any] | None:
        return self._call("dataplane_act",
                          {"feature": feature, "key": key, "action": action, "input": data or {}})

    def query(self, feature: str, name: str) -> dict[str, Any] | None:
        return self._call("dataplane_query", {"feature": feature, "query": name})
