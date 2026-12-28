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
- EXPchain testnet (18880): ADR 0032 records it live on 2026-12-27; on 2026-12-28 its documented RPCs returned Cloudflare 1033. A chain B failure does not change the job’s exit code, so check `anchors_evm` rows rather than unit status. EXPchain offers only a testnet; no documented on-chain Expander verifier was found.
- SOON local node: not an anchor target.

## Zero knowledge

**Parked (ADR 0032):** `tools/expander-ledger-proof` proves offline that a root and leaf count are the Merkle tree of the witness leaves. It is not zero-knowledge, has no on-chain verifier and is wired to nothing. Measured without AVX2: 98 minutes to prove 66 leaves, a 14.7 MB proof.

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
