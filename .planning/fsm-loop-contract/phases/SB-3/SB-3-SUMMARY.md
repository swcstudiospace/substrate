# SB-3 SUMMARY — Federated Conformance, Hosted (F3) · SPE-45219

Shipped on branch `fsm/sb-3-federated-conformance` (PR link in the RUNLOG).

## What shipped

- **Corpus v1 in the SB-1 registry (SB-3.1).** The registry gains
  a fifth artefact kind: `"corpus"` joins `CONTRACT_ARTEFACT_KINDS`,
  with storage in migration **59 `contract_corpora`** behind the
  registry's driver interface (both drivers) and a facade
  `registerCorpus` that requires a registered contract version
  (`unknown_contract`), recomputes the publisher digest and refuses
  `digest_mismatch`, runs the redaction scan, and reports the
  registration through the existing emitter with
  `artefact_kind: "corpus"`. `publisherDigest` implements the
  publisher's rule (sha256 of compact JSON of the artefact minus
  its `digest` field, published key order) — deliberately NOT the
  registry's canonical-JSON digest, which does not reproduce it.
  - The corpus is Ultrathink's UT-3 seed, fetched 2026-12-07 from
    claude-ultrathink `origin/main:contracts/loop-contract/` and
    verified by recomputation: corpus
    **28ed209b…** (130 walks: 22 legal / 108 illegal), contract
    **105f9871…**, guard catalogue **b0604fbf…**. It registers
    against the artefacts' own identity — contract `loop-contract`,
    corpus v1, FSM schema v3. SB-1's `gspl-loop-contract` v1.0
    (substrate's live envelope) is a different contract_id and is
    untouched.
  - **Drift, recorded honestly:** the contract and guard digests
    differ from the program recon's earlier pins (f4ded3c0… /
    a89ba679…) — the sibling program kept shipping and the
    artefacts evolved upstream; each artefact's declared digest
    still equals its recomputed digest, and the corpus itself is
    byte-identical to the recon's pin. The registry's versioning
    is the mechanism that absorbs this; SB-3 pins the current
    verified digests (the fixtures file carries the pins and the
    tests recompute them).
- **The hosted runner (SB-3.2).** `loop-conformance.ts` on the
  registry pattern (driver + facade + injected emitter, migration
  **60** `conformance_submissions` / `conformance_verdicts`):
  - `evaluateTable(table, corpus)` — a pure evaluator whose
    semantics were derived from the corpus design and PROVEN
    before the module was written (a prototype ran the reference
    table at 130/130): a `recorded: false` step never moves the
    state; a step with no `to` takes the transition's single
    target (108 of 149 steps rely on this); an illegal walk
    passes exactly when its rejection step does not apply, with
    prefix steps applied as legal steps first.
  - Submission intake shape-validates the table artefact,
    recomputes its publisher digest (`digest_mismatch` refusal),
    redaction-scans the body and notes, and is idempotent per
    (project, table, digest). Dialect mapping is the submitter's
    job — the runner never translates dialects.
  - Evaluations read the corpus from the registry (the loader is
    the store's own `contractRegistry()`), store a verdict row
    naming the corpus digest, and emit `loop.conformance.submit`
    / `loop.conformance.verdict` records (kind `note`, both
    actions reserved). Re-evaluation is a new verdict row, never
    an edit.
- **Verdicts + board findings (SB-3.3).** MCP tools
  `conformance_submit` / `conformance_evaluate` (write,
  fail-closed) and `conformance_verdicts` / `conformance_corpus`
  (read, fail-open), admission classes to match; board query
  `conformance-failures` printing each failing verdict's project,
  table, corpus digest, walk counts and the first failing walk
  (id, kind, reason, steps) — the failure is legible from the
  board alone. (Like SB-4's HTIL board queries, the board surface
  ships as the board-model query functions; the verdicts are also
  fully readable through the MCP read tools.)
- **The seed** (`loop-conformance-seed.ts` + operator-run
  `conformance-seed-run.ts`, shipped, never run by an agent
  against production — the SB-1/SB-4 precedent): registers
  `loop-contract` v1.0 with the UT-3 admission declared, registers
  corpus v1, registers substrate's eight state mappings under
  major 1, then submits + evaluates both tables and prints the
  verdicts. The same operations run in the phase's tests over
  both drivers, so the seed's outcomes are CI-verified.
  - **The reference table passes 130/130** (the harness
    self-test).
  - **A deliberately broken fixture table fails with its walks
    named**: the reference minus its `cleanup` transition fails,
    and every failing walk is a cleanup walk
    (`cell-completed-cleanup`, `scenario-golden-path`, …) — the
    SB-3.3 proof, in the test suite where CI holds it.
  - **Substrate's own verdict: 118/130, fail** — its planning-phase
    table mapped into the contract dialect (7 synthesized
    transitions; the mappings registered by the seed). The 12
    failing walks are exactly the declared omissions: HTIL family
    6, paused/restore 2, recordAudit self-loops 3, blocked-entry
    1. That is the dialect-coverage finding the submission exists
    to record — substrate's dialect has no HTIL or paused states
    and forbids self-loops — not a defect in either table.

## Incidents during the phase (fixed at the root)

- The project-filtered verdict query first shipped with
  unqualified column names across a join (`submission_id` exists
  in both tables) — Postgres refused it; the joined select now
  uses a qualified column list. Caught by the pg suite.
- Two test-authoring corrections, no product change: the pg
  suite's verdict-count assertions were re-scoped to the run's own
  verdict ids after re-evaluation-correctly-creates-new-rows made
  global counts run-dependent; the rollback runbook row now names
  the step itself (`` `conformance_submissions_verdicts` ``) in
  backticks, as the rollback-compat contract requires.
- Biome's `noUnsafeOptionalChaining` caught two assertions in the
  new registry tests; rewritten to null-explicit comparisons.

## NOT done (stated plainly)

- **Signed local runs are not built** — the prompt's alternative
  submission form (a project evaluating locally and submitting a
  signed verdict) is deferred whole; submissions are tables,
  evaluated here.
- **Siblings' verdicts are not this phase's to file** — agent-swarm,
  agent-realm and claude-ultrathink submit through their own
  programs (Q3); the dependency is named on SPE-45219. This phase
  seeds substrate's verdict + the harness, per its done-when.
- **The seed has not been run against production** (operator-run;
  the deployment flow owns it) — the production registry therefore
  does not yet hold corpus v1 or the two seed verdicts; the
  artefacts, the CLI and the exact operations are shipped and
  test-proven.
- The guard catalogue artefact is pinned in the corpus
  registration's source record but not evaluated — guards are the
  SB-1 registry's surface; the corpus's walks are SB-3's.
- No automatic re-evaluation when a new corpus version registers;
  a verdict always names the corpus digest it was computed
  against, and re-evaluation is an explicit act.
