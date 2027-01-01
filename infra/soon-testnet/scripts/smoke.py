"""Smoke test a SOON testnet over JSON-RPC: health, slot rate and a faucet airdrop that must land.
Usage: smoke.py <rpc-url> [recipient-pubkey]."""
import json
import os
import sys
import time
import urllib.request

if len(sys.argv) < 2:
    sys.exit(__doc__)
URL = sys.argv[1]
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def random_address() -> str:
    """A fresh, ownerless address to airdrop to."""
    return base58(os.urandom(32))


def base58(data: bytes) -> str:
    number, text = int.from_bytes(data, "big"), ""
    while number:
        number, digit = divmod(number, 58)
        text = ALPHABET[digit] + text
    zeros = len(data) - len(data.lstrip(b"\0"))
    return ALPHABET[0] * zeros + text


RECIPIENT = sys.argv[2] if len(sys.argv) > 2 else random_address()


def call(method: str, *params: object) -> dict:
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": list(params)}).encode()
    request = urllib.request.Request(URL, body, {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"


def main() -> None:
    memo = call("getAccountInfo", MEMO_PROGRAM, {"encoding": "base64"})["result"]["value"]
    if memo is None or not memo["executable"]:
        sys.exit("the SPL Memo program is missing: this genesis was made before setup.sh loaded it")
    first = call("getSlot", {"commitment": "processed"})["result"]
    time.sleep(20)
    last = call("getSlot", {"commitment": "processed"})["result"]
    print(f"health={call('getHealth').get('result')} slot {first} -> {last} ({(last - first) / 20:.2f} slots/s)")
    for commitment in ("processed", "confirmed", "finalized"):
        print(f"{commitment}={call('getSlot', {'commitment': commitment}).get('result')}", end=" ")
    print()
    airdrop = call("requestAirdrop", RECIPIENT, 1_000_000_000)
    if "result" not in airdrop:
        print("airdrop error", airdrop.get("error"))
        sys.exit(1)
    signature = airdrop["result"]
    started = time.monotonic()
    while time.monotonic() - started < 45:
        status = call("getSignatureStatuses", [signature], {"searchTransactionHistory": True})
        entry = status["result"]["value"][0]
        if entry is not None:
            print(f"airdrop landed in slot {entry['slot']} err={entry['err']} after {time.monotonic() - started:.1f}s")
            print("balance", call("getBalance", RECIPIENT, {"commitment": "processed"})["result"]["value"])
            sys.exit(0 if entry["err"] is None else 1)
        time.sleep(1)
    print("airdrop not seen within 45s")
    sys.exit(1)


if __name__ == "__main__":
    main()
