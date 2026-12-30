---
phase: 159-dual-chain-anchoring-proofs
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "5/5 requirements met in the repository (CDP-159-05 as an offline spike)"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "3/5 (release b8ec845e)"
  gaps_closed:
    - "CDP-159-02: auto with no pinned genesis reports the EVM leg waiting, with the reason"
    - "CDP-159-05: offline spike run and recorded"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Approve or reject the CF-LEDGER-11 spike result (docs/dataplane/ledger-proofs.md) before its on-chain verifier is deployed"
    expected: "Recorded decision; ADR 0033 decision 3 stays Proposed until then"
    why_human: "Chain deploys are owner steps"
  - test: "Per ADR 0034: set SUBSTRATE_EVM_ANCHOR=off, then follow the SP1 setup in docs/dataplane/ledger-proofs.md (build the prover, check the Groth16 verifying key, deploy the devnet verifier, set SUBSTRATE_ZK_PROOF=on with the program id and prover path, install substrate-zk.timer, restart) and run checkpoint_verify on an event of a proven hour; then make the program immutable"
    expected: "checkpoint_verify reports zk verified for the proven hour"
    why_human: "Chain deploy, host units and restart"
  - test: "With tool receipts and harness capture on, query CF-LEDGER-01 counts and the CF-LEDGER-04 proof after the hour anchors"
    expected: "Receipts chained then anchored; proof status provable, chain checked"
    why_human: "Production held no CF-LEDGER-01 records at verification time, so no per-call proof has run live"
---

# Phase 159: Dual-chain anchoring and proofs — Verification

**Goal:** receipts covered by the hourly Merkle root on Solana devnet and an optional EVM leg, with a per-call inclusion proof and honest chain health.

**Superseded in part (ADR 0034, substrate#661, merged 153bc0b4 and deployed):** the EXPchain leg is replaced by SP1 zero-knowledge proofs of hourly ledger roots, verified on Solana devnet (`SUBSTRATE_ZK_PROOF`, default off; `SUBSTRATE_EVM_ANCHOR=off`; `tools/expander-ledger-proof` removed). This supersedes CDP-159-03 ("EXPchain when reachable"): the EXPchain testnet RPCs are down, and the owner decided on zero-knowledge verification of each hourly root instead. The EVM leg code stays (CF-LEDGER-12 reads its configuration). No step of the SP1 setup was run or checked for this record.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless stated.

| ID | Status | Evidence |
|---|---|---|
| CDP-159-01 receipt inclusion proof | met (on main) | `dataplane/features/ledger/proofs.ts` (`proveCall`, `checkProof`, query `proof` answers pending while the hour is unanchored); `proofs.test.ts` (path reproduces the memo root; altered body mismatched) |
| CDP-159-02 EVM leg failures visible | met (#665) | on main: `evm-anchor.ts` `evmToggleWarning`, `anchor-run.ts` exits 1 on a refused config after chain A, CF-LEDGER-06 failing states. #665: `heldEvmLeg` in `dataplane/features/ledger/anchors.ts` reports `waiting` with its reason for `auto` with no pinned genesis; `anchors.test.ts` "Given auto with no pinned genesis, then health reports the evm leg waiting and why, without using it." |
| CDP-159-03 EXPchain when reachable | superseded by ADR 0034 (the code on main stays; the leg is not to be enabled) | `evm-anchor.ts` `preflightAutoEvm`: no answering endpoint is `waiting`, nothing written; chain id and genesis read before any intent row; `evm-anchor.test.ts`. `auto` pins genesis itself once the explorer agrees |
| CDP-159-04 completeness accounting | met (on main) | CF-LEDGER-02 (holes in `call_seq`) and CF-LEDGER-15 (spool manifest) in `dataplane/features/ledger/receipts.ts`, CF-OBSERVABILITY-05 report; clients stamp `call_seq`; `dataplane/features/ledger/receipts.test.ts` |
| CDP-159-05 ZK batch proof spike | met (#665, offline) | `docs/dataplane/ledger-proofs.md` "Offline spike results" and ADR 0033 decision 3: 505,640 constraints with `--O2` (now passed by `tools/ledger-snark/build.sh`); proving 124–221 s wall, 2.7–2.8 GB on 8 cores without AVX2 under load; proof 256 B; Solana 91,434 compute units accepted (LiteSVM); EVM `verifyProof` 215,856 gas; wrong Poseidon root, SHA-256 root or count rejected. The CF-LEDGER-11 runner timeout is raised from 120 s to 600 s |

## Notes

- The contract's `checkpoint_verify {event_id} -> ReceiptProof` was not built as such (`checkpoint_verify` verifies `session.checkpoint` events): the proof is `dataplane_query` CF-LEDGER-04 `proof` and also needs `session_id` and `period_start`; there is no per-chain `verified` flag and `checkProof` does not check the EVM transaction.
- With `SUBSTRATE_EVM_ANCHOR=auto`, health stays `ok` while chain B waits; the reason comes from config and the pin file, and the server reads the pinned genesis at boot only.
- The proof does not show that the SHA-256 and Poseidon roots cover the same leaves; only the server checks that. The spike's zkey has one local contributor and must not be deployed.
