# Ledger and proofs

`mcp/` is `packages/mcp-server/src/`.

## In code today

1. Each event hash covers every other field including `prev`; the chain is per session (`mcp/event.ts`, `mcp/greptime.ts`). There is no global chain.
2. The hourly job orders an hour’s events by `(ingested_at, event_id)` and builds an RFC 6962 Merkle root (`mcp/greptime.ts`, `packages/ledger/src/merkle.ts`).
3. It sends a memo `substrate:v1:<hour>:<root>:<count>` (v2 appends a graph-heads root) to Solana devnet with a zero-value transfer (`mcp/anchor.ts`, `packages/ledger/src/memo.ts`).
4. With `SUBSTRATE_EVM_ANCHOR` on, the same memo is sent as calldata of a zero-value EVM transaction and recorded in `anchors_evm` (`mcp/evm-anchor.ts`). `SUBSTRATE_ANCHOR_QUORUM` decides whether one or both chains are required.
5. `checkpoint_verify` recomputes the root and an inclusion proof and compares with the on-chain memo (`packages/ledger/src/merkle-proof.ts`).

The MCP audit chain (`packages/audit`) is separate: its head goes to Databend daily and is not anchored on a chain.

## What v2 adds

A tool call is a `tool.call` event with `payload.action = "tool.receipt"` ([types.md](types.md)). It needs no new proof machinery: it is one more leaf of its session chain and of its hour’s tree.

```mermaid
sequenceDiagram
  participant H as Harness
  participant S as Substrate
  participant L as GreptimeDB ledger
  participant A as Anchor job
  participant C as Chains
  H->>S: tool.receipt capture (digests, key names)
  S->>L: tool.call event (prev = session tip)
  S-->>H: event id and hash
  A->>L: leaves of the closed hour
  A->>C: root memo (devnet, optional EVM)
  Note over H,C: later: checkpoint_verify gives the per-call inclusion proof
```

No transaction is sent per call. An hour is anchored after it closes; the unit file notes about two hours of pending time (`infra/vps/substrate-anchor.timer`).

## What a proof shows, and what it does not

- It shows that this event, with these digests, was in the ledger when the hour’s root was published.
- It does not show that the tool did what the summary says, that the digests match any particular arguments unless the holder of the arguments rehashes them, or that every call was reported. Capture is client-side; a skipped hook leaves no trace.
- A devnet memo is evidence, not a production-chain guarantee (ADR 0006).

## Status

- Solana devnet: the last recorded read-back shows the newest anchor on 2026-11-28 (`.planning/issue-programming/cross-resource-fabric-100.md:14`). Restoring the job is a precondition for any "anchored" claim.
- EXPchain testnet (18880): replaced by the zk proofs below (ADR 0034); its documented RPCs returned Cloudflare 1033 on 2026-12-28. Set `SUBSTRATE_EVM_ANCHOR=off`.
- SOON local node: an operator-run witness of the devnet memo (`SUBSTRATE_SOON_ANCHOR`, `infra/soon-testnet/README.md`), never part of the quorum.

## Zero knowledge

### SP1 proof of each hourly root (`SUBSTRATE_ZK_PROOF`, ADR 0034)

`substrate-zk.timer` takes the newest anchored hour of the last 72 that has no verified proof, checks that the ledger's event hashes still give the anchored root and count, proves that on this host (`tools/ledger-zk`, SP1 v6.10.0, Groth16), stores the proof in `anchors_zk` and sends it to our verifier program on devnet. The public values are `root ‖ count`; the event hashes are private input and never leave the host. A successful transaction is a verified proof.

`checkpoint_verify` then carries `zk: {status, program_id, signature, reasons}`. The stored proof is simulated on devnet with the root and count of the hour's chain memo: `verified`, `pending` (no proof yet), `unverified` (configuration, RPC or unread memo) or `mismatch` (the program rejects a proof that was sent to it, or the stored proof is for another root). A rejected proof that was made for another program id, or never sent, is `unverified`. Only `mismatch` changes the top-level `status`.

It does not show that the events are true or that every call was captured, and the hour is bound by the memo, not the proof.

Setup, in order:

1. `mkdir -p /data/substrate-zk/bin`; build the prover (`tools/ledger-zk/README.md`) and install `ledger-root-zk` there.
2. Time `execute` and `prove` on a median and on the largest hour (`ledger-run.ts hour-leaves`). Check the Groth16 verifying key hash, then build and deploy the program.
3. Set `SUBSTRATE_ZK_PROOF=on`, `SUBSTRATE_ZK_PROGRAM_ID` and `SUBSTRATE_ZK_PROVER=/data/substrate-zk/bin/ledger-root-zk`; install `infra/vps/substrate-zk.{service,timer}` and its drop-ins (where bun is not under `/root`, copy `substrate-zk.service.d/20-host-paths.conf.example` to `20-host-paths.conf` and set the path); `systemctl enable --now substrate-zk.timer`; restart `substrate-mcp`.
4. Check with `checkpoint_verify` on an event of a proven hour, then make the program immutable.

The anchor key pays about 5000 lamports per proof.

### CF-LEDGER-11 (Poseidon batch proof)

**Proposed, owner HITL:** Groth16 over BN254 with Poseidon batch commitments (`tools/ledger-snark`, CF-LEDGER-11, off while `SUBSTRATE_SNARK` is off). The offline spike below has been run. No verifier is deployed, on Solana or on an EVM, and no transaction was sent.

### Offline spike results

Circuit: one hour of 1 to 1024 leaves, padded with zeros; public signals are the Poseidon root, the SHA-256 root as two 128-bit halves and the leaf count. Tools: circom 2.2.3, snarkjs 0.8.1, circomlib 2.0.5, groth16-solana 0.3, Agave platform tools 1.58, Foundry 1.11.0, and the Hermez `powersOfTau28_hez_final_19.ptau` (BLAKE2b checked). Host: Xeon E5-2697 v2 (AVX, no AVX2), jobs niced and pinned to 8 cores, load average 160 to 250 on 48 threads. Wall times are therefore pessimistic; CPU time is given where it differs much.

| Step | Wall time | Peak memory | Result |
|---|---|---|---|
| Compile, circom default | 3 min 14 s | 0.9 GB | 1,075,738 constraints (511,782 non-linear): needs a 2^21 file |
| Compile, `--O2` (now used by `build.sh`) | 3 min 2 s | 2.7 GB | 505,640 constraints, none linear: fits 2^19 |
| `groth16 setup` | 13 min 4 s (3,206 CPU s) | 4.5 GB | |
| `zkey contribute` | 2 min 34 s (612 CPU s) | 0.6 GB | `final.zkey` 283.8 MB, witness program 3.8 MB |
| Witness calculation | 4 to 8 s | 0.3 GB | |
| `wtns export json` (how the server reads the Poseidon root) | 81 s (53 CPU s) | 0.2 GB | |
| `groth16 prove`, 1024 leaves | 221 s (315 CPU s) | 2.8 GB | |
| `groth16 prove`, 3 leaves | 124 s (272 CPU s) | 2.7 GB | same circuit, so the difference is host load |
| `groth16 verify` with snarkjs | 4 to 25 s | 0.5 GB | |

| Size and verifier cost | Value |
|---|---|
| Proof | 256 bytes uncompressed (A 64, B 128, C 64) |
| Public inputs | 4 words of 32 bytes |
| Solana instruction data, transaction | 384 bytes, 554 bytes |
| Solana program | 22,536 bytes (`cargo build-sbf`); verification key 3.5 KB of JSON |
| Solana compute units | 91,434 accepted, 91,453 rejected (default limit 200,000) |
| EVM `verifyProof` | 215,856 gas, plus calldata (388 bytes) and the base transaction cost; contract code 1,636 bytes |

Wrong values are rejected by every verifier tried:

- snarkjs refuses a proof whose public Poseidon root is changed by one (`Invalid proof`).
- The Solana program, run in LiteSVM 1.6.6 through the server's own `verifyOnDevnet` (only the genesis-hash answer and the RPC transport replaced), accepts the right statement and rejects a wrong Poseidon root, SHA-256 root or count with `Custom(1)`, for 1024 and for 3 leaves. `solana-test-validator` 4.5.2 does not start on this host (it requires AVX2), and devnet was not used.
- The exported Solidity verifier, run with `forge test`, accepts the proof and returns `false` when any one of the four public signals is changed.

What the spike settles, and what it leaves open:

| Question | Answer |
|---|---|
| Verify on Solana through `alt_bn128` and on an EVM through the pairing precompile | both work offline, with the costs above |
| Prove without AVX2 | works, about 2.7 to 2.8 GB; unlike Expander it is minutes for 1024 leaves |
| The server's 120-second limit on each command | `prove` exceeded it on the loaded host, and the server's run was stopped. Before turning `SUBSTRATE_SNARK` on, prove on a host that stays under the limit, or raise the limit for this command, or use a native prover |
| How the Poseidon commitment binds to the SHA-256 hour root | it does not inside the circuit: the SHA-256 root is a public input the proof is tied to, and only the server, holding the leaves, checks that both roots cover the same leaves. A verifier without the records learns nothing about that link. Proving it needs SHA-256 in the circuit |
| Fixed batch size with padding | yes, one circuit for 1 to 1024 leaves; an hour with more cannot be proved |
| Trusted setup | the spike's phase-2 setup had one local contributor and its artefacts must not be deployed; production needs a decision on who contributes and what is published |
| Which property a verifier needs without reading the records | still open: ADR 0032 found none required today |

Deploying a verifier on either chain needs the owner's approval.
