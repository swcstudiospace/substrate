# SB-3 CONTEXT — Federated Conformance, Hosted (F3) · SPE-45219

## Locked decisions (discuss step, from UPLIFT.xml + repo evidence)

- **The corpus is REAL and consumed by digest pin.** Ultrathink's
  UT-3 (PR #416) published the seed in claude-ultrathink at
  `contracts/loop-contract/` on origin/main: `conformance-corpus.json`
  (130 walks: 22 legal / 108 illegal), `loop-contract.json` (the
  reference table), `guard-catalogue.json`. Fetched 2026-12-07 from
  the ultrathink repo on the VPS (`git show origin/main:...`) and
  verified by recomputation under the publisher's digest rule —
  sha256 of the compact `JSON.stringify` of the artefact minus its
  `digest` field, keys in published order:
  - corpus **28ed209b310e1440936258862f7edbf4682e42d8807403cd9e24817cc7554aeb**
    (identical to the program recon's pin);
  - contract **105f9871b50b2d228e9926a20b650eadd8fd8f68a022655b9d45162b8fd55a6e**;
  - guard catalogue **b0604fbfb1a04eef20b569250a29f470ce0515733a7d81deddfb74733cf61db0**.
  - **Drift recorded honestly:** the contract and guard digests
    differ from the recon's earlier pins (f4ded3c0… / a89ba679…) —
    the sibling program kept shipping and the artefacts evolved
    upstream; each artefact's declared digest still equals its
    recomputed digest, and the corpus is byte-identical. SB-3 pins
    the CURRENT verified digests; the registry's versioning is
    exactly the mechanism that absorbs this. Substrate's
    `canonicalContractJson` digest does NOT reproduce the
    publisher's rule (verified in recon) — the conformance module
    implements the publisher's rule as its own `publisherDigest`
    and never substitutes the canonical one for verification.
- **Corpus versioned in the SB-1 registry (SB-3.1).** The registry
  gains a fifth artefact kind: `"corpus"` joins
  `CONTRACT_ARTEFACT_KINDS`. Storage is a new registry table
  (migration 59 `contract_corpora`: contract_id, corpus_version,
  fsm_schema_version, digest, body jsonb, source jsonb) behind the
  registry's driver interface (both drivers), with a facade
  `registerCorpus` that requires the contract to exist
  (`unknown_contract`), recomputes the publisher digest and
  refuses `digest_mismatch`, runs the redaction scan, and reports
  the registration through the existing emitter with
  `artefact_kind: "corpus"`. The corpus registers against the UT
  artefact identity: contract_id `loop-contract` (the artefacts'
  own `contract` field), corpus_version 1, fsm_schema_version 3.
  SB-1's seeded `gspl-loop-contract` v1.0 (substrate's live
  envelope) is a different contract_id and stays untouched; the
  relationship is recorded here, not conflated.
- **The evaluator's semantics are proven, not assumed.** Derived
  from the corpus design and verified 2026-12-07 with a prototype
  (the reference table passes 130/130):
  - legal walk: state = initial; per step — `recorded === false`
    means the state does not move; otherwise a transition
    (from = state, event, recorded = true) must exist, the step's
    `to` (or the transition's single target when the step omits
    `to` — 108 of 149 steps do) must be in the transition's `to`
    list, and a `requiresAnswerId` transition needs the step's
    `answerId`; the end state must equal `expect.finalState`.
  - illegal walk: steps before `rejectionAtStep` apply as legal
    steps (a prefix step that does not apply fails the walk with
    that reason); at `rejectionAtStep` the step must NOT apply
    (no recorded transition, or target not allowed, or a missing
    required answerId; a `recorded: false` step never applies, so
    it is trivially rejected).
  - The evaluator is a pure function over (table, corpus) — the
    hosted runner is deterministic by construction.
- **Submissions are tables in the contract dialect.** A submission
  = {project, table_name, table body in the `loop-contract`
  artefact shape (lifecycles + transitions), declared digest
  (publisher rule, verified on intake), notes}. Dialect mapping
  is the SUBMITTER's job, done through mappings registered in the
  SB-1 registry; the conformance module never translates dialects
  itself. "Signed local runs" (the prompt's alternative submission
  form) are NOT built — recorded as not-done in the SUMMARY.
- **Module shape = the registry pattern** (SB-1/SB-4 precedent):
  `loop-conformance.ts` with a driver interface (Postgres +
  in-memory), a facade with typed refusals, the redaction scan on
  writes, and an injected emitter. Migration 60:
  `conformance_submissions` + `conformance_verdicts` (a submission
  can be re-evaluated against a newer corpus; verdicts are rows
  AND ledger events). Verdict events: kind `note`, actions
  `loop.conformance.submit` / `loop.conformance.verdict`, added
  to `RESERVED_NOTE_ACTIONS`. A verdict records outcome
  (pass | fail), walks total/passed, and every failing walk's id
  + reason (the full walk for the first failure).
- **Surfaces.** MCP: `conformance_submit` / `conformance_evaluate`
  (write class, fail-closed) + `conformance_verdicts` (read,
  fail-open) + `conformance_corpus` (read, fail-open — the
  registry's corpus row + digest). Board: a `conformance-failures`
  query printing each failing verdict's project, table, corpus
  digest and the first failing walk (id, kind, reason, steps).
  Admission classes and audit decisions follow the SB-4 split.
- **Seed submissions** (operator-run `conformance-seed-run.ts`,
  shipped, never run by an agent against production — the SB-1 /
  SB-4 precedent):
  (a) the UT-3 reference table itself — the harness self-test,
      must pass 130/130;
  (b) substrate's own table, mapped: states QUEUED→ready,
      DISCUSSED→discussing, PLANNED→planning, EXECUTING→executing,
      IN_REVIEW→verifying, MERGED→completed, AUDITED→cleaned-up,
      BLOCKED→blocked (the mappings also registered in the SB-1
      registry by the seed); events synthesized ONLY where the
      contract dialect has the edge (attempt(Discuss), attempt(Plan),
      attempt(Execute), attempt(Verify), verifying-attempt(Execute),
      confirmShip, cleanup — 7 transitions); omissions declared in
      the submission's notes (no event into `blocked`; no
      `blocked` resume events — the contract's `restore` leaves
      `paused`, which substrate has no state for; no recordAudit
      self-loops — substrate's dialect forbids them; no HTIL
      states at all). The verdict is recorded honestly, whatever
      it is — expected: backbone walks pass, HTIL/pause/audit
      walks fail. That is a dialect-coverage finding, not a
      defect in either table.
  (c) the deliberately broken fixture table lives in the TEST
      suite (a reference-table copy with one transition removed),
      where CI proves it fails with its walk named. It is not
      seeded into production.
  The same three evaluations run in the phase's tests against the
  real corpus fixture (the verified artefact bytes, committed as
  test fixtures with digests pinned in the test), so the verdicts
  are CI-verified, not just operator-asserted.
- **Siblings submit theirs through their own programs** (Q3):
  SB-3 is not blocked on sibling paperwork; the dependency is
  named on SPE-45219. This phase seeds substrate's verdict + the
  harness, per the phase's done-when.

## Gray areas deferred by default

- No submission signing/attestation in this phase (the prompt's
  "signed local runs" alternative is deferred whole).
- No automatic re-evaluation when a new corpus version registers;
  evaluation is an explicit act (MCP/CLI), so a verdict always
  names the corpus digest it was computed against.
- The guard catalogue artefact is pinned by digest in the corpus
  registration's source record but not evaluated — guards are
  F1/SB-1 territory; the corpus's walks are the conformance
  surface here.

## Done when (from the program prompt)

The corpus runs as a hosted evaluation: corpus v1 versioned in
the SB-1 registry (digest-verified); the hosted runner executes
it deterministically against submitted tables; the reference
table passes 130/130; a deliberately broken fixture table fails
with its walk named; substrate's own mapped table has a verdict
on record with its dialect omissions declared; verdicts are
ledgered as events and failures surface as board findings with
the failing walk printed. Siblings' verdicts arrive through their
own programs.
