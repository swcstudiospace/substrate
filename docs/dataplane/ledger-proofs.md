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

**Proposed, owner HITL, to be spiked:** Groth16 over BN254 with Poseidon batch commitments.

| Question for the spike | Why it matters |
|---|---|
| Verify on Solana through `alt_bn128` syscalls and on an EVM through the pairing precompile | the reason for choosing BN254 |
| Prove time and memory on a host without AVX2 | the measured blocker for Expander |
| How a Poseidon batch commitment binds to the SHA-256 hour root | otherwise the proof is about a different set of records |
| Fixed batch size with padding | one circuit, not one per leaf count |
| Trusted setup: who runs it, what is published | Groth16 needs one per circuit |
| Which property a verifier needs without reading the records | ADR 0032 found none required today |

Nothing in this section is built.
