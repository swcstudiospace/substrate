# SB-6 CONTEXT — The Joint Anchor · SPE-45225

## Locked decisions (discuss step, from UPLIFT.xml + sibling evidence)

1. **The train format is UT-8's, verbatim.** Ultrathink's UT-8
   (shipped) declares the record — `{ project, milestone, treeHash,
   ciVerdictHash }`, field names exactly as in
   `src/workflow/train-proof.ts` — and the closeout hash as sha256
   over the record's canonical JSON (keys sorted at every depth).
   SB-6's intake recomputes the hash with the same canonicalisation
   and refuses a presented closeout hash that does not recompute.
   The intake does not rename fields to this repo's snake_case
   habits: the hashed record is the sibling's shape, byte for byte.
2. **The joint tree is the train convention, not the ledger's.**
   The ledger's own Merkle code (`@substrate/ledger`, RFC 6962,
   domain-prefixed) proves inclusion over event leaves; UT-8's
   citation verifier walks a different tree — sha256 over the raw
   byte concatenation of hash pairs, position parity, no prefixes.
   Citations SB-6 serves must verify under UT-8's
   `verifyInclusionProof`, so the joint tree is built with UT-8's
   convention. The two trees are different instruments and the docs
   say so; neither is translated into the other.
3. **Leaf order is declared.** Leaves are the closeout hashes
   sorted by (project, milestone) ascending, with the hourly root
   as the final leaf. A leaf's position is its index in that
   order, and the citation carries it. Odd leaf counts duplicate
   the last leaf at each level (the convention under which the
   position-parity walk verifies for every position, the hourly
   leaf included); a one-leaf tree's root is the leaf itself.
4. **The hourly root is an input, not a read.** It is the latest
   gate-batch root the notary produced (`loop-notary`'s anchor
   record root) for the window the run covers, supplied to the run
   builder by the operator-run tool and validated as a sha256
   hash. SB-6 does not reach into the ledger to fetch it: the run
   names the root it joined, and a wrong root is a wrong run,
   visible as such.
5. **A closeout is immutable once taken in.** Intake of the same
   (project, milestone) with the same hash is idempotent; with a
   different hash it is refused — a project that re-ships a
   milestone files a new milestone name, never a rewritten
   closeout. A run is likewise a construction over a named
   closeout set: rebuilding is a new run, never an edit.
6. **Storage follows the SB-1 registry pattern.** Two index tables
   (migrations 61–62: `train_closeouts`, `train_runs`) with
   Postgres + InMemory drivers behind one facade, typed refusals,
   a redaction scan on writes, tables allowlisted in the migration
   contract with reasons, steps named in the rollback runbook.
   Intake and run-building are operator-run (the seed-run
   precedent); the served surface is one read tool.
7. **One read tool, registered in all three places** (RUNLOG
   lesson 16): `train_citation` — mcp.ts registration,
   admission.ts class `read`, audit policy fail-open. It serves
   the citation in UT-8's `TrainCitation` shape (`jointRoot`,
   `position`, `inclusionProof`, `verificationEntryPoint`); the
   entry point names this surface. No new event kinds or surfaces;
   no REST route.
8. **The submit leg stays gated — machinery + dry-run only.**
   A run produces the anchor record that WOULD be submitted via
   the existing anchor path (memo-only, roots only: joint root,
   run id, leaf count) and every run carries `submitted: false`.
   Nothing in this phase signs, submits, or reads a key. The
   first real submit is the owner's authorization, filed as an
   HTIL bus item (bus-shaped artefact in this folder, the SB-4
   pattern, for the operator-run filing) plus a comment on
   SPE-45225. SB-6.3's issue stays open as the live gate.
9. **Done-when, honestly scoped.** "One real stack closeout
   anchored with four inclusion proofs verifying": the
   construction and the proofs ship and are proven here — the
   suite builds a run over four project closeouts plus an hourly
   root and verifies every citation under an independent port of
   UT-8's verifier. The anchoring itself is decision 8's gate:
   it happens when the owner authorizes the first submit, over
   the closeouts the four programs file at their own close
   (SB-10 files this program's). The dry-run tool (`train-run.ts
   dry-run`) builds a run in memory and prints the citations,
   storing and submitting nothing.

## Gray areas deferred by default

- No automatic hourly scheduling of train runs: a run is built
  when an operator runs the tool (the train's cadence is a
  deployment decision, like the seed's).
- No closeout collection from the sibling repos: projects file
  their own closeouts through the intake; SB-6 does not reach
  into sibling checkouts.
- No citation for a closeout no run has joined: the read tool
  answers the named not-joined refusal, never a partial proof.

## Done when (from the program prompt)

One real stack closeout (this program set's own) is anchored
with four inclusion proofs verifying — met here in the
machinery + proven-construction form of decisions 8–9; the
anchoring leg is the owner's gate, filed and open on SPE-45268.
