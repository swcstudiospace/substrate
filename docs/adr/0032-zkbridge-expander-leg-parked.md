# ADR 0032: the zkBridge/Expander leg is parked; EXPChain anchoring carries no ZK claim

- **Status:** Accepted (decision record for FR-40, Substrate Data Forensic Continuum W7 Step 9)
- **Date:** 2026-12-27
- **Affects:** the EVM anchor leg (chain B) and every programme claim made about EXPChain

## Context

Chain B is built and configured for the EXPChain testnet, not live: nothing has been anchored
there and no genesis hash is pinned. With `SUBSTRATE_EVM_ANCHOR=auto` it switches itself on
when the testnet answers (`packages/mcp-server/src/evm-anchor.ts`). The leg consists of hourly
memo anchoring of hour-roots, genesis pinning, a witness endpoint that corroborates mined anchor
transactions at verify time, and the `anchors_evm` ledger table. It provides memo anchoring and
witness corroboration.
It provides **no zero-knowledge verification**: there is no zkBridge messaging and no
Expander proving anywhere in the anchor path, and no code in this repository calls either.

The zkBridge/Expander leg was carried as an unexamined assumption — a reader of the
programme record could believe EXPChain contributes ZK verification today. It does not,
and on the current estate it cannot:

- **AVX2 blocker (measured, not theoretical).** The production CPU class (Xeon E5-2697 v2)
  has no AVX2. Expander prove and verify run only under emulation: compile 225–241 s with
  32 GB peak per side, prove 98 minutes, verify 17 s, for a 14.7 MB proof of 66 leaves whose
  full input is about 2 KB — against microseconds to re-hash the leaves. Details in
  [`docs/web3/feasibility.md`](../web3/feasibility.md) and `tools/expander-ledger-proof/`.
- **zkBridge has nothing to bridge to.** EVM testnets only, no Solana/SVM testnet contracts;
  the estate has no cross-chain message need (feasibility.md, checked 2026-12-23). The 2024
  contracts carry Zellic audits; none were found for 2025–26.
- **No verifier requirement needs ZK.** Today's verifier re-derives the root from the ledger
  and checks inclusion against the anchored memo (`checkpoint_verify`). Zero-knowledge
  would serve a verifier who must be convinced of a property of records it may not read;
  no such verifier exists in the estate.

## Decision

**The zkBridge/Expander leg is PARKED.** No build is scoped, scheduled or implied.

Until one of the unblocking conditions below is met, every EXPChain claim — in programme records,
dashboards, reports and conversation — carries the caveat in so many words: **chain B is
memo anchoring with witness corroboration; it is not ZK verification, and EXPChain
contributes no zero-knowledge property to the estate today.**

## Unblocking conditions

There are two separate conditions. Each one is complete in itself; meeting either is enough
to re-examine what it covers.

**Condition A — the leg as a whole (Expander proving and ZK verification).** Re-examined
only when **both** hold:

1. AVX2-capable hardware is available to prove on (a host whose CPU exposes AVX2; the
   current production class does not), **and**
2. a concrete verifier requirement exists that needs zero-knowledge — a property of
   records a verifier must be convinced of without reading them.

**Condition B — zkBridge only.** Re-examined only when **all three** hold:

1. a published, audited prover/contract set exists, **and**
2. zkBridge has an SVM testnet presence, **and**
3. the estate has a real cross-chain message need.

Condition B reopens only the zkBridge question; it does not reopen Expander proving.
Meeting either condition reopens the question as a new decision record; it does not unpark
the leg by itself.

## Consequences

- Chain B continues as built: memo anchoring, genesis pinning, witness corroboration,
  circuit breakers. Nothing about this record changes running code.
- FR-35/FR-36/FR-38/FR-39 (pre-send review, payload minimisation, keystore hygiene,
  chain-identity fallback) remain memory-fabric lane items on their own merits; this
  record decides only the zkBridge/Expander question.
- The feasibility table's No-go verdicts for Expander and zkBridge (2026-12-23) are
  confirmed and now carry this record as the formal decision behind them.
