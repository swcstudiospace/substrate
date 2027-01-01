"""Install stand-ins for the L1 contracts the SOON node reads at start-up.

The real L1 contracts are not published. Each stand-in returns a constant: the sequencer list getter
answers with one sequencer (from L2 height 0), every other call answers with a placeholder address.
Usage: stub_l1.py <l1-rpc-url> <sequencer-identity.json>."""
import json
import sys
import urllib.request

SYSTEM_CONFIG = "0x" + "11" * 20
PLACEHOLDER = "22" * 20
SEQUENCER_LIST_SELECTOR = "47c6759b"


def bytecode(words: list[str]) -> str:
    """EVM code: return `words` for the sequencer list selector, the placeholder address otherwise."""
    head = "5f3560e01c63" + SEQUENCER_LIST_SELECTOR + "1460"
    other = "7f" + PLACEHOLDER.rjust(64, "0") + "5f5260205ff3"
    destination = len(head) // 2 + 2 + len(other) // 2
    stores = "".join("7f" + word + "61" + format(i * 32, "04x") + "52" for i, word in enumerate(words))
    body = "5b" + stores + "61" + format(len(words) * 32, "04x") + "5ff3"
    return "0x" + head + format(destination, "02x") + "57" + other + body


def main() -> None:
    url, identity = sys.argv[1:3]
    with open(identity, encoding="utf-8") as handle:
        public_key = bytes(json.load(handle)[32:]).hex()  # only the public half is used
    # ABI: offset 0x20, length 1, element (l2Height = 0, sequencer public key)
    words = [format(32, "064x"), format(1, "064x"), format(0, "064x"), public_key]
    for address in (SYSTEM_CONFIG, "0x" + PLACEHOLDER):
        body = {"jsonrpc": "2.0", "id": 1, "method": "anvil_setCode", "params": [address, bytecode(words)]}
        request = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json"})
        with urllib.request.urlopen(request, timeout=10) as response:
            answer = json.load(response)
        if "error" in answer:
            raise SystemExit(f"anvil_setCode failed: {answer['error']}")
    print("L1 stand-ins installed")


if __name__ == "__main__":
    main()
