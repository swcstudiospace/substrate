# SOON testnet (private, single node)

A private SOON (SVM rollup) testnet for development. **Testnet only: the keys are throwaway, nothing here has value.**

## Use it

RPC is `http://127.0.0.1:8899` (websocket `:8900`), on this server's loopback only. From another machine:

    ssh -L 8899:127.0.0.1:8899 -L 8900:127.0.0.1:8900 <user>@<this server>
    solana --url http://127.0.0.1:8899 airdrop 1 <address>

| Task | Command (in this folder) |
| --- | --- |
| First set-up, or repair | `./setup.sh` (keeps existing keys and ledger) |
| Status | `docker compose ps` |
| Logs | `docker compose logs -f node` |
| Stop / start | `docker compose stop` / `docker compose up -d` |
| Smoke test | `python3 -I scripts/smoke.py http://127.0.0.1:8899` |

Containers restart by themselves after a reboot. State lives in `data/`.

## What it is, and is not

| Part | State |
| --- | --- |
| Sequencer node (SVM execution, RPC, faucet) | Runs. A block within about a second of a transaction, every 2 s when idle. |
| Settlement layer | A private Anvil chain on this server, not a public Ethereum testnet. |
| L1 contracts | Constant-answer stand-ins (`scripts/stub_l1.py`): no bridge, no deposits, no withdrawals. |
| Batcher, proposer | Not run: SOON does not publish their images. Nothing is posted to L1 and nothing is proven. |
| Node version | The only public image (`v0.7.4` tag, reports 0.7.2). No source for it is published. |
| CPU | The image needs AVX2. This server has none, so the node and Agave tools run under `qemu-x86_64` (`apt install qemu-user`, expected at `/usr/bin/qemu-x86_64`). Slower than native. |

So it is good for deploying and testing Solana programs against SOON's execution. It is not a rollup with
data availability or fraud proofs.

## Pieces

- `compose.yaml`: `l1` (Anvil), `node` (SOON under QEMU), `rpc` (nginx, the only thing with a published port;
  it refuses requests that do not address it as `127.0.0.1` or `localhost`, and cross-origin browser calls,
  and allows 100 requests a second). There is no log-in: anything running on this server, or tunnelled to it, is
  trusted. The faucet gives at most 10 SOL a request and 600 SOL a minute, and the ledger is capped at
  50 million shreds.
  `l1` and `node` sit on an internal network with no route out.
- `setup.sh`: keys, L1 stand-ins, genesis (with the L1 block info account and program), then the stack.
- `programs/build.sh`: builds the L1 block info program from `soonlabs/kona-soon` at a pinned commit.
