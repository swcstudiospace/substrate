# SB-6 PLAN — The Joint Anchor · SPE-45225

Branch: `fsm/sb-6-joint-anchor` off `fsm/loop-contract-program`.
Discipline: poteto-mode execution; merge only on full `bun run
verify` exit 0 + green CI; Greptile skipped (recorded on the PR);
no new event kinds or surfaces; migrations 61–62 only.

## Wave 1 — SB-6.1 closeout-hash intake in the declared format (SPE-45265)

- [ ] `packages/mcp-server/src/loop-train.ts`: canonical JSON +
      sha256 (UT-8-identical); the train record shape in UT-8's
      field names; intake validation (non-blank project /
      milestone / treeHash; ciVerdictHash a sha256 hash; a
      presented closeout hash must recompute or the intake
      refuses); the immutability rule (same key + same hash =
      idempotent, different hash = refusal).
- [ ] Migrations 61 `train_closeouts` + 62 `train_runs` in
      `index-store.ts`; Postgres + InMemory drivers; the
      `LoopTrain` facade (intake / getCloseout / listCloseouts);
      redaction scan on writes; `IndexStore.train()` accessor;
      migration-contract allowlist + digests fixture + the
      rollback-runbook rows (the SB-1 pattern).
- [ ] Unit suite `loop-train.test.ts` (intake parts): a record
      built by UT-8's rules hashes to the same value here (the
      canonical-JSON vectors cross-checked against
      train-proof.ts's algorithm); a tampered presented hash is
      refused; a re-intake under a different hash is refused.

## Wave 2 — SB-6.2 joint Merkle construction + proof serving (SPE-45266)

- [ ] In `loop-train.ts`: the joint construction (declared leaf
      order — closeouts sorted by (project, milestone), the
      hourly root last; hashPair over raw bytes; odd levels
      duplicate the last leaf; one-leaf root = the leaf); proof
      generation per position; `buildRun` (stores the run: leaf
      list, hourly root, joint root, the anchor record that
      would be submitted, `submitted: false`); `citation`
      (latest run joining a closeout → UT-8's TrainCitation
      shape; a closeout no run joined = the named refusal).
- [ ] MCP read tool `train_citation` (project + milestone in;
      the citation + the run's facts out) — admission `read` +
      audit fail-open registrations with the SB-8 comment
      pattern; registration guard in the suite.
- [ ] Operator-run `packages/mcp-server/src/train-run.ts`
      (intake / build / cite / dry-run; dry-run stores nothing
      and submits nothing, and says so in its output).
- [ ] Suite additions: a five-leaf run (four closeouts + hourly
      root) verifies every position's citation under an
      independent port of UT-8's `verifyInclusionProof` copied
      into the test; the hourly leaf's own citation verifies; a
      one-closeout run verifies; a tampered sibling fails with
      UT-8's reason shape.
- [ ] Docs: a train section (§9) in `docs/projection-contract.md`
      (the format, the two Merkle conventions named apart, the
      declared leaf order, the gated submit).

## Wave 3 — SB-6.3 the gated submit leg (SPE-45268)

- [ ] `FIRST-SUBMIT-GATE.json` in this folder: the bus-shaped
      question for the first real devnet submit (the SB-4
      backfile pattern, with the operator-run filing command),
      evidence = the shipped machinery + this phase's dry-run
      record. A comment on SPE-45225 filing the gate; SPE-45268
      stays OPEN as the live gate (it is not closed by this
      phase — the submit is the owner's act).

## Close-out

- [ ] `bun run check:phase-close` exit 0 (EVENT_KINDS 12,
      SURFACES 43); full `bun run verify` exit 0 (baseline 14,352
      pass / 0 fail at SB-8); revert the backup-drill timings
      file if the run rewrote it; keep throwaway containers off
      port 55434 (lesson 18).
- [ ] Commit, push, PR (Greptile skipped recorded), CI green,
      merge; Linear SB-6.1/SB-6.2 → Done at merge, parent
      SPE-45225 → Done with the gate carried in the receipt
      comment, SB-6.3 left open with its gate comment; Notion
      mirrors updated + verified.
- [ ] `SB-6-SUMMARY.md` + `SB-6-VERIFICATION.md` in this folder
      (the five-leaf proof quoted; the gated leg stated);
      RUNLOG entry + phase-table row; program branch
      fast-forwarded; phase branch deleted.
