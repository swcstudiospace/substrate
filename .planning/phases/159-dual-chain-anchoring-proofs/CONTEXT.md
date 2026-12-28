# Phase 159: Dual-chain anchoring and proofs

Milestone v1.23 Continuum data plane v2. Wave 3. Run scope: designed only, not built this run.

## Goal

Receipts are covered by the hourly Merkle root on Solana devnet and an optional EVM leg, with a per-call inclusion proof and honest chain health.

## Context

Receipts are ledger events, so the existing hourly root already covers them. No per-call transaction is sent. The EVM leg fails quietly: every chain B error leaves the unit green. EXPchain testnet (18880) RPCs returned Cloudflare 1033 on 2026-12-28. Expander is parked (ADR 0032; no AVX2).

## Contracts

### Per-call proof

```ts
interface ReceiptProof {
  receipt_id: string; event_id: string; event_hash: string;
  hour: string; root: string; leaf_index: number; path: string[];
  chains: Array<{ chain: "solana-devnet" | "evm"; tx: string; verified: boolean }>;
}
```

## Requirements and acceptance

### CDP-159-01: Receipt inclusion proof

Return root, path and anchor transactions for one receipt, and refuse while the hour is unanchored.

- Given an anchored hour, When the proof is requested, Then recomputing the path yields the memo root
- Given an unanchored hour, When requested, Then the reply says pending and contains no proof
- Given a tampered leaf, When verified, Then verification fails

```bash
checkpoint_verify { event_id }  ->  ReceiptProof
```

### CDP-159-02: EVM leg failures are visible

A refused config or runtime failure marks chain B unhealthy and is reported; chain A still succeeds.

- Given SUBSTRATE_EVM_ANCHOR=on with no genesis for expchain, When the job runs, Then health names the problem
- Given a toggle typo, When the job starts, Then it warns

```ts
type ChainLegStatus = { leg: "evm"; state: "off" | "ok" | "refused" | "failed"; reason?: string; at: string };
```

### CDP-159-03: EXPchain when reachable

Keep chain B off until an operator confirms an RPC answers and pins genesis.

- Given an RPC returning HTTP 530, When the job runs, Then no intent row is left pending forever

```bash
SUBSTRATE_EVM_ANCHOR_NETWORK=expchain SUBSTRATE_EVM_GENESIS=0x... SUBSTRATE_EVM_RPC_URL=https://...
```

### CDP-159-04: Completeness accounting

Per session, compare harness call sequence with stored receipts so gaps are visible. Gaps are reported, not proven away.

- Given calls 1,2,4 received, When reconciled, Then 3 is reported missing

```sql
SELECT session_id, count(*) AS stored FROM tool_call_receipts GROUP BY session_id;
```

### CDP-159-05: ZK batch proof spike (proposed, HITL)

Offline spike of Groth16 over BN254 with Poseidon batch commitments, verifiable with Solana alt_bn128 syscalls and the EVM pairing precompile. No deployment.

- Given a fixed-size padded batch, When proved and verified offline, Then proving time, memory and verifier cost are recorded
- Given a wrong root, When verified, Then it is rejected

```ts
public inputs: (batch_commitment: Poseidon, leaf_count)   // decision: ADR only after the spike
```

## Dependencies

phase 156, phase 158

## Operator-gated steps

- Pin EXPchain genesis and enable the EVM leg
- Fund signers and faucet requests
- Approve the ZK spike result before any on-chain verifier

## Related Plane issues

- SUBSTRATE-354 (EVM leg silent no-op)
- SUBSTRATE-403, SUBSTRATE-404, SUBSTRATE-405, SUBSTRATE-406 (tool-call proofing leg)

## Out of scope

- Per-call transactions
- Reopening Expander
- SOON as attestation (private local testnet, rehearsal only)

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
