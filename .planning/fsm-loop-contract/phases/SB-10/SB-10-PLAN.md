# SB-10 PLAN — The Gate-Keeper's Ledger · SPE-45233

Branch: `fsm/sb-10-gate-keepers-ledger` from
`fsm/loop-contract-program` (f8fa0a15). One PR, Greptile skipped
(recorded), merge only on all-green CI. This phase files; it
never decides.

## SB-10.1 (SPE-45285) — ADR 0013 on the bus, with evidence
- [ ] `evidence/adr-0013-evidence.md`: the ADR's costed arms,
      SB-3's conformance verdicts, the loop-era store evidence,
      the fresh estate read superseding the ADR's §2 snapshot.
- [ ] `ADR-0013-GATE.json` (question_id
      sb10-adr-0013-acceptance) with the operator-run filing
      command.

## SB-10.2 (SPE-45286) — first-anchor authorization on the bus
- [ ] `substrate-closeout.json`: this program's real closeout,
      computed through SB-6's shipped intake over the nine phase
      PRs; treeHash = main's tree at SB-9's merge.
- [ ] `evidence/first-anchor-evidence.md`: SB-6 machinery state,
      the dry-run record, UT-8's shipped side, the closeout.
- [ ] `FIRST-ANCHOR-GATE.json` under SB-6's question_id
      (sb6-first-train-submit — consolidation, stated), SPE-45268
      named as the live gate issue.

## SB-10.3 (SPE-45287) — retention TTL on the bus; states reported
- [ ] `evidence/retention-ttl-evidence.md`: the flag registry
      row, the archive-then-set procedure, the current unset
      state.
- [ ] `RETENTION-TTL-GATE.json` (question_id
      sb10-retention-ttl-execution).
- [ ] `MAC-TOKEN-LINK.md`: the SB-4 filing linked, not
      duplicated, with its state.
- [ ] `gate-ledger.md`: every standing gate with its state as
      the owner left it — the final report's source.

## Gates
- [ ] Every artefact parses and carries the bus shape (checked
      against SB-4's filed artefact field-for-field).
- [ ] `check:phase-close` exit 0; full `bun run verify` exit 0.
- [ ] SUMMARY + VERIFICATION in this folder; PR; CI green; merge.
- [ ] Linear SPE-45285/45286/45287 + SPE-45233 Done (verified),
      with the final report as the receipt comment on SPE-45233;
      Notion mirrors; RUNLOG final entry + phase-table row;
      program branch fast-forwarded; phase branch deleted.
