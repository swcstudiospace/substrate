# ADR 0034: each hourly ledger root gets an SP1 zero-knowledge proof, verified on Solana devnet

- **Status:** Accepted (owner decision, 2026-12-29)
- **Date:** 2026-12-29
- **Supersedes:** [ADR 0032](0032-zkbridge-expander-leg-parked.md)
- **Affects:** verification of anchored hours; the EXPchain leg of the anchor job

## Context

The zero-knowledge part of the programme pointed at EXPchain, whose testnet RPCs are down, and at Expander, which cannot
prove on this host (no AVX2). ADR 0032 parked it until AVX2 hardware and a verifier that needs zero-knowledge both
exist. The owner decided to replace the down EXPchain leg with zero-knowledge verification of each hourly root on Solana
devnet, which overrides those two conditions.

The CF-LEDGER-11 circuit (`tools/ledger-snark`) cannot carry this: it proves a Poseidon root, binds the SHA-256 root only
as a public input, and is capped at 1024 leaves. RISC Zero was rejected: the deployed devnet router has no fixed
verifier registered, and its Groth16 wrap needs CPU features this host lacks.

## Decision

- SP1 v6.10.0, proving on this host's CPU with a Groth16 wrap (`tools/ledger-zk`). The guest recomputes the RFC 6962
  root of the hour's event hashes; the public values are `root ‖ count`. The leaves are private input and never leave
  the host; the network prover is never used.
- Our own small verifier program on devnet, with the guest's verification key pinned, so a proof of any other program is
  refused. It is made immutable after the first verified hour.
- A separate job and timer (`substrate-zk`), one hour per run, so the hourly memo anchor stays fast.
- `checkpoint_verify` reports `zk` by simulating the stored proof with the root and count of the chain memo. Only a
  `mismatch` changes the result's status.
- Off by default: `SUBSTRATE_ZK_PROOF`.
- The EXPchain memo leg is switched off (`SUBSTRATE_EVM_ANCHOR=off`). Its code stays; removing it is a separate change
  because CF-LEDGER-12 reads its configuration.
- `tools/expander-ledger-proof` is deleted: it needs AVX2 and nothing calls it.

## What is claimed

A verified proof shows that some set of `count` 32-byte leaves, known to the prover, has the anchored root. The proof
does not reveal the leaves. It says nothing about whether the events are true or complete, and which hour it belongs to
comes from the memo, not the proof. No zero-knowledge property is claimed beyond what the Groth16 proof of SP1's pipeline
gives.

## Consequences

- The Solana verifier for SP1 v6 is an unmerged, unaudited third-party branch, pinned by revision. Move upstream when it
  merges. The Groth16 verifying key must match the official circuit artefacts before any deploy.
- Proving takes hours of CPU per hour of ledger at worst; if the host cannot keep up, the newest hours are proved first
  and older ones age out of the 72-hour window.
- A devnet reset removes the program: deploy again and set the new id. Stored proofs stay valid.
