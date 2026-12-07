# The Gate-Keeper's Ledger — standing owner gates, as filed at SB-10

The program's standing decisions, each a first-class HTIL bus
item with its evidence pack. This phase FILED them; it decided
none of them. Production filing rides the operator run named on
each artefact (`htil-bus-run.ts ask --file …`); the artefacts in
this folder are the filed form, per the SB-4 pattern.

| Gate | Bus question_id | Filed as | Evidence | State as the owner left it |
| --- | --- | --- | --- | --- |
| ADR 0013 acceptance (loop-scope demote: execute or rescind, per store) | `sb10-adr-0013-acceptance` | `ADR-0013-GATE.json` (this folder) | `evidence/adr-0013-evidence.md` — the ADR's costed arms, SB-3/SB-5/SB-7 loop-era evidence, the 2026-12-07 estate read superseding the ADR's §2 snapshot | **Unanswered** since 2026-12-04 (PROPOSED, PR #259). An options prompt on 2026-12-05 was not selected. |
| First-anchor authorization (first real Solana devnet submit of a train joint root) | `sb6-first-train-submit` | `FIRST-ANCHOR-GATE.json` (this folder; consolidates SB-6's artefact under its question_id) + SB-6's `FIRST-SUBMIT-GATE.json` | `evidence/first-anchor-evidence.md` — SB-6 machinery (PR #283), the dry-run record (joint root `9064ac1f…`, submitted: false), UT-8's shipped side, `substrate-closeout.json` | **Unanswered**. SPE-45268 open as the live gate issue; nothing has ever been submitted, signed, or keyed by any session. |
| Mac embedding-plane provisioning (URL + API key into `/etc/substrate/tei-local.env`) | `sb2-mac-token-provisioning` | SB-4's `.planning/fsm-loop-contract/phases/SB-4/Q2-backfile.json` — LINKED, not duplicated (`MAC-TOKEN-LINK.md`) | SB-2's discovery record (endpoint found, EmbedStandby/1.0, bge-small-en-v1.5/384 by design; every route 401 without the bearer) | **Unanswered** since SB-2 (2026-12-06). SB-2's live kill-proof, SB-9's live tailnet leg and the single-store verdict's live confirmation all wait on it. Both values are needed: the URL has no code default. |
| Retention TTL execution (`SUBSTRATE_LEDGER_TTL=180d`, archive-then-set) | `sb10-retention-ttl-execution` | `RETENTION-TTL-GATE.json` (this folder) | `evidence/retention-ttl-evidence.md` — the flag registry row, the archive-then-set procedure, the unset state | **Unanswered / never executed**. The variable has been unset for the ledger's whole life. |

## Also carried, not gates this phase files

- The five deferred live-occurrence proofs from the waves 4–9
  program (a real lane checkpoint, a real workbook served by
  digest, a real graph evidence bundle, a three-layer query on a
  real node, an S6 wave-error on a real graph) — production
  occurrences, not owner decisions; they wait on production
  traffic, not on the owner.
- SB-8's live `graph_replay` against production data — the
  operator's to run (the machinery shipped in PR #282).
- The sibling programs' train closeouts — Ultrathink and Swarm
  file theirs at their own closes; Realm's program never ran.
  The joint train run waits on them and on the anchor gate
  above.
