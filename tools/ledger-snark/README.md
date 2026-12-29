# ledger-snark: the period-root proof (CF-LEDGER-11)

A Groth16 proof that one hour's events have a given Poseidon Merkle root, checked by a program on Solana **devnet**.
SHA-256 anchoring does not depend on it. While `SUBSTRATE_SNARK` is off, or the tools or artefacts are missing, no
Poseidon root is computed and no batch can be committed.

- `circuit/period_root.circom`: the circuit (up to 1024 leaves per hour).
- `build.sh`: compiles one circuit version and runs its setup.
- `program/`: the devnet verifier (`groth16-solana`); the circuit's verification key is compiled into it.

## Operator steps

A human approves before any deployment: answer the batch's HITL question with `approve`.

1. Install `circom` 2.1+, `snarkjs`, a [circomlib](https://github.com/iden3/circomlib) checkout, and Agave's
   `cargo build-sbf` with recent platform tools. Get a powers-of-tau file prepared for phase 2, of at least 2^19 constraints (for example
   `powersOfTau28_hez_final_19.ptau`; check its BLAKE2b hash against the table in the snarkjs README). `build.sh`
   compiles with `--O2` (505,640 constraints); without it the circuit has 1,075,738 and needs a 2^21 file.
2. Build the artefacts (choose a new version name for every build):

   ```sh
   export SUBSTRATE_SNARK_DIR=<artefact directory>
   CIRCOMLIB=<circomlib checkout> tools/ledger-snark/build.sh v1 <powers-of-tau.ptau>
   ```

   The phase-2 setup has one contributor. Whoever keeps that randomness could forge proofs; `build.sh` draws it from
   `/dev/urandom` and discards it.
3. Build the verifier with that version's key, then, after approval, deploy it to devnet:

   ```sh
   cd tools/ledger-snark/program
   GROTH16_VK_DIR="$SUBSTRATE_SNARK_DIR/v1" cargo build-sbf
   solana program deploy --url devnet --keypair <funded devnet keypair> target/deploy/ledger_snark_verifier.so
   ```

4. Add the printed program id to `$SUBSTRATE_SNARK_DIR/v1/circuit.json`: `{"depth":10,"program_id":"<id>"}`.
5. Configure the server and restart it:

   | Variable | Value |
   | --- | --- |
   | `SUBSTRATE_SNARK` | `on` |
   | `SUBSTRATE_SNARK_DIR` | the artefact directory |
   | `SUBSTRATE_SNARK_SNARKJS` | the `snarkjs` command, when it is not on `PATH` |
   | `SUBSTRATE_ARTEFACTS`, `SUBSTRATE_ARTEFACT_DIR` | `on`, where proofs are kept |
   | `SOLANA_ANCHOR_PUBKEY`, `SOLANA_RPC_URL` | a funded devnet account and endpoint |

Then, per hour: create the `CF-LEDGER-11` record (`period_start`, `circuit_version`), and run `commit`, `prove` and
`verify`. `commit` asks the approval question on the HITL bus (it needs the index database); an operator other than the
record's creator must answer `approve` before `verify`. `verify` simulates a transaction calling the program on devnet,
so it spends nothing.
Each `snarkjs` call must finish within 10 minutes. The offline spike
([measurements](../../docs/dataplane/ledger-proofs.md#offline-spike-results)) saw `groth16 prove` take 124 and 221
seconds on 8 cores of a heavily loaded host without AVX2.

For an EVM, `snarkjs zkey export solidityverifier <version>/final.zkey Verifier.sol` writes a contract for the
same key and public signals. Nothing in this repository deploys or calls it.
