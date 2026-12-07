# Evidence pack — ADR 0013 acceptance (SB-10.1)

For the bus item `sb10-adr-0013-acceptance`. The decision is the
owner's; this pack assembles what it rests on, including the
facts that have moved since the ADR was drafted.

## The decision

ADR 0013 (`docs/adr/0013-loop-demote-scope.md`, PROPOSED
2026-12-04, PR #259) supersedes ADR 0012 for loop-workload scope
only. It asks the owner to accept one of two costed arms, per
store:

- **Greptime / loop-firehose** — (a) EXECUTE: firehose samples
  land in bounded Timescale metric tables under the migration
  contract, Greptime stays the ledger authority; costed at one
  migration step + contract suite + a read-parity re-run against
  ADR 0012's H2 baseline (identical rows on all 14 sets,
  Timescale faster on all, pooled p95 196.1 ms). (b) RESCIND:
  $0 engineering; the loop keeps an unproven coupling to the
  standby candidate.
- **LightRAG / loop-recall** — (a) EXECUTE: loop recall goes
  Hindsight-only, the tandem path is removed for loop scope;
  costed at the tandem removal + a 93-query golden-set re-run
  against ADR 0012's H1 baseline (recall@5 1.000 on both stores,
  deltas 0.000). (b) RESCIND: $0 engineering; at draft time the
  tandem primary was already dead (below), so rescinding
  formalised a de-facto Hindsight-only recall without the re-run
  evidence.

The ADR's own gate is explicit: no topology commit lands before
acceptance, and "code now, ADR later" is refused by the record.
This program has honoured that: nothing in SB-1..SB-10 executes
or rescinds the demote.

## Loop-era evidence gathered since (this program)

- **SB-3 (PR #278)** built the hosted conformance service on the
  loop stores as they stand: contract registry + corpora +
  verdicts over the Timescale index (migrations 54–60 across
  SB-1/SB-3), verdict rows stored and served — the loop's
  Postgres index carried a new contract workload without the
  metric-table migration arm (a) prices, which is evidence the
  index side of arm (a) is low-risk, and equally evidence the
  current topology absorbs new loop workloads.
- **SB-5 (PR #280)** assembled five-layer traces from the
  Greptime ledger's sequence (p95 1.623 ms over the fixture) —
  the ledger's loop role is load-bearing in shipped code, which
  is what arm (a) preserves (Greptime stays authoritative; only
  the firehose sample copy moves).
- **SB-7 (PR #281)** ran the cross-project graph corpus over the
  index + recall planes as wired today.

## The superseded snapshot — read this before deciding

The ADR's §2 forensic snapshot (2026-12-04) priced arm (b)'s
exposure from a degraded estate: LightRAG Exited(137) for 4
days, TEI in an OOM restart loop (256 MiB limit), Dragonfly
Restarting(1). **That estate no longer exists.** On 2026-12-06
the operator estate was repaired (PR #264 "restore dragonfly +
lightrag, pin 1GiB/2-thread sizing" + a companion TEI resize),
and a live read on 2026-12-07 for this pack shows:
`substrate-prod-tei` Up 43 h at a 640 MiB limit, RestartCount 0,
OOMKilled=false; `substrate-prod-lightrag` Up 38 h;
`substrate-prod-dragonfly` Up 38 h (healthy); Greptime, the
Timescale pg and Hindsight all Up ~2 days.

What the recovery changes: arm (b)'s "continued exposure to a
restart-looping estate" is not the estate's current state, and
the TEI sizing question in the ADR's §3 was answered by the
operator's fix (the limit now sits above residency, as the ADR's
fix shape proposed). What it does NOT change: the structural
facts the arms price — the loop-firehose sample reader still has
no Timescale twin (arm (a)'s work is unbuilt either way), tandem
recall still rides a container whose failure mode this estate
has demonstrated, and the standby proofs (ADR 0012) measured
desk-path safety, not loop-path continuity. The recovery was an
operator repair, not a loop-scope decision; the ADR remains the
record that decides the topology, and it is still PROPOSED.

## State as the owner left it

Unanswered since 2026-12-04. An options prompt was presented on
2026-12-05 (Execute / Rescind / Decide later); the owner moved
to other work without selecting. This filing puts the question
on the bus with this pack so it ages in the open.
