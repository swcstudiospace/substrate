# Coin or token: decision note

Date: 2026-12-23. **Recommendation: do not create a coin or token.** Nothing is designed, minted or deployed. The
owner decides.

## Purpose

No need identified. Attestation uses memo transactions paid in ordinary devnet SOL; access control uses Substrate's
bearer surfaces; there is no market, incentive or third party to coordinate that a token would serve.

## Alternatives that meet the plausible motives

| Motive | Without a token |
| --- | --- |
| Pay or meter usage | Invoices or a payment processor; the FinOps numbers already exist per surface |
| Reward contributors | Money, or internal points with no transfer or market |
| Attest work | The existing anchored ledger root and inclusion proofs |
| Raise money | Equity or debt, with their ordinary rules |

## Legal and regulatory exposure

A token offered to others can be a financial product or security. Frameworks to check with counsel before any step:
ASIC's digital-asset guidance (INFO 225) in Australia, the SEC's investment-contract (Howey) analysis in the US and
MiCA in the EU; exchange or custody activity can also bring AML/CTF registration (AUSTRAC). Tax treatment of issuance
and holdings adds a further obligation. This note is not legal advice.

## Security and operating burden

- A contract to audit before launch and after every change, with an upgrade authority to protect.
- Key custody: multisig, ceremonies, rotation and an incident plan for theft of mint or treasury keys.
- Market surface: phishing, impersonation, price manipulation and support load.
- Ongoing monitoring, accounting and disclosure. These are permanent, not one-off.

## Reconsider only if

A concrete user need appears that money, points and the existing ledger cannot meet, and counsel has reviewed it.
