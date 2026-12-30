# ledger-zk

A zero-knowledge proof of each hourly ledger root, verified on Solana devnet.

- `guest/`: SP1 program. Private input is the hour's event hashes (`count * 32` bytes); public values are
  `root[32] || count u64 LE`, the root being RFC 6962 as in `packages/ledger/src/merkle.ts`. The hour is not part of
  the proof: it is bound by matching root and count against that hour's memo.
- `host/`: the `ledger-root-zk` binary (SP1 6.10.0, local CPU proving, Groth16 wrap with native gnark).
- `program/`: Solana program. Instruction data is `proof[356] || public_values[40]`, no accounts; any failure is
  `Custom(1)`.
- `vkey.txt`: the guest's verification key, pinned into the host and the program.

Leaves stay on this host. The binary has no network prover.

The verifier (`True-AI-Labs/sp1-solana` at `db4b894`, [succinctlabs/sp1-solana#24](https://github.com/succinctlabs/sp1-solana/pull/24))
is unmerged and unaudited. Move to upstream once it merges.

## Build

Needs: Rust 1.91.1 or newer, Go 1.24 or newer, libclang, and a running docker (the guest is built in
`ghcr.io/succinctlabs/sp1:v6.10.0`, so the vkey is reproducible). Proving wants 16+ cores and 16 GB+ RAM, about 14 GB of
it for the Groth16 wrap.

```sh
# Where libclang has no compiler headers of its own, sp1-recursion-gnark-ffi fails with `'stddef.h' file not found`.
export BINDGEN_EXTRA_CLANG_ARGS="-I$(gcc -print-file-name=include)"
cd tools/ledger-zk/host
cargo build --release --locked
```

The first `prove` downloads the circuit artifacts (about 6.2 GB) into `$HOME/.sp1/circuits`.

## Commands

```sh
ledger-root-zk vkey                             # program vkey hash, 0x + 64 hex
ledger-root-zk execute hour.json                # cycles and root, no proof
ledger-root-zk prove hour.json proof.json       # {vkey, proof, public_values, prove_ms}
```

`hour.json` comes from the ledger (store environment loaded):

```sh
bun packages/mcp-server/src/ledger-run.ts hour-leaves 2026-01-01T00:00:00Z > hour.json
```

`prove` exits non-zero if the leaves do not reproduce `root` and `count`, or the built guest's vkey differs from
`vkey.txt`.

## Before the first deploy

1. Time `execute` and `prove` under `/usr/bin/time -v` on a median hour and on the largest one.
2. Check the downloaded Groth16 verifying key is the one the program embeds. **Do not deploy if it differs.**

   ```sh
   sha256sum "$HOME/.sp1/circuits/groth16/v6.1.0/groth16_vk.bin"
   # 4388a21c687fdd5f218d7e3d13190cac4c5355818d3605fd5fb811df468ee696
   ```

## Pin the vkey

Only after a guest or SP1 change, and always followed by a rebuild (the key is compiled into `prove`) and a new
program deployment:

```sh
cd tools/ledger-zk/host
target/release/ledger-root-zk vkey > ../vkey.txt
cargo build --release --locked
```

## Test

```sh
cd tools/ledger-zk/host
cargo test --release --locked                   # guest roots against the ledger's golden vectors

target/release/ledger-root-zk prove hour.json ../program/tests/fixtures/proof.json   # a small hour, once per vkey
jq -c 'del(.vkey)' ../program/tests/fixtures/proof.json > proof.tmp && mv proof.tmp ../program/tests/fixtures/proof.json  # the test reads vkey.txt
cd ../program
cargo test --locked                             # the verifier accepts it and rejects altered copies
```

## Deploy

`cargo build-sbf` 3.0.14 (platform-tools v1.51) is in the agave 3 release on the host.

```sh
export PATH=/data/administrator/opt/agave3/solana-release/bin:$PATH
cd tools/ledger-zk/program
cargo build-sbf                                 # add --tools-version v1.52 if a dependency needs a newer cargo
solana-keygen new -o /etc/substrate/zk-program.json
/data/opt/solana-cli/v4.2.2/bin/solana program deploy -u devnet -k "$SOLANA_ANCHOR_KEYPAIR" \
  --program-id /etc/substrate/zk-program.json target/deploy/ledger_zk_verifier.so
```

A deploy costs about 1.1 SOL including the temporary buffer. After the first verified hour, make the program immutable;
an upgrade authority could otherwise swap in a program that accepts everything:

```sh
/data/opt/solana-cli/v4.2.2/bin/solana program set-upgrade-authority <program-id> --final -u devnet -k "$SOLANA_ANCHOR_KEYPAIR"
```

A devnet reset removes the program: deploy again and update `SUBSTRATE_ZK_PROGRAM_ID`. Stored proofs stay valid.

## Verify

A verify transaction that succeeds is a verified proof. `checkpoint_verify` on an event of a proven hour reports
`zk.status: verified` by simulating the stored proof with the root and count from that hour's memo.
