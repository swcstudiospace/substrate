# Web3 feasibility: go / no-go

Date: 2026-12-23. Scope: devnet and testnet only; no mainnet transaction, funds or token.

**The problem a chain has to solve here:** tamper-evident attestation of agent actions and memory commitments.
Substrate already does this: each closed hour's events and graph heads are committed to an RFC 6962 root anchored in
a Solana devnet memo, and anyone can re-derive the root from the ledger and check an inclusion proof against it
([`checkpoint_verify`](../greptime-ledger.md) does this for one event). Every option below is judged against that.

## Recommendation

**Keep Solana devnet memo anchoring and add no other chain.** Nothing else on this list improves the attestation
today; several cannot currently run.

| Option | Solves here | Test network (checked 2026-12-23) | Solana / SVM | Cost and infrastructure | Licence, audit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| Solana devnet memo (current) | Attestation, live | `api.devnet.solana.com` answers | Native | Free devnet faucet; one memo per hour | Solana runtime is public and audited; our anchor job is in-repo | **Go** (in place) |
| No additional chain | Same attestation, no new risk | n/a | n/a | Nothing new | n/a | **Go** |
| Polyhedra Expander (proofs) | Succinct proof of a root | n/a (offline prover) | n/a | 32 GB RAM to compile 66 leaves; needs AVX2; 14.7 MB proof | AGPL-3.0; no published prover audit; a transcript soundness bug was fixed 2026-01 | **No-go** for roots |
| Polyhedra zkBridge | Cross-chain messages | EVM testnets only; no Solana testnet contracts | Mainnet claim only | Relayers; no self-hosting needed | Zellic audits of 2024 contracts; none found for 2025–26 | **No-go**: no cross-chain need, no SVM testnet |
| Polyhedra EXPchain | Another L1 | Both documented testnet RPCs down (Cloudflare 1033; HTML page) | EVM only | Would add an EVM stack | Mainnet unconfirmed; ZKJ collapsed in 2025 | **No-go** |
| SVM programs on Solana devnet | On-chain verification logic | Devnet answers | Native | Program development, upgrade authority, audit | As above | **Not now**: nothing needs on-chain logic |
| SOON Stack (SVM rollup) | Own SVM chain | Testnet and devnet RPC names do not resolve | SVM; memo program present on SOON mainnet | Sequencer, DA, L1 settlement costs | See [ADR 0029](../adr/0029-soon-stack.md) | **No-go** |
| SpacetimeDB Cloud | Control plane (not attestation) | No account yet | n/a | Free tier pauses after a week idle; Pro about US$25/month (third-party figures) | BSL 1.1, converts to AGPL-3.0 with linking exception | **Module vendored, not published** |

The zkBridge/Expander leg is formally **parked** by [ADR 0032](../adr/0032-zkbridge-expander-leg-parked.md) (2026-12-27): no ZK claim attaches to EXPChain anchoring until one of that record's unblocking conditions is met.

## Expander: measured

The approved offline proof of one real anchored root works (verifier's own circuit, root and count from the chain;
wrong root and tampered proof rejected). Measured on the production CPU class (no AVX2, so prove and verify under
emulation): compile 225–241 s with 32 GB peak on each side, prove 98 minutes, verify 17 s, proof 14.7 MB for 66
leaves whose full input is about 2 KB. Re-hashing the leaves takes microseconds. Details, versions and commands:
[the tool's README](../../tools/expander-ledger-proof/README.md).

Revisit only if a verifier must be convinced of a property of records it may not read (which also needs
zero-knowledge, not provided here), and there is AVX2 hardware to prove on.

## SpacetimeDB

[ADR 0027](../adr/0027-hosted-read-copies.md) records a no-go for a SpacetimeDB **presence mirror**: latency and cost
are unmeasured without an account. That stands. The control-plane module (sessions, dispatches, steering, connector
bindings) is in `infra/spacetime-control-plane/`, access-controlled and tested, and unpublished. Publishing it needs
the owner's account and, before anything depends on it, its own decision record.

## Sources

- Expander: [prover](https://github.com/PolyhedraZK/Expander), [compiler](https://github.com/PolyhedraZK/ExpanderCompilerCollection),
  [transcript soundness fix](https://github.com/PolyhedraZK/Expander/commit/4a8c2be)
- zkBridge: [EXPchain messaging docs](https://docs.polyhedra.network/expchain/zkbridge/), [Zellic audit publications](https://github.com/Zellic/publications)
- EXPchain: [quick guide](https://docs.polyhedra.network/expchain/quick-guide/), [2026 roadmap](https://blog.polyhedra.network/polyhedra-moving-into-2026/)
- SOON: [network info](https://docs.soo.network/developers/network-info), [svmBNB shutdown](https://www.kucoin.com/news/flash/soon-to-shut-down-svmbnb-and-simpfor-fun-services-by-december-21-and-november-28), [bridge incident](https://ethbeat.org/layer2s/projects/soon)
- SpacetimeDB: [licence](https://github.com/clockworklabs/SpacetimeDB/blob/master/LICENSE.txt), [pricing](https://spacetimedb.com/pricing)
- RPC probes: read-only calls made 2026-12-23 from the production host (no transaction sent).
