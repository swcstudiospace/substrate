# SB-6 SUMMARY — The Joint Anchor · SPE-45225

**Status: SHIPPED (machinery + dry-run)** — branch
`fsm/sb-6-joint-anchor`; the PR number, merge commit and CI record
are in the program RUNLOG's SB-6 entry. Greptile skipped, recorded
on the PR. The devnet submit leg is NOT shipped: it is the owner's
authorization, filed and open on SPE-45268 (see "The gated leg").

## What shipped

- **SB-6.1 (SPE-45265)** — closeout intake in UT-8's declared
  format: `packages/mcp-server/src/loop-train.ts` (canonical JSON +
  sha256 identical to `train-proof.ts`; the record in UT-8's field
  names; a presented closeout hash must recompute or the intake
  refuses `digest_mismatch`; a closeout immutable once taken in —
  same key + different hash is refused, a re-shipped milestone is a
  new milestone name). Migrations 61 `train_closeouts` + 62
  `train_runs`; Postgres + InMemory drivers; `IndexStore.train()`;
  the redaction scan on writes; intake/run records through the
  injected emitter (`loop.train.intake` / `loop.train.run` note
  actions — a new action value, never a new kind).
- **SB-6.2 (SPE-45266)** — the joint construction: declared leaf
  order (closeouts sorted by (project, milestone), the hourly root
  last), the train-convention Merkle tree (sha256 over raw
  byte-concat pairs, position parity, odd levels duplicating the
  last leaf — the convention under which UT-8's
  `verifyInclusionProof` verifies at every position), proof
  generation, and the `train_citation` read tool (all three
  registrations, lesson 16) serving UT-8's `TrainCitation` shape —
  verified by the facade with the same walk before serving.
  Operator-run `train-run.ts` (intake / build / cite / dry-run).
  Docs §9 of `docs/projection-contract.md` (the format, the two
  Merkle conventions named apart, the declared order, the
  UTF-8-literal canonicalisation rule, the gated submit).
- **SB-6.3 (SPE-45268)** — the gated leg, filed not decided:
  `FIRST-SUBMIT-GATE.json` in this folder (the bus-shaped question
  with the operator-run filing command) and the dry-run record
  (`dry-run-record.json`): a run over the four FSM programs'
  closeout shapes — joint root `9064ac1f…`, four citations,
  `stored: false`, `submitted: false`. SPE-45268 stays OPEN.

## Two findings worth the record

- **Canonical JSON is UTF-8 literal.** A Python cross-check of the
  closeout hash first disagreed with the module: Python's
  `json.dumps` `\u`-escapes non-ASCII by default, and the
  milestone name carries an em-dash. With `ensure_ascii=False` the
  independent port agrees byte-for-byte (`d4cfc700…` for the
  ultrathink-shaped record). Any future non-TS contributor
  implementation must canonicalise the same way; §9 says so.
- **Bun SQL returns jsonb as text on this path.** The pg suite
  caught `run.leaves` arriving as a JSON string, not an array;
  the row mappers now parse string jsonb at the boundary
  (`jsonValue`), proven by the pg suite over a throwaway
  container.

## The gated leg (NOT done, stands)

- No devnet submit was made, nothing was signed, no key was read.
  The first submit is the owner's authorization (SPE-45268, the
  FIRST-SUBMIT-GATE artefact, and SB-10 files it on the bus with
  this phase's evidence). The prompt's done-when — "one real stack
  closeout anchored with four inclusion proofs verifying" — is met
  in its machinery + proven-construction form: the proofs verify
  (suite + dry-run); the anchoring waits on the gate. The four
  programs file their real closeouts at their own close; SB-10's
  closeout run is the first candidate once the gate opens.
- No production intake or run was performed (operator-run tools;
  the deployment flow owns them once the code is deployed).
- No automatic train cadence: a run is built when an operator
  runs the tool (CONTEXT gray area).
