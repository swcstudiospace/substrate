# Offline Expander proof of one anchored ledger root

Proves, with Polyhedra's Expander (GKR), that a Substrate hourly ledger root is the RFC 6962 Merkle tree hash of that
hour's event hashes: the tree `packages/ledger/src/merkle.ts` builds and the Solana devnet anchor memo commits to.
The root and leaf count are public; the leaf hashes are the witness. It is **not zero-knowledge**. Nothing in
Substrate builds or calls it. AGPL-3.0, like Substrate and Expander.

## Run it

```sh
# 1. The hour's input, read-only from the ledger (root must match the hour's devnet memo).
bun packages/mcp-server/src/ledger-run.ts hour-leaves 2026-12-20T00:00:00Z > hour.json   # or: substrate ledger hour-leaves …

# 2. Build, then compile the circuit for that leaf count: once for the prover, once for the verifier.
docker build -t ledger-root-proof tools/expander-ledger-proof
docker run --rm -v "$PWD:/data" ledger-root-proof ledger-root-proof compile 66 /data/prover
docker run --rm -v "$PWD:/data" ledger-root-proof ledger-root-proof compile 66 /data/verifier

# 3. Prove, then verify against the root and count from the chain.
docker run --rm -v "$PWD:/data" ledger-root-proof ledger-root-proof prove /data/hour.json /data/proof orion /data/prover
docker run --rm -v "$PWD:/data" ledger-root-proof ledger-root-proof verify /data/proof <root> 66 orion /data/verifier
```

`prove` and `verify` need AVX2. On an older x86 CPU put `qemu-x86_64 -cpu max` before the binary (slow).
The verifier compiles its own circuit and builds the public input from the root you pass; it also rejects a proof
whose claimed output is not zero, which Expander's `verify` does not check.

## Measured: one real hour

Hour `2026-12-20T00:00`, 66 events, root `834dca2a563c1565ba87d57811680b1d091208923a28d2d2865ceff3706f39b4`
(equal to the hour's anchor memo). Host: Xeon E5-2697 v2 (AVX, **no AVX2**), 24 cores given to the container;
`prove` and `verify` ran under QEMU emulation, so their times are not representative of native AVX2 hardware.

| Step | Time | Peak memory |
| --- | --- | --- |
| compile (native, each side) | 225–241 s | 32 GB |
| witness (emulated) | 701 s | |
| prove, Orion (emulated) | 5885 s | 13 GB |
| verify (emulated) | 17 s + circuit load | 4 GB |

The proof is **14.7 MB** (2 leaves: 3.5 MB). Re-hashing the 66 leaves to check the same root takes microseconds
and 2 KB of input. A wrong root and a tampered proof were both rejected.

## Pinned versions, and why

- ExpanderCompilerCollection `14c605b` with Expander `01a35d8` (both 2026-03-20), pinned in `Cargo.lock`.
  Later Expander commits call GPU functions unconditionally and fail to link on a CPU.
- Commitment scheme: Orion. ECC's default M31 configuration uses the **Raw** commitment, which puts the whole witness
  in the proof. Expander labels its setup call `testing_only`; Orion needs no trusted setup.
- The pinned Expander includes `4a8c2be` (public inputs bound into the Fiat–Shamir transcript), a soundness fix this
  proof depends on.
- No published audit of the Expander prover was found.
