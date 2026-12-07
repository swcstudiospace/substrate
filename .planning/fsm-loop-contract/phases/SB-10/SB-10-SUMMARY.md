# SB-10 SUMMARY — The Gate-Keeper's Ledger · SPE-45233

**Status: SHIPPED (filed, not decided)** — branch
`fsm/sb-10-gate-keepers-ledger`; the PR number, merge commit and
CI record are in the program RUNLOG's SB-10 entry. Greptile
skipped, recorded on the PR. Every gate below was FILED by this
phase and DECIDED by no one: their states are the owner's, as he
left them, and the final report lists them so.

## What shipped

- **SB-10.1 (SPE-45285)** — ADR 0013 filed on the bus:
  `ADR-0013-GATE.json` (question_id `sb10-adr-0013-acceptance`)
  with `evidence/adr-0013-evidence.md` — the ADR's costed arms
  per store, this program's loop-era evidence (SB-3's hosted
  conformance on the loop stores, SB-5's traces over the
  Greptime sequence, SB-7's corpus), and the pack's necessary
  correction: the ADR's §2 forensic snapshot is superseded — the
  estate it priced was repaired on 2026-12-06 and a live read
  for this pack (2026-12-07) shows every substrate-prod
  container up 38 h–2 days, TEI at 640 MiB with 0 restarts. The
  pack states what the recovery changes and what it does not
  (the firehose reader still has no Timescale twin; the decision
  is still the owner's).
- **SB-10.2 (SPE-45286)** — the first-anchor authorization filed
  with its evidence: `FIRST-ANCHOR-GATE.json` consolidating
  SB-6's filing under the same question_id
  (`sb6-first-train-submit`), `evidence/first-anchor-evidence.md`
  (SB-6's shipped machinery, the dry-run record, UT-8's shipped
  side), and `substrate-closeout.json` — this program's REAL
  train closeout, computed through SB-6's shipped intake over
  the nine merged phase PRs (#272–#285): treeHash = origin/main's
  tree at SB-9's merge, ciVerdictHash `43cecdbc…`, closeout hash
  `b292f961…`. SPE-45268 remains open as the live gate issue.
- **SB-10.3 (SPE-45287)** — the retention TTL filed:
  `RETENTION-TTL-GATE.json` (question_id
  `sb10-retention-ttl-execution`) with
  `evidence/retention-ttl-evidence.md` — the flag registry row
  (current `unset`, target `180d`), the archive-then-set
  procedure with its coverage verification, and the one-way
  nature of the ALTER once applied. Plus `MAC-TOKEN-LINK.md`:
  the SB-4 Mac-token filing linked, not duplicated.
- **`gate-ledger.md`** — the ledger itself: every standing gate
  with its question_id, filed form, evidence and state, plus the
  carried non-gate items (the five deferred live-occurrence
  proofs, SB-8's operator-run replay, the sibling closeouts).

## The closeout dry-run, honestly stated

SB-6's dry-run record (fixture-shaped records for all four
programs, joint root `9064ac1f…`) stands as the construction
proof. At this program's close, exactly ONE real closeout
exists — Substrate's own, filed above — because the sibling
programs have not closed: Ultrathink and Swarm are still in
flight, and Realm's program never ran. A joint run over real
closeouts therefore cannot be built yet, and this summary names
that rather than dressing the fixture run as one. The joint run
waits on the sibling closeouts and on the anchor gate.

## NOT done (stands — the phase's whole point)

- No gate was decided: ADR 0013 is still PROPOSED, the first
  anchor is still unauthorized, the Mac token is still
  unprovisioned, the TTL is still unset.
- No production filing was performed: the bus artefacts are the
  filed form; the operator-run `htil-bus-run.ts ask --file …`
  (named on each artefact) is the operator's to run.
- No anchor was submitted, nothing was signed, no key was read;
  no TTL was set and no table was altered.
