"""Write solana-genesis primordial accounts for a SOON L2: the L1 block info account and the
deposit transaction payer. Usage: mk_accounts.py <l1-rpc-url> <l1-info-pda> <out.yml>."""
import base64
import json
import sys
import urllib.request

L1_BLOCK_INFO_PROGRAM = "L1BLockinfo11111111111111111111111111111111"
NO_SIG_TX_PAYER = "NoSigTxPayer1111111111111111111111111111111"
SYSTEM_PROGRAM = "11111111111111111111111111111111"


def l1_block(url: str) -> dict:
    body = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": "eth_getBlockByNumber", "params": ["latest", False]}
    ).encode()
    request = urllib.request.Request(url, body, {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)["result"]


def pack_l1_block_info(block: dict) -> bytes:
    """Layout of l1-block-info-program state.rs (soonlabs/kona-soon), big endian, 145 bytes."""
    u = lambda value, size: int(value).to_bytes(size, "big")
    return b"".join(
        (
            u(int(block["number"], 16), 8),
            u(int(block["timestamp"], 16), 8),
            u(int(block.get("baseFeePerGas") or "0x0", 16), 16),
            bytes.fromhex(block["hash"][2:]),
            u(0, 8),  # sequence number
            bytes(32),  # batcher hash
            u(0, 16),  # fee overhead
            u(0, 16),  # fee scalar
            u(1_000_000, 8),  # gas
            u(0, 1),  # is_system_tx
        )
    )


def main() -> None:
    url, pda, out = sys.argv[1:4]
    block = l1_block(url)
    data = base64.b64encode(pack_l1_block_info(block)).decode()
    with open(out, "w", encoding="utf-8") as handle:
        handle.write(
            "---\n"
            f"{pda}:\n  balance: 1000000000\n  owner: {L1_BLOCK_INFO_PROGRAM}\n"
            f"  data: {data}\n  executable: false\n"
            f"{NO_SIG_TX_PAYER}:\n  balance: 1000000000000\n  owner: {SYSTEM_PROGRAM}\n"
            '  data: ""\n  executable: false\n'
        )
    print("l1 origin block", int(block["number"], 16))


if __name__ == "__main__":
    main()
