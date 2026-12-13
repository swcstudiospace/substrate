# ADR 0019: v1.15 specializations of the warehouse and the nexus (WH-1..WH-10, NX-1..NX-10)

- **Status:** Accepted (decision recorded; Phase 110 W1–W4 implement it — no authoritative store changes role, no Anda writes, F2/F3 default `off` unchanged)
- **Date:** 2026-12-13
- **Tickets:** Phase 110 (Databend & Anda specializations, v1.15); Linear parent SPE-48021 (W1 SPE-48022, W2 SPE-48023, W3 SPE-48024, W4 SPE-48025); predecessors SPE-47693 (v1.12), SPE-47816 (v1.13), SPE-47878 (v1.14)
- **Deciders:** Operator HITL decisions recorded in `.planning/phases/110-databend-anda-specializations/CONTEXT.md` and `.planning/STATE.md` (v1.15 section): `all20`, `quota_manual`, Hindsight repoint to loopback post-merge, prune 90d installed live post-merge
- **Affects:** the warehouse gains tables `wh_cache_snapshot`, `wh_anda_fsm_snapshots` (and `wh_anda_formation_dead` only if a durable Anda sink is found at join) and views `wh_v_ledger_chain`, `wh_v_sync_lag`, `wh_v_lease_turnover`, `wh_v_docs_provenance_gap`, `wh_v_anchor_event_gap`, `wh_v_hindsight_bank_trend`, `wh_v_anda_sessions`, `wh_v_anda_decisions_daily`, `wh_v_anda_recall_sources`, `wh_v_swarm_handoffs`; coverage gains optional `docsProvenanceMissing`; units `substrate-databend-prune.service` / `.timer` (90d retention) staged in-wave and installed live post-merge; script `scripts/databend-restore-drill.ts`. No authoritative-store, Anda/Hindsight write-path, nexus/graph-store, or F2/F3-default changes.
- **Supersedes:** nothing. Extends ADR 0016 (derived warehouse), ADR 0017 (Anda direct read-only source), ADR 0018 (v1.14 feature wave) — all stand unchanged; see Rejected alternatives.

## Context

ADR 0016 made Databend a derived, fail-open warehouse; ADR 0017 added the
graph/phase estate and Anda as a direct **read-only** sync source; ADR
0018 added the Hindsight/Anda settlement legs, five governance views, and
the default-off F2/F3 warehouse reads (15 tables + 10 views). Three
specialization gaps remained for v1.15:

1. **Integrity questions had no SQL surface.** Whether the ledger
   hash/`prev` chain is intact inside the warehouse, how far each table
   lags its last sync, how leases turn over, which docs lack provenance,
   and which event hours have no anchor each required manual cross-plane
   diffs — the warehouse held the rows but not the joins that name gaps.
2. **The nexus was mirrored shallowly.** Anda decisions, recall runs and
   formations synced (v1.13), but FSM state, per-session and per-day
   roll-ups, and recall-source provenance had no derived mirror, so nexus
   questions still fanned out to the live plane (or went unanswered when
   it was down).
3. **Operations were still manual.** Prune was a CLI verb run by hand
   (v1.14 F14), restore was a manual tarball procedure (runbook §6), and
   parity stopped at the v1.14 estate. Meanwhile the Hindsight endpoint
   move to loopback `:8888` was scheduled post-merge — a data-source
   change the warehouse legs had to survive either way.

The operator settled the v1.15 shape by HITL (Phase 110 CONTEXT): all
twenty features land (`all20` — ten warehouse, ten nexus); the Hindsight
repoint happens **post-merge by the orchestrator** with the legs
fail-soft either way; the prune timer (90d) is **installed live
post-merge**; review attempts Code Actions first with the quota-manual
fallback (`quota_manual`). F2/F3 stay default `off`, unchanged.

## Decision

### 1. Warehouse and nexus as derived mirrors — same sync rules

Every new table carries `content_hash STRING` + `ingested_at TIMESTAMP`,
dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is
synced redactor-first through the existing plane clients only — Anda
through `planes/anda.ts`, Hindsight through `planes/hindsight.ts`, the
cache through its existing bounded reads. Scripts stay free of
store-specific literals (registration/view creation only, per the
store-lock textual rules). The warehouse grows to **17 tables + 20 views**
(18 tables if `wh_anda_formation_dead` lands, §3).

### 2. Snapshot sources: chain, cache, FSM

Three snapshot-shaped sources get first-class mirrors/views this wave:

- **Chain:** `wh_v_ledger_chain` (WH-1) verifies the hash/`prev` chain
  over `wh_events` inside the warehouse and names broken links, duplicate
  ids and ingest-order gaps. It is a derived check over a derived copy —
  the ledger itself stays the chain's authority; the view only makes
  warehouse-visible corruption/gaps a named result instead of a silent
  wrong answer.
- **Cache:** `wh_cache_snapshot` (WH-7) mirrors the read-through cache's
  shape (classes/generations/entry counts) — metadata only, never cached
  bodies or secret-shaped keys — so cache-serving questions are warehouse
  questions.
- **FSM:** `wh_anda_fsm_snapshots` (NX-1) mirrors Anda FSM state read-only
  (state per session/formation at sync time), giving the nexus the same
  queryable-history treatment the graph estate got in v1.13, without any
  nexus mutation.

The remaining warehouse views are gap/trend joins over existing tables:
`wh_v_sync_lag` (WH-2), `wh_v_lease_turnover` (WH-3),
`wh_v_docs_provenance_gap` (WH-4, plus coverage `docsProvenanceMissing`
under the F11 honesty rule — absent when not computable, never a
fabricated zero), `wh_v_anchor_event_gap` (WH-5), `wh_v_hindsight_bank_trend`
(WH-6). The remaining nexus views roll up the synced Anda estate:
`wh_v_anda_sessions` (NX-3), `wh_v_anda_decisions_daily` (NX-4),
`wh_v_anda_recall_sources` (NX-5, A2 redaction rule extended — no raw
query text), plus `wh_v_swarm_handoffs` (NX-6, index-shaped handoff rows
over `wh_events`, packet bodies never copied).

### 3. Conditional table: `wh_anda_formation_dead`

`wh_anda_formation_dead` (NX-2) lands **only if** a durable read-side sink
for dead formations is found in the existing Anda plane client at join.
Absent that sink, no table is created and no write path is invented to
fill one; the negative finding (what was checked) is recorded in SUMMARY.
Both outcomes are honest closures; a silent skip is not.

### 4. Hindsight repoint posture (NX-7)

The `HINDSIGHT_URL` repoint to loopback `:8888` is a post-merge
orchestrator step (env file + restart + fabric proof), recorded like the
v1.14 backup install. In-wave, the obligation is on the legs: read
`HINDSIGHT_URL` by name through `planes/hindsight.ts`, assume neither
endpoint, and fail soft (zero rows + honest `wh_sync_runs` status +
labelled fallback) when the named endpoint is wrong or down. No endpoint
literal enters code or SQL.

### 5. Operations: prune timer, restore drill, parity extension

- **Prune (WH-8):** `substrate-databend-prune.service` / `.timer` stage
  the F14 procedure on a schedule with a **90d retention cutoff** —
  dry-run-first, listed artefacts only, fresh-backup precondition
  unchanged. Staged in-wave (`systemd-analyze verify` clean), **installed
  live post-merge** with a first pass recorded; until then WH-8 is
  pending, not passed.
- **Restore drill (WH-9):** `scripts/databend-restore-drill.ts` turns
  runbook §6 into a repeatable proof: verify the backup digest, restore
  into a scratch database the script created (never over the live
  `substrate_warehouse`), compare per-table counts, print a verdict. A
  digest mismatch fails loudly — the §6 rule, mechanized.
- **Parity (WH-10):** the F15 procedure extends to the full v1.15 estate
  (all tables + all 20 views named; an unchecked member reported as full
  match is itself a finding). The rebuild (NX-10) recreates the nexus
  estate read-only, empty-and-labelled when Anda is down.

### 6. Unchanged: F2/F3, Anda read-only, honesty

`SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` remain
`off|shadow|enforce`, default `off` — no byte shipped by v1.15 depends on
them. Anda enters read-only as in ADR 0017/0018, and the A4 honesty rule
extends to every new nexus read (NX-8): derived-from-warehouse with
`ingested_at`, never presented as live Anda. The fabric `databend` row
reports the full 17/18-table + 20-view estate and stays `unconfigured`
with `DATABEND_URL` unset (NX-9).

### 7. Ship and proof posture

No deploy, timer install or env repoint in-wave. Review attempts Code
Actions first; on quota exhaustion the manual-merge-on-green-CI path
applies with the skip recorded (`quota_manual`). Post-merge (W4) the
orchestrator deploys, repoints `HINDSIGHT_URL` to loopback with a fabric
proof, installs the prune timer with a first pass, and runs the restore
drill and estate re-proof — each recorded in STATE.md; until then v1.15
live claims are `pending post-merge proof`.

## Consequences

- Integrity-shaped questions (chain breaks, sync lag outliers, lease
  churn, provenance gaps, anchor/event hour gaps) become named views
  instead of manual diffs; a gap that exists is a row result, not a
  suspicion.
- The nexus gains a queryable history (FSM snapshots, daily decisions,
  recall sources, sessions) that survives Anda downtime — labelled as
  derived, which makes the label load-bearing in more answers (NX-8);
  dropping it anywhere reintroduces the confusion A4 exists to prevent.
- One more snapshot source to keep honest: `wh_cache_snapshot` must stay
  metadata-shaped forever; the day a cached body lands there, the table
  becomes a secret store with a SQL interface. The redaction fixture in
  WH-7's done-when is the regression guard.
- Operations stop being manual: a scheduled 90d prune and a scripted
  restore drill replace operator memory — while rebuild-from-sources
  remains the recovery of record (the warehouse is derived).
- The `wh_anda_formation_dead` either/or makes the estate size
  (17 vs 18 tables) a join-time fact; docs created before join state the
  conditional explicitly so neither outcome contradicts the record.
- The Hindsight repoint becomes a non-event for the warehouse by
  construction (fail-soft either way) — and a recorded, reversible env
  change for the server, rolled back by restoring the env backup.

## Rejected alternatives

- **Deferring the Hindsight repoint — rejected (HITL, this wave).**
  Leaving `HINDSIGHT_URL` on the pre-repoint endpoint past this wave was
  rejected: the loopback repoint rides the W4 post-merge sequence with
  its fabric proof, and NX-7 makes the legs endpoint-agnostic so the move
  needs no code change whenever it lands. Deferral would strand the
  warehouse legs on the old data source with no proof either way.
- **Replacing stores with the new mirrors — rejected.** `wh_cache_snapshot`,
  `wh_anda_fsm_snapshots` and the chain view are rebuildable derived
  copies under ADR 0016's rules. The cache keeps serving from Dragonfly,
  the nexus keeps its own storage/governance (ADR 0015), and the ledger
  keeps the chain's authority. Promoting any mirror into a truth path
  would need its own ADR.
- **Enforce-by-default (or flipping F2/F3) this wave — rejected (reaffirmed
  from ADR 0018).** F2/F3 stay default `off`; warehouse-backed brief/search
  bytes are still earned through shadow evidence, and v1.15 adds mirrors
  and views, not new served bytes.
- **Anda writes to populate `wh_anda_formation_dead` — rejected.** If no
  durable read-side sink exists, the table does not land (NX-2 negative
  finding). Inventing a nexus write to fill a warehouse table inverts the
  read-only contract (ADR 0017).
- **Installing the prune timer in-wave — rejected.** Units are staged and
  verified in-wave; the live install is the orchestrator's post-merge
  step, so no timer arms against the live volume before review and CI
  pass (the ADR 0018 F12 posture, repeated).
- **Hand-run restore drills — rejected.** A manual §6 restore proves a
  tarball once; `scripts/databend-restore-drill.ts` makes the proof
  repeatable, digest-checked and verdict-printing (WH-9).

## Operator gates (nothing in this ADR crosses them)

- Any Anda or Hindsight write, nexus mutation, or source-flag default
  change — including a write invented to populate
  `wh_anda_formation_dead`.
- Setting `SUBSTRATE_WAREHOUSE_BRIEF` or
  `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` to `enforce` in production (an
  ADR 0018 operator decision on shadow evidence; unchanged this wave).
- Repointing `HINDSIGHT_URL` outside the orchestrator's W4 post-merge
  step, or in any lane's diff (no endpoint literals in code or SQL).
- Installing/enabling `substrate-databend-prune.timer` outside the W4
  post-merge step, or pruning beyond the 90d/listed-artefact scope.
- Publishing any Databend port beyond loopback, or changing the root
  password on a live instance.
- Running the restore drill against anything but its own scratch
  database, or any `DROP DATABASE` against other than the derived
  `substrate_warehouse` (rebuild) and the drill's scratch (restore).
- Promoting the warehouse (or any mirror in it) into any authoritative
  read path beyond the labelled F2/F3 merges — that would be a new ADR.
- Claiming a Code Actions review result, a repoint proof, a prune
  install/first pass, a restore-drill run, or a live proof that has not
  actually run.
