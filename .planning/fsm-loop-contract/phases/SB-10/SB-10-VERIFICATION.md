# SB-10 VERIFICATION — The Gate-Keeper's Ledger · SPE-45233

## Gates

- `bun run check:phase-close` — exit 0: EVENT_KINDS unchanged at
  12, SURFACES 43 (SB-10 adds no code, tool, kind or surface: it
  files artefacts and evidence).
- Full `bun run verify` — **exit 0**: test suite **14,383 pass,
  325 skip, 0 fail**. Typecheck, lint, Python suites, repo locks
  and the code ratchet all green. (SB-9's verify read 14,375;
  the +8 is not SB-10's — this phase changes no source file. The
  branch base includes a sibling merge that landed on main
  during SB-9 (98bc1dd1, under SB-9's merge f8fa0a15) whose tests
  SB-9's branch-local verify predated.)

## Artefact checks (this phase's own gates)

- The three gate artefacts (`ADR-0013-GATE.json`,
  `FIRST-ANCHOR-GATE.json`, `RETENTION-TTL-GATE.json`) parse as
  JSON and carry EXACTLY the bus field set of SB-4's filed
  artefact (`Q2-backfile.json`), field-for-field, with every
  option carrying exactly {label, description} — checked
  programmatically against the SB-4 file, not by eye.
- `substrate-closeout.json` parses; its closeout hash was
  computed by SB-6's shipped intake (`LoopTrain` over the
  in-memory driver) from the record the file carries, and its
  ciVerdictHash by a faithful port of UT-8's `ciVerdictHashOf`
  over the nine receipts (each PR's number, MERGED state and head
  SHA read from GitHub; the verify job's conclusion "pass" for
  each — each PR's CI record is in its phase's RUNLOG entry).
  The treeHash is `git rev-parse` of origin/main's tree at
  SB-9's merge commit (f8fa0a15), read on the VPS.
- The live estate read in the ADR evidence pack is a dated
  `docker ps` / `docker inspect` observation made for this pack
  (2026-12-07): TEI `Up 43 hours`, memory 671088640 (640 MiB),
  RestartCount 0, OOMKilled=false; LightRAG and Dragonfly
  `Up 38 hours`; Greptime, pg, Hindsight `Up 2 days`.
- Every gate's state line in `gate-ledger.md` traces to a record
  in this repository or its tracking: ADR 0013's PROPOSED status
  line in `docs/adr/0013-loop-demote-scope.md`; SPE-45268 open in
  Linear (verified by re-read at SB-6's close); the SB-4 Q2
  backfile's existence on disk; the flag registry's `unset`
  current value in `docs/config-reference.md`.
