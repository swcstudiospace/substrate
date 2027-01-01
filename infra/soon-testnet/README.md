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
- `setup.sh`: keys, L1 stand-ins, genesis (with the L1 block info account and program, and the SPL Memo programs), then the stack.
- `programs/fetch-memo.sh`: the SPL Memo programs (`MemoSq4…`, and `Memo4…`, which the v4 Solana CLI sends to) as deployed on
  Solana devnet, checked against `programs/memo.sha256`.
- `programs/build.sh`: builds the L1 block info program from `soonlabs/kona-soon` at a pinned commit.

## Second witness of the hourly anchor

With `SUBSTRATE_SOON_ANCHOR=on` the anchor job sends each hour's devnet memo, byte for byte and with the same key, to this
chain too (`anchors_soon` table), and `checkpoint_verify` reports it as `soon` with `trust: "operator-run"`. We run the only
validator and hold its keys, so it is a second copy that survives a devnet outage or reset, not third-party evidence: it
never counts toward the quorum or the top-level `status`. It is also where the zk verifier program can be staged by hand
(`solana program deploy --url http://127.0.0.1:8899 --use-rpc`).

| Setting | Value |
| --- | --- |
| `SUBSTRATE_SOON_ANCHOR` | `on` (default off) |
| `SUBSTRATE_SOON_RPC_URL` | unset for `http://127.0.0.1:8899` |
| `SUBSTRATE_SOON_GENESIS` | the genesis hash `setup.sh` printed; another genesis is refused |

The job tops the anchor key up from the faucet when it holds under 1 SOL, and backfills the last 7 days, 24 hours a run.

### Regenerating an existing genesis

A chain made before both Memo programs were loaded cannot take the anchor job's memos. The data is test-only; move it aside
rather than delete it. Keys in `data/keys` are kept.

    docker compose stop node rpc
    sudo mv data/store data/store.pre-memo
    sudo mv data/rollup.json data/rollup.json.pre-memo
    ./setup.sh    # prints the new genesis hash

Then stop `chain-bridge`, delete `/var/lib/chain-bridge/state.json` and start it again (the slot restarts at zero, which its
health tracker would otherwise read as a stall). A later reset needs a new `SUBSTRATE_SOON_GENESIS`; rows of the old
genesis stop being read.
