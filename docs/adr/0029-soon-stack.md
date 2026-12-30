# ADR 0029: no SOON Stack rollup; anchoring stays on Solana devnet

- **Status:** Proposed (the owner decides)
- **Date:** 2026-12-23
- **Affects:** the anchor job and Web3 plans only; no code changes

## Context

SOON Stack runs a Solana Virtual Machine rollup over another chain (settlement on Ethereum or similar; optional
third-party data availability). The idea was to anchor SpacetimeDB-held records onto a SOON SVM test network.

A read-only spike on 2026-12-23, sending no transaction, found:

- `rpc.testnet.soo.network` and the svmBNB testnet name are CNAMEs with no address; `rpc.fc.devnet.soo.network` does
  not exist. No SOON test network is reachable.
- `rpc.mainnet.soo.network` answers (`solana-core` 2.0.14), and the SPL Memo program our anchor writes to is deployed
  and executable there. Our memo format would port; mainnet is out of scope.
- SOON shut down soonBase (March 2026) and announced the end of svmBNB (December 2026). Its bridges were halted by an
  abnormal-withdrawal incident on 2026-10-31 and reopened on 2026-11-04.
- Running our own SOON chain means operating a sequencer, data availability and settlement (or buying them as a
  rollup service) with their costs; no public repository was found that starts a complete local SOON devnet.

## Decision

Do not build on SOON Stack now. Keep the hourly Solana devnet memo anchor, which already gives the attestation a
rollup was meant to add. Build no SpacetimeDB-to-SOON relay; the proposed flow (hashes and receipts with an
idempotency key, signature and confirmation written back) is not confirmed and has no test destination.

## Consequences

- No new chain, keys, costs or operational surface.
- Revisit when SOON offers a reachable public test network, and a concrete need requires on-chain logic or a separate
  SVM chain. Then: confirm the data flow with the owner first, and prototype behind a flag on that test network.

## Update, 2026-12-29 (owner decision)

A private single-node SOON testnet now runs on this host (`infra/soon-testnet/`). The owner decided to use it rather than
leave it idle: an operator-run second copy of the hourly anchor memo (`SUBSTRATE_SOON_ANCHOR`, off by default) and a place
to stage the zk verifier program. There is still no public SOON rollup and no SpacetimeDB relay, devnet stays the anchor,
and SOON never counts toward the anchor quorum: we hold its keys and its only validator.
