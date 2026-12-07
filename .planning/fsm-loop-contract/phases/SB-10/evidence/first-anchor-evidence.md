# Evidence pack — first-anchor authorization (SB-10.2)

For the bus item `sb6-first-train-submit` (filed at SB-6;
consolidated here). The submit is the owner's act to authorize;
nothing in this program signs, submits, or reads a key.

## The machinery is shipped and proven

- **SB-6 (PR #283, merged 2026-12-07, commit 22b65f8f)** shipped
  the Stack Release Train: closeout intake in UT-8's declared
  format (recompute-verified hashes, immutable closeouts),
  migrations 61–62, the joint Merkle construction (declared leaf
  order, the hourly root last), and `train_citation` serving
  inclusion proofs verified by the facade before serving.
  Suites: 11/11 unit (hash identity against an independent port
  of UT-8's algorithm, every citation position verified under
  UT-8's own verifier), 1/1 against a live Postgres, full verify
  14,363 pass / 0 fail.
- **The dry-run record** (SB-6's phase folder,
  `dry-run-record.json`): a run over the four FSM programs'
  closeout shapes — joint root `9064ac1f…`, four citations,
  `stored: false`, `submitted: false`, produced by the
  operator-run `train-run.ts dry-run` with the in-memory driver.
- **UT-8 (Ultrathink's side) shipped**: `train-proof.ts` (the
  format, `ciVerdictHashOf`, `verifyInclusionProof`), the
  completion-report train section, and the `train-proof` ship
  precondition. Its SUMMARY records the same gate: "The first
  real devnet submit is owner-authorised and is SB-6's act. UT-8
  submits nothing, signs nothing, touches no wallet or key." The
  hourly anchor leg on the Ultrathink side waits on this same
  authorization.
- **This program's real closeout exists** (`substrate-closeout.json`
  in SB-10's folder): agent-substrate's record over its nine
  shipped phase PRs (#272, #273, #275, #278, #280, #281, #282,
  #283, #285 — all MERGED with green CI), treeHash = origin/main's
  tree at SB-9's merge, ciVerdictHash `43cecdbc…` over the nine
  receipts, closeout hash `b292f961…` computed through SB-6's
  shipped intake. The sibling programs file theirs at their own
  closes (Ultrathink and Swarm still in flight; Realm's program
  never ran — named, not hidden).

## What authorization would and would not do

Authorize: the train's hourly automation (or an operator run) may
submit ONE joint root for a run built over filed closeouts,
memo-only, roots only, under the existing signer policy — the
anchor record shape SB-6 already builds with `submitted: false`.
It would not: expose any content (ADR 0006 memo-only rule),
authorize any other transaction, or enrol any new signer.

## State as the owner left it

Asked (SB-6's filing, 2026-12-07, and carried in every program
report since the Prompt 4C T3 gate) and not yet answered.
SPE-45268 stays open as the live gate issue; SB-6.3 was
deliberately never marked done.
